#pragma once
#include "sampling.hpp"

mutex wire;
void sendFrame(J value) {
  string data = value.dump(-1, ' ', false, J::error_handler_t::replace);
  lock_guard lock(wire);
  cout << data << '\n' << flush;
}
struct Session {
  Model &m;
  J s;
  Time::time_point start = Time::now();
  double waiting = 0, last = 0, lastOperation = 0;
  int seq = 0, seen = 0, step = 0, pos = 0, end = 0;
  string error, output, goal;
  bool collect = false;
  vector<string> operations;
  Vec rows;
  mutex gate;
  condition_variable cv;
  atomic_bool stopped = false;
  bool paused = false;
  mt19937 rng;
  vector<Vec> cache;
  Session(Model &m, J settings)
      : m(m), s(move(settings)),
        goal(s.value("first", true) && s["mode"] == "Debug" ? "pause"
                                                            : "continue"),
        rng(s.value("seed", 42u)) {}
  double active() { return ms(start) - waiting; }
  void update(string state, J extra = J::object()) {
    extra.update({{"state", state},
                  {"active", active()},
                  {"elapsed", ms(start)},
                  {"memory", memory()},
                  {"output", output}});
    sendFrame(move(extra));
  }
  void control(string cmd) {
    lock_guard lock(gate);
    if (cmd == "stop")
      stopped = true;
    else if (cmd == "pause" && !paused)
      goal = "pause";
    else if (paused && (cmd == "continue" || cmd == "token" || cmd == "layer" ||
                        cmd == "operation")) {
      goal = cmd;
      paused = false;
    }
    cv.notify_all();
  }
  void event(string kind, J e = J::object(), string hit = "",
             bool final = false) {
    e.update({{"id", ++seq},
              {"kind", kind},
              {"step", step},
              {"pos", kind == "token" ? end + 1 : pos},
              {"at", active()},
              {"wall", ms(start)}});
    if (kind != "token")
      e["last"] = end;
    J frame = {
        {"event", move(e)}, {"active", active()}, {"elapsed", ms(start)}};
    if (kind == "token") {
      frame["memory"] = frame["event"]["memory"];
      frame["output"] = output;
    }
    sendFrame(move(frame));
    if (final || (kind != "layer" && kind != "token" && kind != "operation"))
      return;
    unique_lock lock(gate);
    if (!stopped && ((goal == "pause" && kind != "operation") || goal == kind ||
                     (goal == "continue" && !hit.empty()))) {
      paused = true;
      update("paused", {{"reason", goal == "continue" ? hit : goal}});
      auto before = Time::now();
      cv.wait(lock, [&] { return stopped || !paused; });
      waiting += ms(before);
      if (!stopped)
        update("running", {{"reason", nullptr}});
    }
  }
  static bool hook(ggml_tensor *t, bool ask, void *data) noexcept {
    auto &self = *static_cast<Session *>(data);
    if (self.stopped || !self.error.empty())
      return !ask;
    if (ask)
      return strncmp(t->name, "l_out-", 6) == 0 ||
             find(self.operations.begin(), self.operations.end(), t->name) !=
                 self.operations.end();
    try {
      self.capture(t);
    } catch (const exception &ex) {
      self.error = ex.what();
    }
    return true;
  }
  void capture(ggml_tensor *t) {
    bool block = strncmp(t->name, "l_out-", 6) == 0;
    double duration = active() - (block ? last : lastOperation);
    int index = stoi(strrchr(t->name, '-') + 1);
    require((!block || index == seen++) && t->type == GGML_TYPE_F32 &&
                ggml_is_contiguous(t) && t->ne[0] == m.width,
            "Unexpected transformer boundary");
    int n = min(128, m.width);
    Vec row(collect && block ? m.width : n);
    ggml_backend_tensor_get(t, row.data(), ggml_nbytes(t) - m.width * 4,
                            row.size() * 4);
    if (collect && block)
      rows.insert(rows.end(), row.begin(), row.end());
    row.resize(n);
    J a = {{"name", t->name},
           {"shape", dims(t)},
           {"op", ggml_op_desc(t)},
           {"bytes", ggml_nbytes(t)},
           {"dtype", "F32"},
           {"device", ggml_backend_buffer_name(t->buffer)},
           {"values", row}};
    erase_if(row, [](float x) { return !isfinite(x); });
    a["invalid"] = n - row.size();
    if (!row.empty()) {
      double mean = accumulate(row.begin(), row.end(), 0.) / row.size(), sq = 0;
      for (double x : row)
        sq += x * x;
      a.update({{"mean", mean},
                {"std", sqrt(max(0., sq / row.size() - mean * mean))},
                {"norm", sqrt(sq)},
                {"min", *min_element(row.begin(), row.end())},
                {"max", *max_element(row.begin(), row.end())}});
    }
    string why = row.size() != n       ? "Non-finite activation"
                 : s["layer"] == index ? "Layer breakpoint"
                                       : "";
    if (s["norm"].is_number() && a["norm"].is_number() && a["norm"] > s["norm"])
      why = "Activation norm";
    if (!block)
      why = s["opBreak"] == true ? "Operation breakpoint" : "";
    event(block ? "layer" : "operation",
          {{"layer", index}, {"tensor", move(a)}, {"ms", duration}}, why);
    lastOperation = active();
    if (block)
      last = lastOperation;
  }
  void run() {
    for (auto [key, lo, hi] :
         vector<tuple<string, double, double>>{{"seed", 0, 4294967295.},
                                               {"k", 0, 1000},
                                               {"temp", 0, 5},
                                               {"p", .001, 1},
                                               {"norm", 0, 1e30},
                                               {"prob", 0, 1},
                                               {"entropy", 0, 64}}) {
      if (!s.contains(key))
        continue;
      auto v = s[key];
      if (v.is_null() && (key == "norm" || key == "prob" || key == "entropy"))
        continue;
      require(v.is_number() && v >= lo && v <= hi &&
                  ((key != "k" && key != "seed") || v.is_number_integer()),
              "Invalid " + key + " setting");
    }
    require(s["context"].is_number_integer() && s["limit"].is_number_integer(),
            "Use whole numbers for context and output length");
    int length = s.at("context"), limit = s.at("limit");
    bool debug = s["mode"] == "Debug";
    require(debug || s["mode"] == "Profile", "Invalid mode");
    require(length >= 128 && length <= 4096 &&
                length <= m.info["context"].get<int>() && limit >= 1 &&
                limit <= 128,
            "Context 128–4096, output 1–128");
    for (auto [key, lo, hi] :
         vector<tuple<string, int, int>>{{"layer", 0, m.layers - 1},
                                         {"opLayer", 0, m.layers - 1},
                                         {"token", 1, limit},
                                         {"lens", 1, limit}}) {
      auto v = s[key];
      require(v.is_null() || (v.is_number_integer() && v >= lo && v <= hi),
              "Invalid " + key + " position");
    }
    if (debug && s["opLayer"].is_number_integer()) {
      for (string name : {"attn_norm", "ffn_inp", "ffn_norm", "ffn_out"})
        operations.push_back(name + "-" + to_string(s["opLayer"].get<int>()));
    }
    auto ids = m.tokenize(s.at("prompt"), s.value("chat", false));
    if (s.contains("expectedInput"))
      require(s["expectedInput"] == ids,
              "Input IDs differ from the recorded session. Replay cancelled.");
    require(ids.size() + limit <= length,
            "Input and output exceed the context window");
    auto forced = s.value("prefix", vector<int>{});
    require(forced.size() <= limit, "Branch exceeds output limit");
    for (auto id : forced)
      require(id >= 0 && id < m.count, "Invalid branch token");
    J input = J::array();
    for (int id : ids)
      input.push_back({{"id", id}, {"piece", m.piece(id)}});
    update("running", {{"input", move(input)}});
    auto cfg = llama_context_default_params();
    cfg.n_ctx = length;
    cfg.n_batch = cfg.n_ubatch = 512;
    cfg.n_threads = cfg.n_threads_batch = 8;
    cfg.offload_kqv = cfg.op_offload = m.accelerated;
    if (debug) {
      cfg.cb_eval = hook;
      cfg.cb_eval_user_data = this;
    }
    Owner<llama_context, llama_free> ctx(
        llama_init_from_model(m.handle.get(), cfg));
    require(bool(ctx), "Context allocation failed");
    int prev = 0;
    while (!stopped && step < limit) {
      int size = step ? 1 : min(512, int(ids.size()) - pos);
      end = pos + size - 1;
      bool sample = step || end + 1 == ids.size();
      collect = debug && sample && s["lens"] == step + 1;
      seen = 0;
      event(step ? "decode" : "prefill");
      auto batch = llama_batch_get_one(step ? &prev : ids.data() + pos, size);
      double begin = last = lastOperation = active();
      int code = llama_decode(ctx.get(), batch);
      if (stopped)
        return;
      require(code == 0, "Decode failed");
      require(error.empty(), error);
      require(!debug || seen == m.layers, "Incomplete block capture");
      auto x = llama_get_logits_ith(ctx.get(), -1);
      require(x, "Missing logits");
      event("evaluated", {{"begin", begin}, {"ms", active() - begin}});
      if (sample) {
        begin = active();
        J e = distribution(m, x, s, &rng,
                           step < forced.size() ? forced[step] : -1);
        e["begin"] = begin;
        e["ms"] = active() - begin;
        prev = e["token"]["id"];
        if (debug && size_t(step + 1) * m.count * 4 <= 96ull * 1024 * 1024)
          cache.emplace_back(x, x + m.count);
        if (collect && !stopped) {
          double t = active();
          e["projectionBegin"] = t;
          auto matrix = project(m, rows);
          J lens = J::array();
          for (int j = 0; j < m.layers && !stopped; j++) {
            auto r = distribution(m, matrix.data() + j * m.count, J::object(),
                                  nullptr, -1, prev);
            lens.push_back({{"layer", j},
                            {"top", r["top"][0]},
                            {"entropy", r["entropy"]},
                            {"prob", r["tracked"]},
                            {"rank", r["rank"]}});
          }
          e["lens"] = move(lens);
          e["projectionMs"] = active() - t;
        }
        if (stopped)
          return;
        bool done = llama_vocab_is_eog(m.vocab, prev);
        if (!done)
          output += m.piece(prev);
        string why = s["token"] == step + 1 ? "Token breakpoint" : "";
        if (s["entropy"].is_number() && e["entropy"] > s["entropy"])
          why = "High entropy";
        if (s["prob"].is_number() && e["token"]["prob"] < s["prob"])
          why = "Low probability";
        e.update({{"number", step + 1},
                  {"memory", memory()},
                  {"eog", done},
                  {"cached", cache.size() > step}});
        event("token", move(e), why, done || step + 1 == limit);
        if (done)
          break;
        step++;
      }
      pos += size;
    }
  }
};

#include "session.hpp"

int main() {
  llama_log_set(
      [](ggml_log_level level, const char *msg, void *) {
        if (level == GGML_LOG_LEVEL_ERROR)
          cerr << msg;
      },
      nullptr);
  ggml_backend_load_all();
  llama_backend_init();
  gpu = ggml_backend_dev_by_name("Vulkan0");
  sendFrame({{"protocol", 1},
             {"state", "idle"},
             {"gpu", gpu ? J(ggml_backend_dev_description(gpu)) : J(nullptr)},
             {"memory", memory()}});
  unique_ptr<Model> model;
  unique_ptr<Session> session;
  thread task;
  string line;
  while (getline(cin, line)) {
    try {
      auto request = J::parse(line);
      string cmd = request.at("cmd");
      if (cmd == "load" || cmd == "unload" || cmd == "run") {
        if (task.joinable())
          task.join();
        session.reset();
        if (cmd == "load") {
          auto start = Time::now();
          model = make_unique<Model>(request.at("path").get<string>(),
                                     request.at("backend").get<string>(),
                                     request.value("tokenOnly", false));
          sendFrame({{"model", model->info},
                     {"load", ms(start)},
                     {"state", "ready"},
                     {"memory", memory()}});
        } else if (cmd == "unload") {
          model.reset();
          sendFrame({{"model", nullptr},
                     {"load", nullptr},
                     {"state", "idle"},
                     {"memory", memory()}});
        } else {
          require(bool(model), "Load a model first");
          session = make_unique<Session>(*model, request.at("settings"));
          task = thread([&] {
            try {
              session->run();
              session->update(session->stopped ? "cancelled" : "completed");
            } catch (const exception &ex) {
              session->update("failed", {{"error", ex.what()}});
            }
          });
        }
      } else if (cmd == "preview") {
        try {
          require(bool(session), "No capture");
          auto &v = session->cache.at(request.at("step").get<size_t>());
          sendFrame({{"preview", distribution(*model, v.data(), request)}});
        } catch (const exception &ex) {
          sendFrame({{"preview", {{"error", ex.what()}}}});
        }
      } else if (session)
        session->control(cmd);
    } catch (const exception &ex) {
      sendFrame({{"state", "failed"}, {"error", ex.what()}});
    }
  }
  if (session)
    session->control("stop");
  if (task.joinable())
    task.join();
}

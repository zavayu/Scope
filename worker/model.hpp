#pragma once
#include <windows.h>

#include <atomic>
#include <bcrypt.h>
#pragma comment(lib, "bcrypt.lib")
#include <condition_variable>
#include <filesystem>
#include <fstream>
#include <gguf.h>
#include <iostream>
#include <json.hpp>
#include <llama.h>
#include <mutex>
#include <numeric>
#include <psapi.h>
#include <random>
#include <thread>

using namespace std;
using J = nlohmann::json;
namespace fs = std::filesystem;
using Vec = vector<float>;
using Time = chrono::steady_clock;
double ms(Time::time_point t) {
  return chrono::duration<double, milli>(Time::now() - t).count();
}
void require(bool ok, string_view message) {
  if (!ok)
    throw runtime_error(string(message));
}
struct Digest {
  BCRYPT_HASH_HANDLE handle = nullptr;
  Digest() {
    require(BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE, &handle, nullptr, 0,
                             nullptr, 0, 0) == 0,
            "Cannot initialize SHA-256");
  }
  ~Digest() { BCryptDestroyHash(handle); }
  void add(const void *bytes, size_t count) {
    require(BCryptHashData(handle, (PUCHAR)bytes, ULONG(count), 0) == 0,
            "Digest update failed");
  }
  string finish() {
    UCHAR bytes[32];
    require(BCryptFinishHash(handle, bytes, sizeof bytes, 0) == 0,
            "Cannot calculate digest");
    string hash;
    for (auto b : bytes) {
      const char *digits = "0123456789abcdef";
      hash += digits[b >> 4];
      hash += digits[b & 15];
    }
    return hash;
  }
};
void fingerprint(Digest &digest, const fs::path &p) {
  ifstream src(p, ios::binary);
  vector<char> block(1 << 20);
  while (src.read(block.data(), block.size()) || src.gcount())
    digest.add(block.data(), src.gcount());
  require(src.eof() && !src.bad(), "Unable to fingerprint model");
}
ggml_backend_dev_t gpu = nullptr;
J memory() {
  PROCESS_MEMORY_COUNTERS pm{};
  GetProcessMemoryInfo(GetCurrentProcess(), &pm, sizeof pm);
  size_t free = 0, total = 0;
  if (gpu)
    ggml_backend_dev_memory(gpu, &free, &total);
  return {
      {"rss", pm.WorkingSetSize},
      {"vram", total && free && total >= free ? J(total - free) : J(nullptr)}};
}
vector<int64_t> dims(ggml_tensor *t) { return {t->ne, t->ne + ggml_n_dims(t)}; }
template <auto destroy> struct Dispose {
  void operator()(auto *p) const { destroy(p); }
};
template <class T, auto destroy> using Owner = unique_ptr<T, Dispose<destroy>>;
#include "adapter.hpp"
struct Model {
  Adapter adapter;
  Owner<llama_model, llama_model_free> handle;
  Owner<ggml_context, ggml_free> meta;
  Owner<gguf_context, gguf_free> file;
  string path;
  bool accelerated;
  const llama_vocab *vocab;
  int width, layers, count;
  J info;
  string field(const char *name) {
    char b[1024] = {};
    int len = llama_model_meta_val_str(handle.get(), name, b, sizeof b);
    return len > 0 && len < sizeof b ? string(b, len) : "";
  }
  Model(string path, string backend, bool tokenOnly)
      : path(path), accelerated(backend == "Vulkan") {
    auto p = fs::u8path(path);
    require(fs::is_regular_file(p) && fs::file_size(p) > 1024,
            "Choose an existing GGUF model file");
    require(backend == "CPU" || accelerated, "Choose CPU or Vulkan");
    require(!accelerated || gpu, "Vulkan unavailable. Select CPU.");
    ggml_context *data = nullptr;
    file.reset(gguf_init_from_file(path.c_str(), {true, &data}));
    meta.reset(data);
    require(file && meta, "Invalid or incomplete GGUF file");
    auto f = file.get();
    int splitKey = gguf_find_key(f, "split.count");
    int parts =
        splitKey >= 0 && gguf_get_kv_type(f, splitKey) == GGUF_TYPE_UINT16
            ? gguf_get_val_u16(f, splitKey)
            : 1;
    require(parts >= 1 && parts <= 999, "Unsupported shard count");
    vector<char> prefix(path.size() + 1);
    if (parts > 1)
      require(llama_split_prefix(prefix.data(), prefix.size(), path.c_str(), 0,
                                 parts) > 0,
              "Open the first GGUF shard (00001) with all parts in the same "
              "directory.");
    int key = gguf_find_key(f, "general.architecture");
    require(key >= 0 && gguf_get_kv_type(f, key) == GGUF_TYPE_STRING,
            "GGUF has no architecture identifier");
    adapter.arch = gguf_get_val_str(f, key);
    J weights = J::array();
    size_t bytes = 0;
    Digest identity;
    uint64_t totalSize = 0;
    auto append = [&](gguf_context *f, ggml_context *data,
                      const fs::path &part) {
      totalSize += fs::file_size(part);
      fingerprint(identity, part);
      for (int i = 0; i < gguf_get_n_tensors(f); i++) {
        auto name = gguf_get_tensor_name(f, i);
        auto t = ggml_get_tensor(data, name);
        require(t, "Invalid tensor directory");
        bytes += ggml_nbytes(t);
        weights.push_back({{"name", name},
                           {"shape", dims(t)},
                           {"bytes", ggml_nbytes(t)},
                           {"dtype", ggml_type_name(t->type)}});
      }
    };
    append(f, data, p);
    for (int part = 1; part < parts; part++) {
      vector<char> name(path.size() + 32);
      require(llama_split_path(name.data(), name.size(), prefix.data(), part,
                               parts) > 0,
              "Invalid GGUF shard name");
      ggml_context *extra = nullptr;
      Owner<gguf_context, gguf_free> shard(
          gguf_init_from_file(name.data(), {true, &extra}));
      Owner<ggml_context, ggml_free> tensors(extra);
      require(shard && tensors,
              "Missing or invalid GGUF shard " + to_string(part + 1));
      append(shard.get(), extra, fs::u8path(name.data()));
    }
    auto params = llama_model_default_params();
    ggml_backend_dev_t devices[] = {accelerated ? gpu : nullptr, nullptr};
    params.devices = devices;
    params.n_gpu_layers = accelerated ? 999 : 0;
    handle.reset(llama_model_load_from_file(path.c_str(), params));
    auto h = handle.get();
    require(h, "Cannot load " + adapter.arch +
                   " with llama.cpp b8157. Check architecture support, file "
                   "integrity and memory.");
    require(llama_model_has_decoder(h) && !llama_model_has_encoder(h) &&
                !llama_model_is_diffusion(h) &&
                adapter.arch.find("bert") == string::npos &&
                field((adapter.arch + ".attention.causal").c_str()) != "false",
            "Choose an autoregressive text decoder. Encoders and diffusion "
            "models are unsupported.");
    width = llama_model_n_embd(h);
    layers = llama_model_n_layer(h);
    vocab = llama_model_get_vocab(h);
    require(vocab, "This GGUF has no text vocabulary");
    count = llama_vocab_n_tokens(vocab);
    require(count > 1, "Empty model vocabulary");
    if (tokenOnly)
      adapter.reason = "Token-only mode selected. Reload with automatic "
                       "detection to inspect layers.";
    else
      adapter.inspect(h, f, data, accelerated, count);
    if (parts > 1 && adapter.standard) {
      adapter.lens = adapter.attention = false;
      adapter.reason =
          "Split weights support block inspection without projection.";
    }
    size_t kvBytes = 0;
    if (adapter.standard && !llama_model_n_swa(h) && adapter.heads &&
        width % adapter.heads == 0) {
      auto headSize = [&](string suffix) -> size_t {
        auto k =
            gguf_find_key(f, (adapter.arch + ".attention." + suffix).c_str());
        if (k < 0)
          return width / adapter.heads;
        return gguf_get_kv_type(f, k) == GGUF_TYPE_UINT32
                   ? gguf_get_val_u32(f, k)
                   : 0;
      };
      auto keys = headSize("key_length"), values = headSize("value_length");
      if (keys && values)
        kvBytes = 2 * (keys + values) * layers * llama_model_n_head_kv(h);
    }
    Digest vocabHash;
    for (int id = 0; id < count; id++) {
      auto raw = piece(id);
      uint32_t length = raw.size();
      vocabHash.add(&length, sizeof length);
      if (length)
        vocabHash.add(raw.data(), length);
    }
    char desc[512] = {};
    llama_model_desc(h, desc, sizeof desc);
    auto name = p.filename().u8string();
    info = {{"path", path},
            {"sha256", identity.finish()},
            {"shards", parts},
            {"kvBytesPerToken", kvBytes},
            {"vocabHash", vocabHash.finish()},
            {"file", string(name.begin(), name.end())},
            {"name", field("general.name")},
            {"size", totalSize},
            {"arch", adapter.arch},
            {"capabilities", adapter.describe()},
            {"description", desc},
            {"backend", backend},
            {"device", accelerated ? ggml_backend_dev_description(gpu) : "CPU"},
            {"params", llama_model_n_params(h)},
            {"layers", layers},
            {"width", width},
            {"heads", llama_model_n_head(h)},
            {"kvHeads", llama_model_n_head_kv(h)},
            {"context", llama_model_n_ctx_train(h)},
            {"vocab", count},
            {"runtime", "llama.cpp b8157"},
            {"threads", 8},
            {"weights", move(weights)},
            {"weightBytes", bytes},
            {"chatTemplate", llama_model_chat_template(h, nullptr)
                                 ? llama_model_chat_template(h, nullptr)
                                 : ""}};
  }
  string piece(int id) {
    char buf[1024];
    int size = llama_token_to_piece(vocab, id, buf, sizeof buf, 0, true);
    if (size < 0) {
      string piece(-int64_t(size), '\0');
      require(llama_token_to_piece(vocab, id, piece.data(), piece.size(), 0,
                                   true) == -size,
              "Invalid vocabulary entry");
      return piece;
    }
    return {buf, size_t(size)};
  }
  vector<int> tokenize(string prompt, bool chat) {
    require(!prompt.empty() && prompt.find('\0') == string::npos,
            "Enter a valid prompt");
    if (chat) {
      auto tmpl = llama_model_chat_template(handle.get(), nullptr);
      require(tmpl, "No chat template. Select Raw.");
      llama_chat_message msg = {"user", prompt.c_str()};
      vector<char> buf(prompt.size() + 8192);
      int n = llama_chat_apply_template(tmpl, &msg, 1, true, buf.data(),
                                        buf.size());
      require(n > 0 && n < buf.size(), "Unsupported chat template");
      prompt.assign(buf.data(), n);
    }
    vector<int> ids(4096);
    int n = llama_tokenize(vocab, prompt.data(), prompt.size(), ids.data(),
                           ids.size(), true, chat);
    require(n > 0, "Empty input or input exceeds 4096 tokens");
    ids.resize(n);
    return ids;
  }
};

// Independent projection graph: reuse the exact quantized output matrix, never
// the inference buffer.
Vec project(Model &m, const Vec &rows) {
  auto f = m.file.get();
  Owner<ggml_context, ggml_free> ctx(ggml_init({4 << 20, nullptr, true}));
  auto c = ctx.get();
  require(c && rows.size() == size_t(m.width) * m.layers,
          "Incomplete residual stream");
  vector<pair<ggml_tensor *, size_t>> loads;
  auto weight = [&](const char *name, int columns) {
    auto t = ggml_get_tensor(m.meta.get(), name);
    require(t && t->ne[0] == columns, "Unsupported projection weights");
    auto dst = ggml_dup_tensor(c, t);
    loads.emplace_back(
        dst, gguf_get_data_offset(f) +
                 gguf_get_tensor_offset(f, gguf_find_tensor(f, name)));
    return dst;
  };
  auto output =
      weight(gguf_find_tensor(f, "output.weight") >= 0 ? "output.weight"
                                                       : "token_embd.weight",
             m.width);
  require(output->ne[1] == m.count &&
              ggml_nbytes(output) < size_t(1024) * 1024 * 1024,
          "Unsupported output matrix or projection over 1 GiB");
  auto norm = weight("output_norm.weight", m.width);
  int batch = m.accelerated ? 1 : m.layers;
  auto input = ggml_new_tensor_2d(c, GGML_TYPE_F32, m.width, batch);
  auto base = m.adapter.layerNorm ? ggml_norm(c, input, m.adapter.epsilon)
                                  : ggml_rms_norm(c, input, m.adapter.epsilon);
  auto normalized = ggml_mul(c, base, norm);
  if (gguf_find_tensor(f, "output_norm.bias") >= 0)
    normalized = ggml_add(c, normalized, weight("output_norm.bias", m.width));
  auto logits = ggml_mul_mat(c, output, normalized);
  if (gguf_find_tensor(f, "output.bias") >= 0)
    logits = ggml_add(c, logits, weight("output.bias", m.count));
  auto graph = ggml_new_graph(c);
  ggml_build_forward_expand(graph, logits);
  Owner<ggml_backend, ggml_backend_free> backend(
      m.accelerated
          ? ggml_backend_dev_init(gpu, nullptr)
          : ggml_backend_init_by_type(GGML_BACKEND_DEVICE_TYPE_CPU, nullptr));
  require(bool(backend), "Selected projection backend unavailable");
  auto reg =
      ggml_backend_dev_backend_reg(ggml_backend_get_device(backend.get()));
  auto setThreads =
      (ggml_backend_set_n_threads_t)ggml_backend_reg_get_proc_address(
          reg, "ggml_backend_set_n_threads");
  if (!m.accelerated && setThreads)
    setThreads(backend.get(), 8);
  Owner<ggml_backend_buffer, ggml_backend_buffer_free> buffer(
      ggml_backend_alloc_ctx_tensors(c, backend.get()));
  require(bool(buffer), "Projection allocation failed");
  ifstream src(fs::u8path(m.path), ios::binary);
  for (auto [t, offset] : loads) {
    src.seekg(offset);
    vector<char> chunk(4 << 20);
    for (size_t at = 0; at < ggml_nbytes(t); at += chunk.size()) {
      size_t bytes = min(chunk.size(), ggml_nbytes(t) - at);
      require(bool(src.read(chunk.data(), bytes)),
              "Unable to read projection weights");
      ggml_backend_tensor_set(t, chunk.data(), at, bytes);
    }
  }
  Vec result(size_t(m.count) * m.layers);
  for (int j = 0; j < m.layers; j += batch) {
    ggml_backend_tensor_set(input, rows.data() + j * m.width, 0,
                            ggml_nbytes(input));
    require(ggml_backend_graph_compute(backend.get(), graph) ==
                GGML_STATUS_SUCCESS,
            "Projection failed");
    ggml_backend_tensor_get(logits, result.data() + j * m.count, 0,
                            ggml_nbytes(logits));
  }
  return result;
}

#pragma once
#include <charconv>
#include <map>
// Probe a disposable context on the actual backend. Names alone cannot tell
// whether an intermediate survived graph fusion or has a usable layout.
enum class Projection { None, RMSNorm, LayerNorm };
struct Family {
  string_view name;
  Projection projection;
  vector<string> operations;
};

// Only explicitly supported output heads can enable the lens. Other decoders
// still get discovery of residual blocks and unambiguous operations.
const Family &familyFor(string_view arch) {
  static const Family generic{"graph",
                              Projection::None,
                              {"attn_norm", "ffn_inp", "ffn_norm", "ffn_out"}};
  static const Family rms{"rms", Projection::RMSNorm, generic.operations};
  static const Family affine{"affine", Projection::LayerNorm,
                             generic.operations};
  static const Family gemma{"gemma",
                            Projection::None,
                            {"attn_norm", "attn_post_norm", "sa_out",
                             "ffn_norm", "ffn_out", "ffn_post_norm"}};
  static const map<string_view, const Family *> registry{
      {"llama", &rms},      {"qwen2", &rms},    {"qwen3", &rms},
      {"qwen2moe", &rms},   {"qwen3moe", &rms}, {"mistral3", &rms},
      {"phi3", &rms},       {"smollm3", &rms},  {"gpt2", &affine},
      {"gptneox", &affine}, {"gemma2", &gemma}, {"gemma3", &gemma}};
  auto it = registry.find(arch);
  return it == registry.end() ? generic : *it->second;
}

struct Adapter {
  string arch, reason;
  int width = 0, layers = 0, heads = 0, blocks = 0;
  bool standard = false, lens = false, attention = false;
  bool layerNorm = false;
  float epsilon = 0;
  vector<string> ops;
  vector<string> candidates;
  vector<int> counts;
  int attentionBlocks = 0;
  static bool observe(ggml_tensor *t, bool ask, void *data) noexcept {
    if (!ask)
      return true;
    auto &a = *static_cast<Adapter *>(data);
    string_view name(t->name);
    auto split = name.rfind('-');
    if (split == string_view::npos)
      return false;
    auto stem = name.substr(0, split);
    int index;
    auto end = name.data() + name.size();
    auto parsed = from_chars(name.data() + split + 1, end, index);
    if (parsed.ec != errc{} || parsed.ptr != end || index < 0 ||
        index >= a.layers)
      return false;
    if (t->type != GGML_TYPE_F32 || !ggml_is_contiguous(t))
      return false;
    if (t->op == GGML_OP_SOFT_MAX && t->ne[2] == a.heads &&
        stem == "kq_soft_max" && index == a.attentionBlocks)
      a.attentionBlocks++;
    if (t->ne[0] != a.width)
      return false;
    if (stem == "l_out")
      a.blocks = index == a.blocks ? a.blocks + 1 : -1;
    for (int i = 0; i < a.candidates.size(); ++i)
      if (stem == a.candidates[i])
        a.counts[i] = index == a.counts[i] ? index + 1 : -1;
    return false;
  }
  void inspect(llama_model *h, gguf_context *f, ggml_context *data, bool gpu,
               int vocab) {
    width = llama_model_n_embd(h);
    layers = llama_model_n_layer(h);
    heads = llama_model_n_head(h);
    if (llama_model_is_recurrent(h) || llama_model_is_hybrid(h) || !heads ||
        !layers) {
      reason = "Recurrent or hybrid state. Token debugging is available.";
      return;
    }
    const auto &family = familyFor(arch);
    candidates = family.operations;
    counts.resize(candidates.size());
    auto cfg = llama_context_default_params();
    cfg.n_ctx = 128;
    cfg.n_batch = cfg.n_ubatch = 32;
    cfg.n_threads = cfg.n_threads_batch = 8;
    cfg.offload_kqv = cfg.op_offload = gpu;
    cfg.flash_attn_type = LLAMA_FLASH_ATTN_TYPE_DISABLED;
    cfg.cb_eval = observe;
    cfg.cb_eval_user_data = this;
    Owner<llama_context, llama_free> ctx(llama_init_from_model(h, cfg));
    int ids[] = {0, 0, 0};
    if (!ctx || llama_decode(ctx.get(), llama_batch_get_one(ids, 3)) ||
        blocks != layers) {
      reason = "The backend did not expose a complete set of block outputs.";
      return;
    }
    standard = true;
    for (int i = 0; i < candidates.size(); i++)
      if (counts[i] == layers)
        ops.push_back(candidates[i]);
    layerNorm = family.projection == Projection::LayerNorm;
    auto out = ggml_get_tensor(data, "output.weight");
    if (!out)
      out = ggml_get_tensor(data, "token_embd.weight");
    auto norm = ggml_get_tensor(data, "output_norm.weight");
    auto suffix = layerNorm ? ".attention.layer_norm_epsilon"
                            : ".attention.layer_norm_rms_epsilon";
    auto key = gguf_find_key(f, (arch + suffix).c_str());
    if (key >= 0 && gguf_get_kv_type(f, key) == GGUF_TYPE_FLOAT32)
      epsilon = gguf_get_val_f32(f, key);
    if (family.projection == Projection::None) {
      reason = "No verified output projection for " + arch + ".";
      return;
    }
    attention =
        attentionBlocks == layers && !ops.empty() &&
        gguf_find_key(f, (arch + ".attention.sliding_window").c_str()) < 0;
    auto validBias = [&](const char *name, int size) {
      auto t = ggml_get_tensor(data, name);
      return !t || (t->type == GGML_TYPE_F32 && ggml_nelements(t) == size);
    };
    lens = out && out->ne[0] == width && out->ne[1] == vocab &&
           ggml_n_dims(out) == 2 && ggml_nbytes(out) < (1ull << 30) && norm &&
           norm->type == GGML_TYPE_F32 && ggml_nelements(norm) == width &&
           validBias("output_norm.bias", width) &&
           validBias("output.bias", vocab) && epsilon > 0 &&
           isfinite(epsilon) && size_t(vocab) * layers < (1ull << 26);
    if (!lens)
      reason = "Projection weights, size or normalization are unsupported.";
  }
  J describe() const {
    return {{"adapter", standard ? string(familyFor(arch).name) : "token"},
            {"tier", lens       ? "Deep"
                     : standard ? "Standard"
                                : "Universal"},
            {"layers", standard},
            {"lens", lens},
            {"operations", ops},
            {"intervention", lens && !ops.empty()},
            {"attention", attention},
            {"reason", reason}};
  }
};

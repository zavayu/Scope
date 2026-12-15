"""Windows x64 llama.cpp b8157 ABI only. Keep native ownership on one worker."""

import ctypes as c
import os, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ACTIVE = ROOT / "runtime" / "active.txt"
BIN = (
    Path(os.environ["SCOPE_VERIFY_DIR"])
    if "SCOPE_VERIFY_DIR" in os.environ
    else (
        ACTIVE.parent / ACTIVE.read_text().strip()
        if ACTIVE.exists()
        else ACTIVE.parent / "missing"
    )
)
if not (BIN / "llama.dll").exists():
    raise SystemExit("Missing local runtime. Run python install.py first.")
sys.path.insert(0, str(BIN / "python"))
try:
    import numpy as np
    import psutil
    import numpy.linalg
    import numpy.random
except (ImportError, AttributeError, OSError) as exc:
    raise SystemExit(f"Broken runtime ({exc}). Run python install.py --repair") from exc

dll_dir = os.add_dll_directory(str(BIN))
libs = [c.CDLL(str(BIN / name)) for name in ("ggml-base.dll", "ggml.dll", "llama.dll")]
P, I, S, B, Z, F = c.c_void_p, c.c_int, c.c_char_p, c.c_bool, c.c_size_t, c.c_float
Callback = c.CFUNCTYPE(B, P, B, P)
Log = c.CFUNCTYPE(None, I, S, P)


def bind(name, ret, *args):
    for lib in libs:
        if hasattr(lib, name):
            fn = getattr(lib, name)
            fn.argtypes, fn.restype = args, ret
            return fn
    raise ImportError(name)


class ModelParams(c.Structure):
    _fields_ = [
        ("devices", P),
        ("override", P),
        ("gpu", I),
        ("split", I),
        ("main", I),
        ("ratios", P),
        ("progress", P),
        ("user", P),
        ("kv", P),
        ("flags", B * 8),
    ]


class ContextParams(c.Structure):
    _fields_ = [
        ("ctx", I),
        ("batch", I),
        ("micro", I),
        ("seq", I),
        ("threads", I),
        ("parallel", I),
        ("other", I * 12),
        ("callback", P),
        ("user", P),
        ("types", I * 2),
        ("abort", P),
        ("data", P),
        ("flags", B * 6),
        ("samplers", P),
        ("count", Z),
    ]


class Batch(c.Structure):
    _fields_ = [("n", I), ("fields", P * 6)]


class Tensor(c.Structure):
    _fields_ = [("kind", I), ("buffer", P), ("dims", c.c_int64 * 4)]


class Message(c.Structure):
    _fields_ = [("role", S), ("content", S)]


@Log
def log(level, msg, _):
    if level == 4:
        print(msg.decode(errors="replace"), file=sys.stderr, end="")


bind("llama_log_set", None, Log, P)(log, None)
bind("ggml_backend_load_all_from_path", None, S)(bytes(BIN))
bind("llama_backend_init", None)()
device = bind("ggml_backend_dev_by_name", P, S)(b"Vulkan0")
gpu = bind("ggml_backend_dev_description", S, P)(device).decode() if device else None


def memory():
    free, total = Z(), Z()
    if device:
        bind("ggml_backend_dev_memory", None, P, P, P)(
            device, c.byref(free), c.byref(total)
        )
    return dict(
        rss=psutil.Process().memory_info().rss,
        vram=total.value - free.value if total.value and free.value else None,
    )


name_of = bind("ggml_get_name", S, P)
get_data = bind("ggml_backend_tensor_get", None, P, P, Z, Z)
free_ctx = bind("llama_free", None, P)
decode = bind("llama_decode", I, P, Batch)
batch = bind("llama_batch_get_one", Batch, P, I)
logits = bind("llama_get_logits_ith", c.POINTER(F), P, I)
eog = bind("llama_vocab_is_eog", B, P, I)
piece = bind("llama_token_to_piece", I, P, I, P, I, I, B)


def copy_logits(ptr, count):
    """Own the vocabulary row before llama.cpp reuses its output buffer."""
    if not ptr or count <= 0:
        raise ValueError("Missing model logits")
    row = (F * count).from_address(c.addressof(ptr.contents))
    return np.frombuffer(row, dtype=np.float32).astype(np.float64)


def snapshot(ptr):
    t = Tensor.from_address(ptr)
    shape = list(t.dims)
    while len(shape) > 1 and shape[-1] == 1:
        shape.pop()
    size = bind("ggml_nbytes", Z, P)(ptr)
    if t.kind != 0 or not bind("ggml_is_contiguous", B, P)(ptr):
        raise ValueError("Expected a contiguous F32 block output")
    a = np.empty(min(128, shape[0]), np.float32)
    get_data(ptr, a.ctypes.data, size - shape[0] * 4, a.nbytes)
    x = a[np.isfinite(a)].astype(float)
    stats = (
        dict(
            min=x.min(), max=x.max(), mean=x.mean(), std=x.std(), norm=np.linalg.norm(x)
        )
        if x.size
        else {}
    )
    return dict(
        name=name_of(ptr).decode(),
        op=bind("ggml_op_desc", S, P)(ptr).decode(),
        shape=shape,
        bytes=size,
        dtype="F32",
        device=bind("ggml_backend_buffer_name", S, P)(t.buffer).decode(),
        values=[float(v) if np.isfinite(v) else None for v in a],
        invalid=int(a.size - x.size),
        **stats,
    )


class Model:
    handle = None

    def close(self):
        if self.handle:
            bind("llama_model_free", None, P)(self.handle)
            self.handle = None

    def __init__(self, path, backend):
        path = Path(path).resolve()
        if path.suffix.lower() != ".gguf" or not path.is_file():
            raise ValueError("Choose an existing local .gguf file")
        with path.open("rb") as f:
            if f.read(4) != b"GGUF" or path.stat().st_size < 1024:
                raise ValueError("Invalid GGUF header or truncated download")
        if backend == "Vulkan" and not gpu:
            raise ValueError("Vulkan unavailable. Select CPU.")
        params = bind("llama_model_default_params", ModelParams)()
        self.accel = backend == "Vulkan"
        params.gpu = 999 if self.accel else 0
        devices = (P * 2)(device if self.accel else None, None)
        params.devices = c.cast(devices, P)
        m = self.handle = bind("llama_model_load_from_file", P, S, ModelParams)(
            bytes(path), params
        )
        if not m:
            raise ValueError(
                "llama.cpp could not load this GGUF. Check file integrity, architecture and available memory."
            )
        try:

            def meta(key):
                buf = c.create_string_buffer(512)
                bind("llama_model_meta_val_str", I, P, S, P, Z)(
                    m, key.encode(), buf, len(buf)
                )
                return buf.value.decode(errors="replace")

            arch = meta("general.architecture")
            if arch != "qwen2":
                raise ValueError(
                    f"Unsupported architecture {arch}. Choose a dense Qwen2 or Qwen2.5 GGUF."
                )
            desc = c.create_string_buffer(512)
            bind("llama_model_desc", I, P, P, Z)(m, desc, len(desc))
            self.info = dict(
                path=str(path),
                file=path.name,
                size=path.stat().st_size,
                mtime=path.stat().st_mtime_ns,
                arch=arch,
                name=meta("general.name"),
                description=desc.value.decode(),
                backend=backend,
                device=gpu if self.accel else "CPU",
                params=bind("llama_model_n_params", Z, P)(m),
                layers=bind("llama_model_n_layer", I, P)(m),
                threads=min(8, psutil.cpu_count(logical=False) or 4),
                runtime="llama.cpp b8157",
                context=bind("llama_model_n_ctx_train", I, P)(m),
            )
            self.vocab = bind("llama_model_get_vocab", P, P)(m)
            self.n = bind("llama_vocab_n_tokens", I, P)(self.vocab)
        except Exception:
            self.close()
            raise

    def tokens(self, text, chat):
        raw = text.encode()
        if chat:
            template = bind("llama_model_chat_template", S, P, S)(self.handle, None)
            buf = c.create_string_buffer(len(raw) + 8192)
            msg = Message(b"user", raw)
            if not template or not 0 < bind(
                "llama_chat_apply_template", I, S, P, Z, B, P, I
            )(template, c.byref(msg), 1, True, buf, len(buf)) < len(buf):
                raise ValueError("Unsupported chat template. Try Raw.")
            raw = buf.value
        ids = (I * 4096)()
        n = bind("llama_tokenize", I, P, S, I, P, I, B, B)(
            self.vocab, raw, len(raw), ids, 4096, True, chat
        )
        if n <= 0:
            raise ValueError("Empty input or prompt exceeds 4096 tokens")
        return ids[:n]

    def raw(self, i):
        buf = c.create_string_buffer(512)
        n = piece(self.vocab, i, buf, len(buf), 0, True)
        if n < 0:
            raise ValueError("Token piece exceeds buffer")
        return buf.raw[:n]

    def context(self, length, cb):
        p = bind("llama_context_default_params", ContextParams)()
        p.ctx, p.batch, p.micro = length, 512, 512
        p.threads = p.parallel = self.info["threads"]
        p.flags[1] = p.flags[3] = self.accel
        if cb:
            p.callback = c.cast(cb, P)
        ctx = bind("llama_init_from_model", P, P, ContextParams)(self.handle, p)
        if not ctx:
            raise RuntimeError("Context allocation failed")
        return ctx

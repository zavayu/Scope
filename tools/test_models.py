"""Fetch optional architecture regression fixtures. Weights stay outside Git."""

from concurrent.futures import ThreadPoolExecutor
from download import ROOT, verified

SPLIT = [
    "8a3a74042ae05dda34985dff2d49adf2ee3f9d0fd73b03fa6cc4307c924e4040",
    "4a70d35fdd275b054c29979da9c5d27e7045f011fdf11f736a652a03b1ffb355",
    "b2d72a3315df3e2834be32adbbc737ca02cc443125e26bbc2cfe8695ec3814bc",
]
MODELS = {
    **{
        f"stories15M-{i:05}-of-00003": (
            "ggml-org/models",
            f"tinyllamas/split/stories15M-q8_0-{i:05}-of-00003.gguf",
            digest,
        )
        for i, digest in enumerate(SPLIT, 1)
    },
    "smollm2": (
        "bartowski/SmolLM2-135M-Instruct-GGUF",
        "SmolLM2-135M-Instruct-Q4_K_M.gguf",
        "2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d",
    ),
    "gemma3": (
        "ggml-org/gemma-3-270m-it-GGUF",
        "gemma-3-270m-it-Q8_0.gguf",
        "0ef57d2c838458a1952664260dcba38e5bdda37494f3af732f06e4add24068e3",
    ),
    "qwen3": (
        "unsloth/Qwen3-0.6B-GGUF",
        "Qwen3-0.6B-Q4_K_M.gguf",
        "ac2d97712095a558e31573f62f466a3f9d93990898b0ec79d7c974c1780d524a",
    ),
    "gpt2": (
        "RichardErkhov/openai-community_-_gpt2-gguf",
        "gpt2.Q4_K_M.gguf",
        "73b8c6f1c90c8cfe21bc381febf21f1db6f48e6e3bdd3c9586d8a7d41701619a",
    ),
    "pythia": (
        "mradermacher/pythia-70m-GGUF",
        "pythia-70m.Q4_K_M.gguf",
        "e2ca05b3bd3a08a8f53aa200989d434f7f47f19906a31d0193280d674ae41374",
    ),
    "mamba": (
        "mradermacher/mamba-130m-hf-GGUF",
        "mamba-130m-hf.Q4_K_M.gguf",
        "ee04d6721c33e5ff8e7eb42c735f81751b8053a5209b67f183517599fa82f464",
    ),
}


def fetch(name):
    repo, file, digest = MODELS[name]
    verified(
        f"https://huggingface.co/{repo}/resolve/main/{file}",
        ROOT / "models" / f"{name}.gguf",
        digest,
    )
    print("Verified", name)


if __name__ == "__main__":
    (ROOT / "models").mkdir(exist_ok=True)
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(fetch, MODELS))

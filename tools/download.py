"""Fetch and SHA-256 verify pinned native dependencies and demo weights."""

import hashlib
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "runtime"
ARCHIVES = {
    "cpu": "a6f064bc6895f5dc9b4f826519fb43fc212c6d4110c5215c53706028c99468bd",
    "vulkan": "cd43faa522a8cfc4d1df5d2434f32ee8bf11f4a843b1f29f3ce44f1f748df22a",
}
DEMO = "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf"


def verified(url, target, digest):
    path = target
    if not target.exists():
        path = target.with_suffix(target.suffix + ".part")
        subprocess.run(["curl.exe", "-fL", "--retry", "3", url, "-o", path], check=True)
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise SystemExit(f"Checksum mismatch for {path}. Move it aside and retry.")
    if path != target:
        path.rename(target)


def demo():
    (ROOT / "models").mkdir(exist_ok=True)
    verified(
        DEMO,
        ROOT / "models/qwen.gguf",
        "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db",
    )


if __name__ == "__main__":
    demo()

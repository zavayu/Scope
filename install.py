"""Install a validated, private runtime without modifying an active installation."""

import argparse
import hashlib
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RUNTIME = ROOT / "runtime"
ACTIVE = RUNTIME / "active.txt"
ARCHIVES = {
    "cpu": "a6f064bc6895f5dc9b4f826519fb43fc212c6d4110c5215c53706028c99468bd",
    "vulkan": "cd43faa522a8cfc4d1df5d2434f32ee8bf11f4a843b1f29f3ce44f1f748df22a",
}
PACKAGES = ["numpy==2.4.2", "psutil==7.2.2"]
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


def check(folder):
    # Use a clean interpreter to catch partially installed wheels and lazy imports.
    subprocess.run(
        [
            sys.executable,
            "-I",
            "-c",
            """
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from native import np, psutil, c, memory
for package in (np, psutil):
    assert Path(package.__file__).is_relative_to(Path(sys.argv[2]) / 'python')
assert np.__version__ == '2.4.2' and psutil.__version__ == '7.2.2'
assert np.ctypeslib.as_array((c.c_float * 2)(3,4)).sum() == 7
assert np.linalg.norm([3.,4.]) == 5
assert np.random.default_rng(42).choice([1]) == 1
assert memory()['rss'] > 0
""",
            ROOT,
            folder,
        ],
        check=True,
        env={**os.environ, "SCOPE_VERIFY_DIR": str(folder)},
    )


def install(variant, repair):
    prefix = f"b8157-{variant}-{sys.implementation.cache_tag}-"
    if ACTIVE.exists() and not repair:
        current = RUNTIME / ACTIVE.read_text().strip()
        if current.name.startswith(prefix) and current.is_dir():
            try:
                check(current)
                return
            except subprocess.CalledProcessError:
                print("Runtime validation failed. Building a replacement.")
    archive = RUNTIME / f"{variant}.zip"
    verified(
        f"https://github.com/ggml-org/llama.cpp/releases/download/b8157/llama-b8157-bin-win-{variant}-x64.zip",
        archive,
        ARCHIVES[variant],
    )
    folder = Path(tempfile.mkdtemp(prefix=prefix, dir=RUNTIME))
    with zipfile.ZipFile(archive) as z:
        for name in z.namelist():
            if name.endswith(".dll"):
                z.extract(name, folder)
    subprocess.run(
        [
            sys.executable,
            "-m",
            "pip",
            "install",
            "--only-binary=:all:",
            "--target",
            folder / "python",
            *PACKAGES,
        ],
        check=True,
    )
    check(folder)
    pending = folder / "active.tmp"
    pending.write_text(folder.name)
    pending.replace(ACTIVE)


def demo():
    (ROOT / "models").mkdir(exist_ok=True)
    verified(
        DEMO,
        ROOT / "models/qwen.gguf",
        "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db",
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--demo", action="store_true", help="Fetch and verify the Qwen demo"
    )
    parser.add_argument("--cpu-only", action="store_true", help="Exclude Vulkan")
    parser.add_argument(
        "--repair", action="store_true", help="Build a new private runtime"
    )
    args = parser.parse_args()
    if sys.platform != "win32" or sys.maxsize < 2**32 or sys.version_info < (3, 11):
        parser.error("Use Windows x64 and 64-bit Python 3.11 or later")
    RUNTIME.mkdir(exist_ok=True)
    (ROOT / "models").mkdir(exist_ok=True)
    install("cpu" if args.cpu_only else "vulkan", args.repair)
    if args.demo:
        demo()
    print(
        "Python reference engine verified. Use python build.py --release for the desktop app."
    )


if __name__ == "__main__":
    main()

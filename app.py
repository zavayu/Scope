"""Compatibility entry point. The application runs entirely in native binaries."""

from pathlib import Path
import subprocess
import sys

if __name__ == "__main__":
    exe = Path(__file__).resolve().parent / "dist" / "scope.exe"
    if not exe.exists():
        raise SystemExit("Run python build.py --release --demo first.")
    raise SystemExit(subprocess.call([exe, *sys.argv[1:]]))

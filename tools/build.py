"""Build the Windows x64 worker, web assets, and portable Scope directory."""

import argparse, hashlib, json, os, re, shutil, subprocess, zipfile
from pathlib import Path
from download import RUNTIME, ROOT, ARCHIVES, verified, demo

os.chdir(ROOT)
HEADERS = RUNTIME / "headers"
OUT = ROOT / "dist"


def run(*args, **kw):
    subprocess.run(args, check=True, **kw)


def worker(variant):
    HEADERS.mkdir(exist_ok=True)
    for name, sha in json.loads(Path("tools/headers.json").read_text()).items():
        url = (
            "https://raw.githubusercontent.com/ggml-org/llama.cpp/b8157/"
            + ("include/" if name == "llama.h" else "ggml/include/")
            + name
        )
        if name == "json.hpp":
            url = "https://raw.githubusercontent.com/nlohmann/json/v3.12.0/single_include/nlohmann/json.hpp"
        verified(url, HEADERS / name, sha)
    archive = RUNTIME / (variant + ".zip")
    verified(
        "https://github.com/ggml-org/llama.cpp/releases/download/b8157/llama-b8157-bin-win-"
        + variant
        + "-x64.zip",
        archive,
        ARCHIVES[variant],
    )
    with zipfile.ZipFile(archive) as z:
        for name in z.namelist():
            if name.endswith(".dll") and name not in {"ggml-rpc.dll", "mtmd.dll"}:
                dest = OUT / name
                data = z.read(name)
                if not dest.exists() or dest.read_bytes() != data:
                    dest.write_bytes(data)
    if variant == "cpu" and (OUT / "ggml-vulkan.dll").exists():
        raise SystemExit("Use a fresh dist directory for CPU-only builds")
    vswhere = (
        Path(os.environ["ProgramFiles(x86)"])
        / "Microsoft Visual Studio/Installer/vswhere.exe"
    )
    vs = subprocess.check_output(
        [
            vswhere,
            "-latest",
            "-products",
            "*",
            "-requires",
            "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
            "-property",
            "installationPath",
        ],
        text=True,
    ).strip()
    if not vs:
        raise SystemExit("Install MSVC Desktop development with C++")
    vc = Path(vs) / "VC/Auxiliary/Build/vcvars64.bat"
    env = dict(os.environ)
    for line in subprocess.check_output(
        f'cmd.exe /d /s /c ""{vc}" >nul && set"', text=True, errors="replace"
    ).splitlines():
        if "=" in line and not line.startswith("="):
            k, v = line.split("=", 1)
            env[k.upper()] = v
    os.environ["PATH"] = env["PATH"]
    libs = []
    for lib in ("llama", "ggml", "ggml-base"):
        dll = OUT / (lib + ".dll")
        exports = subprocess.check_output(
            ["dumpbin.exe", "/nologo", "/exports", dll], env=env, text=True
        )
        funcs = re.findall(
            r"^\s*\d+\s+[0-9A-F]+\s+[0-9A-F]+\s+((?:gguf|ggml|llama)_\w+)",
            exports,
            re.M,
        )
        f = RUNTIME / (lib + ".def")
        f.write_text("LIBRARY " + dll.name + "\nEXPORTS\n" + "\n".join(funcs) + "\n")
        implib = RUNTIME / (lib + ".lib")
        run(
            "lib.exe", "/nologo", "/machine:x64", f"/def:{f}", f"/out:{implib}", env=env
        )
        libs.append(implib)
    run(
        "cl.exe",
        "/nologo",
        "/std:c++20",
        "/EHsc",
        "/utf-8",
        "/O2",
        "/MD",
        "/DNOMINMAX",
        "/DGGML_SHARED",
        "/DLLAMA_SHARED",
        f"/I{HEADERS}",
        f"/Fo{RUNTIME / 'worker.obj'}",
        f"/Fe{OUT / 'scope-worker.exe'}",
        "worker/main.cpp",
        *libs,
        env=env,
    )


def assets():
    (RUNTIME / "web").mkdir(exist_ok=True)
    if not Path("node_modules/.bin/esbuild.cmd").exists():
        run("npm.cmd", "ci", "--no-audit", "--no-fund")
    run("npm.cmd", "run", "build")
    for f in ("index.html", "style.css", "workspace.css"):
        shutil.copy2(ROOT / "frontend" / f, OUT)
    shutil.copy2(RUNTIME / "web/workspace.js", OUT)


def package(variant):
    """Only include explicit runtime assets. Never ship test profiles, recordings or GGUFs."""
    out = ROOT / "release"
    out.mkdir(exist_ok=True)
    dest = out / f"Scope-0.2.0-windows-x64-{variant}.zip"
    assets = [
        "scope.exe",
        "scope-worker.exe",
        "index.html",
        "style.css",
        "workspace.css",
        "workspace.js",
    ]
    with zipfile.ZipFile(RUNTIME / (variant + ".zip")) as lib:
        assets.extend(
            name
            for name in lib.namelist()
            if name.endswith(".dll") and name not in {"ggml-rpc.dll", "mtmd.dll"}
        )
    crates = json.loads(
        subprocess.check_output(
            [
                "cargo",
                "metadata",
                "--locked",
                "--offline",
                "--filter-platform",
                "x86_64-pc-windows-msvc",
                "--format-version",
                "1",
            ]
        )
    )
    with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED, strict_timestamps=False) as z:
        for name in assets:
            z.write(OUT / name, "Scope/" + name)
        for f in [
            Path("README.md"),
            Path("assets/scope.png"),
            Path("assets/attention.png"),
            Path("examples/bench.json"),
            Path("docs/ARCHITECTURE.md"),
            Path("sdk/python/scope_trace.py"),
            Path("sdk/python/pyproject.toml"),
            *Path("notices").glob("*.txt"),
        ]:
            z.write(f, "Scope/" + f.as_posix())
        for name in ["react", "react-dom", "scheduler", "lucide-react"]:
            z.write(
                Path("node_modules") / name / "LICENSE",
                "Scope/notices/" + name + ".txt",
            )
        for crate in crates["packages"]:
            if not crate["source"]:
                continue
            directory = Path(crate["manifest_path"]).parent
            for f in directory.glob("LICENSE*"):
                if f.is_file():
                    z.write(
                        f,
                        "Scope/notices/rust/"
                        + crate["name"]
                        + "-"
                        + crate["version"]
                        + "/"
                        + f.name,
                    )
    with dest.open("rb") as data:
        print(dest, hashlib.file_digest(data, "sha256").hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", choices=["worker", "ui", "host"])
    parser.add_argument("--cpu-only", action="store_true")
    parser.add_argument("--release", action="store_true")
    parser.add_argument("--demo", action="store_true")
    parser.add_argument("--package", action="store_true")
    args = parser.parse_args()
    if args.package and (args.only or not args.release):
        parser.error("Use --package with a full --release build")
    RUNTIME.mkdir(exist_ok=True)
    OUT.mkdir(exist_ok=True)
    if args.demo:
        demo()
    if args.only in (None, "worker"):
        worker("cpu" if args.cpu_only else "vulkan")
    if args.only in (None, "ui"):
        assets()
    if args.only in (None, "host"):
        run("cargo", "build", "--locked", *(["--release"] if args.release else []))
        shutil.copy2(
            Path("target") / ("release" if args.release else "debug") / "scope.exe", OUT
        )
    if args.package:
        package("cpu" if args.cpu_only else "vulkan")

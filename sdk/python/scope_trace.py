"""Offline trace analysis and repeatable local experiments. Standard library only."""

from __future__ import annotations

import argparse
import itertools
import json
import statistics
import subprocess
from pathlib import Path

def worker_path(exe=None):
    """Find a sibling distribution or checkout worker when running from source."""
    if exe is not None:
        return Path(exe).resolve(strict=True)
    here = Path(__file__).resolve().parent
    if here.name == "python" and here.parent.name == "sdk":
        root = here.parent.parent
        for folder in (root, root / "dist"):
            candidate = folder / "scope-worker.exe"
            if candidate.is_file():
                return candidate
    raise FileNotFoundError("Pass --worker with the path to scope-worker.exe")


class Trace:
    def __init__(self, data):
        if data.get("version") != 1:
            raise ValueError("Expected a Scope version 1 recording")
        self.data = data
        self.tokens = [e for e in data["events"] if e["kind"] == "token"]

    @classmethod
    def open(cls, path):
        return cls(json.loads(Path(path).read_text(encoding="utf8")))

    def layers(self, token_number):
        """Blocks contributing to a one-based output sample, final prefill batch only."""
        if not 1 <= token_number <= len(self.tokens):
            raise IndexError("Unknown output position")
        sample = self.tokens[token_number - 1]
        return [
            e
            for e in self.data["events"]
            if e["kind"] == "layer"
            and e["step"] == sample["step"]
            and e["last"] == sample["pos"] - 1
        ]

    def summary(self):
        steps = [
            e["ms"]
            for e in self.data["events"]
            if e["kind"] == "evaluated" and e["step"]
        ]
        return dict(
            model=self.data["model"]["name"],
            backend=self.data["model"]["backend"],
            samples=len(self.tokens),
            ids=[t["token"]["id"] for t in self.tokens],
            ttft_ms=self.tokens[0]["at"] if self.tokens else None,
            decode_tps=1000 / statistics.mean(steps) if steps and sum(steps) else None,
            active_ms=self.data["active"],
            output=self.data["output"],
        )


class Worker:
    def __init__(self, exe=None):
        self.process = subprocess.Popen(
            [worker_path(exe)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf8",
        )

    def __enter__(self):
        if self.read().get("protocol") != 1:
            raise RuntimeError("Unknown worker version")
        return self

    def __exit__(self, *_):
        self.process.stdin.close()
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()
        self.process.stdout.close()

    def read(self):
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError("Worker exited during experiment")
        frame = json.loads(line)
        if frame.get("error"):
            raise RuntimeError(frame["error"])
        return frame

    def send(self, **payload):
        self.process.stdin.write(json.dumps(payload) + "\n")
        self.process.stdin.flush()

    def load(self, path, backend):
        self.send(cmd="load", path=str(Path(path).resolve()), backend=backend)
        self.model = self.read()["model"]

    def profile(self, prompt, settings):
        config = {
            "limit": 32,
            "context": 1024,
            "seed": 42,
            "temp": 0,
            "k": 40,
            "p": 0.95,
            **settings,
            "mode": "Profile",
            "first": False,
            "token": None,
            "entropy": None,
            "prob": None,
            "prompt": prompt,
        }
        self.send(cmd="run", settings=config)
        events = []
        while True:
            frame = self.read()
            if "event" in frame:
                events.append(frame["event"])
            if frame.get("state") == "completed":
                return Trace(
                    {
                        **frame,
                        "model": self.model,
                        "settings": config,
                        "version": 1,
                        "events": events,
                    }
                )


def benchmark(config_path, *, worker_exe=None):
    config_path = Path(config_path)
    config = json.loads(config_path.read_text(encoding="utf8"))
    warmup = config.get("warmup", 1)
    repeat = config.get("repeat", 3)
    if not 0 <= warmup <= 10 or not 1 <= repeat <= 100:
        raise ValueError("Use 0–10 warm-ups and 1–100 trials")
    for path, backend in itertools.product(
        config["models"], config.get("backends", ["CPU"])
    ):
        with Worker(worker_exe) as worker:
            worker.load(config_path.parent / path, backend)
            for prompt in config["prompts"]:
                trials = []
                for i in range(warmup + repeat):
                    run = worker.profile(prompt, config.get("settings", {}))
                    if i >= warmup:
                        trials.append(run.summary())
                medians = {}
                for k in ("ttft_ms", "decode_tps", "active_ms"):
                    data = [r[k] for r in trials if r[k] is not None]
                    medians[k] = statistics.median(data) if data else None
                yield dict(
                    file=path,
                    sha256=worker.model["sha256"],
                    device=worker.model["device"],
                    runtime=worker.model["runtime"],
                    settings=run.data["settings"],
                    warmup=warmup,
                    median=medians,
                    repeatable=all(t["ids"] == trials[0]["ids"] for t in trials),
                    trials=trials,
                )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["inspect", "bench"])
    parser.add_argument("file", type=Path)
    parser.add_argument("--worker", type=Path, help="Native scope-worker.exe for benchmarks")
    args = parser.parse_args()
    results = (
        list(benchmark(args.file, worker_exe=args.worker))
        if args.action == "bench"
        else Trace.open(args.file).summary()
    )
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()

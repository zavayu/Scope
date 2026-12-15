"""Offline SDK checks. Run via unittest discovery from the repository root."""
import json
import tempfile
import unittest
from pathlib import Path

from sdk.python.scope_trace import Trace, benchmark, worker_path


class SDK(unittest.TestCase):
    def test_final_batch_and_summary(self):
        final = {"kind": "layer", "step": 0, "last": 513, "layer": 0}
        data = {
            "version": 1,
            "model": {"name": "example", "backend": "CPU"},
            "active": 18,
            "output": "é",
            "events": [
                {**final, "last": 511},
                final,
                {"kind": "evaluated", "step": 0, "ms": 10},
                {"kind": "token", "step": 0, "pos": 514, "token": {"id": 4}, "at": 11},
                {"kind": "evaluated", "step": 1, "ms": 5},
            ],
        }
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "trace.json"
            path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf8")
            trace = Trace.open(path)
        self.assertEqual(trace.layers(1), [final])
        self.assertEqual(trace.summary()["output"], "é")
        self.assertEqual(trace.summary()["decode_tps"], 200)
        for position in (0, 2):
            with self.assertRaises(IndexError):
                trace.layers(position)

    def test_invalid_inputs(self):
        with self.assertRaises(ValueError):
            Trace({"version": 99})
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaises(FileNotFoundError):
                worker_path(Path(folder) / "missing.exe")
            config = Path(folder) / "experiment.json"
            config.write_text('{"repeat": 0}', encoding="utf8")
            with self.assertRaises(ValueError):
                list(benchmark(str(config)))

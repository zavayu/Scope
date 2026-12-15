"""Run from the source checkout after building the portable archive and demo."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

import test_host
from scope_trace import Trace


class Portable(unittest.TestCase):
    wait = test_host.Host.wait
    call = test_host.Host.call
    load = test_host.Host.load

    def test_extracted_inference(self):
        with tempfile.TemporaryDirectory(dir="runtime") as folder:
            root = Path(folder).resolve() / "Scope"
            with zipfile.ZipFile(archive) as z:
                self.assertIsNone(z.testzip())
                for name in z.namelist():
                    self.assertNotIn(".test", name)
                    self.assertFalse(name.endswith((".gguf", ".sqlite")))
                    if name.endswith(".json"):
                        self.assertEqual(name, "Scope/examples/bench.json")
                z.extractall(folder)
            for asset in ["scope.png", "workspace.js", "README.md", "index.html"]:
                self.assertTrue((root / asset).is_file())
            with subprocess.Popen(
                [root / "scope.exe", "--server", "--test"],
                cwd=root, stdout=subprocess.PIPE
            ) as server:
                try:
                    self.assertTrue(server.stdout.readline())
                    self.wait("idle")
                    self.load()
                    self.call("run", settings=dict(
                        mode="Debug", context=512, limit=2, first=False,
                        lens=1, temp=0, prompt="The capital of France is"
                    ))
                    self.wait("completed")
                    self.assertEqual(len(self.state["events"]), 54)
                    trace = root / "sample.json"
                    trace.write_text(json.dumps(self.state), encoding="utf8")
                    run = Trace.open(trace)
                    self.assertEqual(len(run.layers(1)), 24)
                    self.assertEqual(len(run.tokens[0]["lens"]), 24)
                    result = subprocess.check_output(
                        [sys.executable, "scope_trace.py", "inspect", trace], cwd=root
                    )
                    self.assertEqual(json.loads(result)["output"], " Paris.")
                finally:
                    server.terminate()
                    server.wait(timeout=5)


if __name__ == "__main__":
    archive = Path(sys.argv.pop(1)) if len(sys.argv) > 1 else Path(
        "release/Scope-0.2.0-windows-x64-vulkan.zip"
    )
    unittest.main()

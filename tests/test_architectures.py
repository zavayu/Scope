"""Optional integration matrix. Fetch fixtures with python tools/test_models.py."""

import json
from pathlib import Path
import unittest

import test_worker

FAMILIES = {
    "qwen": ("qwen2", "Deep"),
    "smollm2": ("llama", "Deep"),
    "qwen3": ("qwen3", "Deep"),
    "gpt2": ("gpt2", "Deep"),
    "pythia": ("gptneox", "Deep"),
    "gemma3": ("gemma3", "Standard"),
    "stories15M-00001-of-00003": ("llama", "Standard"),
    "mamba": ("mamba", "Universal"),
}


class Architectures(unittest.TestCase):
    setUp = test_worker.Worker.setUp
    tearDown = test_worker.Worker.tearDown
    receive = test_worker.Worker.receive
    send = test_worker.Worker.send
    until = test_worker.Worker.until

    def exercise(self, name, backend):
        path = Path("models") / (name + ".gguf")
        if not path.exists():
            self.skipTest("Missing " + name + " fixture")
        if backend == "Vulkan" and not self.gpu:
            self.skipTest("No Vulkan device")
        self.send("load", path=str(path.resolve()), backend=backend)
        model = self.until("ready")["model"]
        caps = model["capabilities"]
        self.assertEqual((model["arch"], caps["tier"]), FAMILIES[name])
        if name.startswith("stories"):
            self.assertEqual(model["shards"], 3)
            self.assertEqual(len(model["weights"]), 57)
            self.assertEqual(
                model["size"],
                sum(
                    f.stat().st_size
                    for f in path.parent.glob("stories15M-*-of-00003.gguf")
                ),
            )
        config = dict(
            context=min(512, model["context"]),
            limit=3,
            temp=0,
            prompt="The capital of France is",
            mode="Profile",
            first=False,
        )

        def run(**overrides):
            self.events.clear()
            self.send("run", settings={**config, **overrides})
            self.until("completed")
            tokens = [e for e in self.events if e["kind"] == "token"]
            self.assertTrue(tokens)
            return tokens

        profile = run()
        config["mode"] = "Debug"
        debug = run()
        self.assertEqual(
            [e["token"]["id"] for e in debug], [e["token"]["id"] for e in profile]
        )
        layers = [e["layer"] for e in self.events if e["kind"] == "layer"]
        self.assertEqual(
            layers, list(range(model["layers"])) * len(debug) if caps["layers"] else []
        )
        self.send("preview", step=0, temp=0)
        self.assertEqual(
            self.receive()["preview"]["token"]["id"], debug[0]["token"]["id"]
        )
        if not caps["lens"]:
            self.send("run", settings={**config, "lens": 1})
            self.assertIn(
                "unavailable", json.loads(self.child.stdout.readline())["error"]
            )
            self.send("run", settings={**config, "first": True})
            self.until("paused")
            self.assertEqual(
                self.events[-1]["kind"], "layer" if caps["layers"] else "token"
            )
            self.send("stop")
            self.until("cancelled")
            return

        self.assertTrue(caps["attention"] and caps["intervention"])
        config.update(opLayer=1, head=1, lens=1, limit=1)
        baseline = run()[0]
        self.assertNotIn("lensError", baseline)
        self.assertEqual(len(baseline["lens"]), model["layers"])
        self.assertAlmostEqual(
            baseline["lens"][-1]["prob"], baseline["token"]["prob"], delta=0.002
        )
        operations = [
            e["tensor"]["name"] for e in self.events if e["kind"] == "operation"
        ]
        self.assertEqual(operations, [op + "-1" for op in caps["operations"]])
        edited = run(scale=0)[0]
        tensor = next(
            e["tensor"] for e in self.events if e["kind"] == "layer" and e["layer"] == 1
        )
        self.assertEqual(tensor["scale"], 0)
        self.assertEqual(tensor["norm"], 0)
        attention = tensor["attention"]
        self.assertEqual(attention["head"], 1)
        self.assertEqual(len(attention["weights"]), edited["pos"])
        self.assertAlmostEqual(sum(attention["weights"]), 1, delta=0.005)
        self.assertNotAlmostEqual(
            edited["token"]["prob"], baseline["token"]["prob"], places=5
        )
        restored = run()[0]
        self.assertAlmostEqual(
            restored["token"]["prob"], baseline["token"]["prob"], delta=0.001
        )


for family in FAMILIES:
    for device in ("CPU", "Vulkan"):
        setattr(
            Architectures,
            f"test_{family.replace('-', '_')}_{device}",
            lambda self, name=family, backend=device: self.exercise(name, backend),
        )

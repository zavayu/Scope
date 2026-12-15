import subprocess, unittest, json, pathlib


class Worker(unittest.TestCase):
    def send(self, cmd, **data):
        self.child.stdin.write(json.dumps(dict(cmd=cmd, **data)) + "\n")
        self.child.stdin.flush()

    def receive(self):
        line = self.child.stdout.readline()
        self.assertTrue(line, "Worker exited unexpectedly")
        frame = json.loads(line)
        self.assertNotIn("error", frame)
        return frame

    def until(self, state):
        while True:
            frame = self.receive()
            if "event" in frame:
                self.events.append(frame["event"])
            if frame.get("state") == state:
                return frame

    def setUp(self):
        self.child = subprocess.Popen(
            ["dist/scope-worker.exe"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf8",
        )
        self.events = []
        self.gpu = self.receive()["gpu"]

    def tearDown(self):
        self.child.stdin.close()
        self.child.wait(timeout=5)
        self.child.stdout.close()

    def exercise(self, backend):
        self.send(
            "load",
            path=str(pathlib.Path("models/qwen.gguf").resolve()),
            backend=backend,
        )
        model = self.until("ready")["model"]
        self.assertEqual(len(model["weights"]), 291)
        standard = dict(
            prompt="The capital of France is", context=1024, limit=8, mode="Profile"
        )
        self.send("run", settings=standard)
        expected = [12095, 13, 1084, 374, 279, 7772, 3283, 304]
        profile = self.until("completed")
        tokens = lambda: [e for e in self.events if e["kind"] == "token"]
        self.assertEqual([t["token"]["id"] for t in tokens()], expected)
        self.events.clear()
        self.send("run", settings={**standard, "mode": "Debug", "lens": 1})
        self.until("paused")
        self.send("layer")
        self.until("paused")
        self.assertEqual(self.events[-1]["layer"], 1)
        self.send("token")
        self.until("paused")
        first = tokens()[0]
        self.assertEqual(len(first["lens"]), model["layers"])
        last = first["lens"][-1]
        print(
            backend,
            profile["output"],
            "projection",
            first["projectionMs"],
            "ms",
            last,
            first["token"],
            flush=True,
        )
        self.assertEqual(last["top"]["id"], first["token"]["id"])
        self.assertAlmostEqual(last["prob"], first["token"]["prob"], delta=0.001)
        self.send("continue")
        self.until("completed")
        self.assertEqual([t["token"]["id"] for t in tokens()], expected)
        self.send("preview", step=0, temp=1.0, k=2, p=1.0)
        top = self.receive()["preview"]["top"]
        self.assertAlmostEqual(sum(x["post"] for x in top), 1.0)
        self.assertEqual(top[2]["post"], 0)
        self.events.clear()
        self.send("run", settings={**standard, "prefix": [top[1]["id"]], "entropy": 0})
        self.until("paused")
        self.assertEqual(tokens()[0]["token"]["id"], top[1]["id"])
        self.send("stop")
        self.until("cancelled")
        self.events.clear()
        self.send("run", settings={**standard, "mode": "Debug", "opLayer": 1})
        self.until("paused")
        for name in ("attn_norm", "ffn_inp", "ffn_norm", "ffn_out"):
            self.send("operation")
            self.until("paused")
            self.assertEqual(self.events[-1]["tensor"]["name"], name + "-1")
        self.send("continue")
        self.until("completed")
        self.assertEqual([t["token"]["id"] for t in tokens()], expected)

    def test_cpu(self):
        self.exercise("CPU")

    def test_gpu(self):
        if not self.gpu:
            self.skipTest("No Vulkan0")
        self.exercise("Vulkan")

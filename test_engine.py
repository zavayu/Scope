import unittest, time, os, json
from engine import Engine, n


class NativeBuffer(unittest.TestCase):
    def test_exclusive_windows_listener(self):
        from app import ScopeServer, Handler

        with ScopeServer(("127.0.0.1", 0), Handler) as first:
            with self.assertRaises(OSError):
                with ScopeServer(first.server_address, Handler):
                    self.fail("A second listener claimed the live port")

    def test_logits_owned_after_native_reuse(self):
        buf = (n.F * 3)(1.25, -2, 4)
        row = n.copy_logits(n.c.cast(buf, n.c.POINTER(n.F)), 3)
        buf[0] = 0
        self.assertEqual(row.tolist(), [1.25, -2, 4])
        with self.assertRaises(ValueError):
            n.copy_logits(None, 3)


class Integration(unittest.TestCase):
    def setUp(self):
        self.e = Engine()
        self.send = self.e.command

    def wait(self, state):
        e = self.e
        with e.cv:
            e.cv.wait_for(lambda: e.state in (state, "failed"), timeout=45)
            self.assertEqual(e.state, state, e.error)
        return e.view()

    def test_invalid(self):
        self.send("load", path="missing.gguf", backend="CPU")
        self.assertIn("existing", self.wait("failed")["error"])

    def exercise(self, backend):
        self.send("load", path=os.getenv("MODEL", "models/qwen.gguf"), backend=backend)
        info = self.wait("ready")["model"]
        self.assertEqual(info["arch"], "qwen2")
        self.send("run", settings=dict(mode="Profile", limit=8))
        profile = self.wait("completed")
        self.assertTrue(profile["output"])
        self.assertFalse(any(x["kind"] == "layer" for x in profile["events"]))
        self.send("run", settings=dict(limit=8))
        one = self.wait("paused")
        time.sleep(0.06)
        self.assertEqual(one["active"], self.e.view()["active"])
        self.send("layer")
        two = self.wait("paused")
        a, b = one["events"][-1], two["events"][-1]
        self.assertEqual((a["layer"], b["layer"]), (0, 1))
        self.assertIn(backend, b["tensor"]["device"])
        self.assertNotEqual(a["tensor"]["values"], b["tensor"]["values"])
        for j in (1, 2):
            self.send("token")
            v = self.wait("paused")
            self.assertEqual(v["events"][-1]["number"], j)
        self.send("continue")
        debug = self.wait("completed")
        self.assertGreater(debug["elapsed"] - debug["active"], 50)
        tokens = lambda d: [
            x["token"]["id"] for x in d["events"] if x["kind"] == "token"
        ]
        print(backend, profile["output"], tokens(profile), tokens(debug), flush=True)
        self.assertEqual(tokens(profile), tokens(debug))
        self.assertEqual(tokens(profile)[0], 12095)
        for run in (profile, debug):
            self.assertGreaterEqual(run["elapsed"], run["active"])
            self.assertGreater(run["memory"]["rss"], 0)
            for event in run["events"]:
                self.assertLessEqual(event["at"], run["active"])
                if event["kind"] == "token":
                    self.assertEqual(event["top"][0], event["token"])
        self.assertTrue(
            all(
                len(x["tensor"]["values"]) <= 128
                for x in debug["events"]
                if x["kind"] == "layer"
            )
        )
        json.dumps(debug, allow_nan=False)
        self.send("restart")
        self.assertNotEqual(self.wait("paused")["id"], debug["id"])
        self.send("stop")
        self.wait("cancelled")
        self.send("run", settings=dict(first=False, layer=3))
        self.assertEqual(self.wait("paused")["events"][-1]["layer"], 3)
        self.send("continue")
        self.send("stop")
        self.wait("cancelled")
        self.send(
            "run", settings=dict(mode="Profile", token=1, chat=True, prompt="Hello")
        )
        self.assertEqual(self.wait("paused")["events"][-1]["number"], 1)
        self.send("stop")
        self.wait("cancelled")
        self.send("unload")
        self.wait("idle")

    def test_cpu(self):
        self.exercise("CPU")

    def test_recover_from_failed_load_and_finish_last_step(self):
        self.send("load", path=os.getenv("MODEL", "models/qwen.gguf"), backend="CPU")
        original = self.wait("ready")
        self.send("load", path="missing.gguf", backend="CPU")
        self.assertEqual(self.wait("failed")["model"], original["model"])
        self.send("run", settings=dict(limit=2, token=3))
        self.assertIn("breakpoint", self.wait("failed")["error"])
        self.send("run", settings=dict(limit=1))
        paused = self.wait("paused")
        with self.assertRaisesRegex(ValueError, "Session changed"):
            self.send("continue", id=original["id"])
        self.send("token", id=paused["id"])
        end = self.wait("completed")
        self.assertEqual(end["output"], " Paris")
        self.assertEqual(end["events"][-1]["number"], 1)
        self.assertEqual(
            self.e.view(end["id"], len(paused["events"]))["events"],
            end["events"][len(paused["events"]) :],
        )
        self.send("unload")
        self.wait("idle")

    def test_batches_and_seed(self):
        self.send("load", path=os.getenv("MODEL", "models/qwen.gguf"), backend="CPU")
        self.wait("ready")
        self.send("run", settings=dict(limit=129))
        self.assertIn("128", self.wait("failed")["error"])
        self.send(
            "run",
            settings=dict(prompt=" Science" * 520, mode="Profile", temp=0.7, limit=5),
        )
        first = self.wait("completed")
        batches = [e for e in first["events"] if e["kind"] == "prefill"]
        self.assertEqual(len(batches), 2)
        self.assertEqual(batches[1]["pos"], 512)
        self.send("restart")
        again = self.wait("completed")
        self.assertEqual(first["output"], again["output"])
        self.send("unload")
        self.wait("idle")

    @unittest.skipUnless(n.gpu, "No Vulkan device")
    def test_vulkan(self):
        self.exercise("Vulkan")

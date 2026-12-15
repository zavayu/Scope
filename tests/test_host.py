import os, pathlib, unittest, subprocess, json, time, urllib.request as http

BASE = "http://127.0.0.1:8771"


class Host(unittest.TestCase):
    def setUp(self):
        self.proc = subprocess.Popen(
            ["dist/scope.exe", "--server", "--test"], stdout=subprocess.PIPE
        )
        self.assertTrue(self.proc.stdout.readline())
        self.wait("idle")

    def tearDown(self):
        self.proc.terminate()
        self.proc.wait()
        self.proc.stdout.close()

    def call(self, cmd, expected_error=None, **extra):
        data = json.dumps(dict(cmd=cmd, id=self.state["id"], **extra)).encode()
        v = json.load(
            http.urlopen(
                http.Request(
                    BASE + "/command",
                    data,
                    {"Origin": BASE, "Content-Type": "application/json"},
                ),
                timeout=8,
            )
        )
        self.assertEqual(v.get("error"), expected_error)
        return v

    def wait(self, state):
        for _ in range(200):
            self.state = json.load(http.urlopen(BASE + "/state", timeout=5))
            if self.state["state"] == state:
                return
            time.sleep(0.04)
        self.fail((self.state["state"], self.state["error"]))

    def load(self):
        self.call(
            "load", path=str(pathlib.Path("models/qwen.gguf").resolve()), backend="CPU"
        )
        self.wait("ready")

    def test_exclusive_windows_listener(self):
        with subprocess.Popen(
            ["dist/scope.exe", "--server", "--test"], stderr=subprocess.PIPE
        ) as duplicate:
            self.assertNotEqual(duplicate.wait(timeout=5), 0)
        self.wait("idle")

    def test_stream_and_history(self):
        self.load()
        with http.urlopen(BASE + "/events", timeout=5) as stream:
            self.assertEqual(json.loads(stream.readline()[6:])["state"], "ready")
            self.call(
                "run",
                settings=dict(
                    mode="Debug",
                    context=512,
                    limit=3,
                    prompt="The capital of France is",
                    first=False,
                ),
            )
            events = []
            for line in stream:
                if not line.startswith(b"data: "):
                    continue
                snap = json.loads(line[6:])
                self.assertEqual(len(events), snap["offset"])
                events.extend(snap["events"])
                if snap["state"] == "completed":
                    break
        self.wait("completed")
        self.assertEqual(len(events), 81)
        self.assertEqual(self.state["events"], events)
        self.assertEqual(
            self.call("preview", step=0, temp=0)["token"]["piece"], " Paris"
        )
        key = self.call("record")["runs"][0]["id"]
        self.assertEqual(self.call("recall", key=key)["events"], events)
        self.call("forget", key=key)

    def test_token_only_override(self):
        self.call(
            "load",
            path=str(pathlib.Path("models/qwen.gguf").resolve()),
            backend="CPU",
            tokenOnly=True,
        )
        self.wait("ready")
        self.assertEqual(self.state["model"]["capabilities"]["tier"], "Universal")
        self.call(
            "run",
            settings=dict(
                mode="Debug", context=512, limit=2, prompt="The capital of France is"
            ),
        )
        self.wait("paused")
        self.assertEqual(self.state["output"], " Paris")
        self.call("layer", expected_error="This model supports token stepping only")
        self.call("token")
        self.wait("completed")
        self.assertEqual(self.state["output"], " Paris.")

    def test_crash(self):
        self.load()
        self.call(
            "run", settings=dict(mode="Debug", context=512, limit=3, prompt="Hello")
        )
        self.wait("paused")
        pid = self.state["workerPid"]
        os.kill(pid, 9)
        self.wait("failed")
        self.assertEqual(len(self.state["events"]), 2)
        for _ in range(80):
            self.wait("failed")
            if self.state.get("workerPid"):
                break
            time.sleep(0.05)
        self.assertNotEqual(self.state["workerPid"], pid)
        self.load()

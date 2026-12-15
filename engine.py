import codecs, threading, uuid, time, traceback
from time import perf_counter as clock
import native as n
from native import np

DEFAULT = dict(
    prompt="The capital of France is",
    chat=False,
    mode="Debug",
    limit=32,
    context=1024,
    seed=42,
    temp=0,
    k=40,
    p=0.95,
    layer=None,
    token=None,
    first=True,
)
BUSY = ("running", "paused", "loading", "stopping", "unloading")


def sample(m, ptr, s, rng):
    x = n.copy_logits(ptr, m.n)
    if not np.isfinite(x).all():
        raise ValueError("Non-finite logits")
    raw = np.exp(x - x.max())
    raw /= raw.sum()
    count = min(m.n, max(8, s["k"] or (m.n if s["temp"] else 8)))
    top = np.argpartition(-x, count - 1)[:count]
    top = top[np.argsort(-x[top])]
    chosen = int(top[0])
    if s["temp"]:
        pool = top[: s["k"] or m.n]
        w = np.exp((x[pool] - x[pool[0]]) / s["temp"])
        end = np.searchsorted(np.cumsum(w), s["p"] * w.sum()) + 1
        chosen = int(rng.choice(pool[:end], p=w[:end] / w[:end].sum()))

    def item(i):
        return dict(
            id=int(i),
            piece=m.raw(i).decode(errors="replace"),
            logit=float(x[i]),
            prob=float(raw[i]),
        )

    return item(chosen), [item(i) for i in top[:8]]


class Cancelled(Exception):
    pass


class Engine:
    def __init__(self):
        self.cv = threading.Condition()
        self.model = None
        self.load_ms = None
        self.state = "idle"
        self.reset()

    def reset(self):
        self.sid = uuid.uuid4().hex
        self.events = []
        self.settings = None
        self.error = self.end = self.paused = None
        self.start = clock()
        self.utc = time.time()
        self.waited = 0
        self.stop = False
        self.mem = n.memory()
        self.input = []
        self.output = ""

    def elapsed(self):
        return ((self.end or clock()) - self.start) * 1000

    def active(self):
        return ((self.end or self.paused or clock()) - self.start - self.waited) * 1000

    def view(self, sid="", offset=0):
        with self.cv:
            start = offset if sid == self.sid and 0 <= offset <= len(self.events) else 0
            return dict(
                version=1,
                id=self.sid,
                state=self.state,
                error=self.error,
                model=self.model.info if self.model else None,
                gpu=n.gpu,
                load=self.load_ms,
                settings=self.settings,
                utc=self.utc,
                elapsed=self.elapsed(),
                active=self.active(),
                memory=self.mem,
                input=self.input if not start else None,
                output=self.output,
                offset=start,
                events=self.events[start:],
            )

    def command(self, cmd, **args):
        with self.cv:
            if args.get("id", self.sid) != self.sid:
                raise ValueError("Session changed")
            if cmd in ("load", "unload", "run", "restart"):
                if self.state in BUSY:
                    raise ValueError("Stop the current session first")
                if cmd == "load" and args.get("backend") not in ("CPU", "Vulkan"):
                    raise ValueError("Choose CPU or Vulkan")
                if cmd in ("run", "restart") and not self.model:
                    raise ValueError("Load a model first")
                s = (
                    self.settings
                    if cmd == "restart"
                    else {**DEFAULT, **args.get("settings", {})}
                )
                if cmd == "restart" and not s:
                    raise ValueError("No previous run")
                self.reset()
                if cmd in ("run", "restart"):
                    self.settings = s
                    self.goal = (
                        "pause" if s["first"] and s["mode"] == "Debug" else "continue"
                    )
                    self.state = "running"
                else:
                    self.state = "loading" if cmd == "load" else "unloading"
                threading.Thread(
                    target=self.worker, args=(cmd, args), daemon=True
                ).start()
            elif cmd == "stop" and self.state in ("running", "paused"):
                self.stop = True
                self.state = "stopping"
            elif cmd == "pause" and self.state == "running":
                self.goal = cmd
            elif cmd in ("continue", "token", "layer") and self.state == "paused":
                if cmd == "layer" and self.settings["mode"] != "Debug":
                    raise ValueError("Layer stepping requires Debug")
                self.goal = cmd
                self.state = "running"
            else:
                raise ValueError("Command unavailable in " + self.state)
            self.cv.notify_all()

    def worker(self, cmd, args):
        state, error = "completed", None
        try:
            if cmd in ("load", "unload"):
                model = load_ms = None
                if cmd == "load":
                    t = clock()
                    model = n.Model(args["path"], args["backend"])
                    load_ms = (clock() - t) * 1000
                # Keep the previous model usable if the replacement fails.
                with self.cv:
                    old, self.model, self.load_ms = self.model, model, load_ms
                if old:
                    old.close()
                state = "ready" if model else "idle"
            else:
                self.generate()
        except Cancelled:
            state = "cancelled"
        except Exception as exc:
            state, error = "failed", str(exc)
            if not isinstance(exc, ValueError):
                traceback.print_exc()
        finally:
            with self.cv:
                self.mem = n.memory()
                self.end = clock()
                self.state, self.error = ("cancelled" if self.stop else state), error
                self.cv.notify_all()

    def emit(self, kind, **payload):
        with self.cv:
            if self.stop:
                raise Cancelled()
            e = dict(
                id=len(self.events) + 1,
                kind=kind,
                at=self.active(),
                wall=self.elapsed(),
                **payload,
            )
            self.events.append(e)
            if kind not in ("layer", "token"):
                return e
            if kind == "token" and (e["eog"] or e["number"] == self.settings["limit"]):
                return e
            hit = (
                kind == "layer"
                and (self.settings["layer"] == e["layer"] or e["tensor"]["invalid"])
            ) or (kind == "token" and self.settings["token"] == e["number"])
            if self.goal in ("pause", kind) or (self.goal == "continue" and hit):
                self.mem = n.memory()
                self.paused = clock()
                self.state = "paused"
                self.cv.notify_all()
                self.cv.wait_for(lambda: self.state != "paused")
                self.waited += clock() - self.paused
                self.paused = None
                if self.stop:
                    raise Cancelled()
            return e

    def observe(self, t, ask, _):
        try:
            if self.stop or self.fault:
                return False if ask else True
            if ask:
                return n.name_of(t).startswith(b"l_out-")
            now = self.active()
            a = n.snapshot(t)
            i = int(a["name"].split("-")[-1])
            if i != self.seen:
                raise RuntimeError("Unexpected graph boundary order")
            self.seen += 1
            self.emit("layer", layer=i, tensor=a, ms=now - self.last, **self.phase)
            self.last = self.active()
        except Exception as exc:
            self.fault = exc
        return not ask

    def evaluate(self, ctx, ids, pos, step):
        if self.stop:
            raise Cancelled()
        self.phase = dict(step=step, pos=pos, last=pos + len(ids) - 1)
        self.emit("decode" if step else "prefill", **self.phase)
        buf = (n.I * len(ids))(*ids)
        self.fault, self.seen = None, 0
        start = self.last = self.active()
        code = n.decode(ctx, n.batch(buf, len(ids)))
        if self.stop:
            raise Cancelled()
        if self.fault:
            raise self.fault
        if code:
            raise RuntimeError(f"Decode failed ({code})")
        ptr = n.logits(ctx, -1)
        if not ptr:
            raise RuntimeError("Missing logits")
        if self.settings["mode"] == "Debug" and self.seen != self.model.info["layers"]:
            raise RuntimeError("Incomplete block capture. Try Profile.")
        self.emit("evaluated", begin=start, ms=self.active() - start, **self.phase)
        return ptr

    def generate(self):
        s, m = self.settings, self.model
        for key, low, high in [
            ("context", 128, 4096),
            ("limit", 1, 128),
            ("temp", 0, 5),
            ("p", 0.001, 1),
            ("seed", 0, 4294967295),
            ("k", 0, 1000),
            ("layer", 0, m.info["layers"] - 1),
            ("token", 1, 128),
        ]:
            v = s[key]
            if key in ("layer", "token") and v is None:
                continue
            if (
                type(v) not in (int, float)
                or not low <= v <= high
                or (key not in ("temp", "p") and type(v) != int)
            ):
                raise ValueError(f"{key} must be between {low} and {high}")
        if s["token"] is not None and s["token"] > s["limit"]:
            raise ValueError("Token breakpoint exceeds the output limit")
        if (
            s["mode"] not in ("Debug", "Profile")
            or not isinstance(s["prompt"], str)
            or not s["prompt"]
            or "\0" in s["prompt"]
        ):
            raise ValueError("Enter a valid prompt and mode")
        ids = m.tokens(s["prompt"], s["chat"])
        if len(ids) + s["limit"] > s["context"] or s["context"] > m.info["context"]:
            raise ValueError(
                f"Context must fit {len(ids)} input + {s['limit']} output tokens within the model limit"
            )
        self.input = [dict(id=i, piece=m.raw(i).decode(errors="replace")) for i in ids]
        rng = np.random.default_rng(s["seed"])
        cb = n.Callback(self.observe) if s["mode"] == "Debug" else None
        ctx = m.context(s["context"], cb)
        stream = codecs.getincrementaldecoder("utf8")("replace")
        try:
            for pos in range(0, len(ids), 512):
                ptr = self.evaluate(ctx, ids[pos : pos + 512], pos, 0)
            previous = None
            for j in range(s["limit"]):
                if previous is not None:
                    ptr = self.evaluate(ctx, [previous], len(ids) + j - 1, j)
                start = self.active()
                token, top = sample(m, ptr, s, rng)
                ms = self.active() - start
                previous = token["id"]
                done = n.eog(m.vocab, previous)
                chunk = stream.decode(
                    b"" if done else m.raw(previous), final=done or j + 1 == s["limit"]
                )
                mem = n.memory()
                with self.cv:
                    if self.stop:
                        raise Cancelled()
                    self.mem = mem
                    self.output += chunk
                    self.emit(
                        "token",
                        begin=start,
                        number=j + 1,
                        step=j,
                        pos=len(ids) + j,
                        token=token,
                        top=top,
                        ms=ms,
                        eog=done,
                        memory=mem,
                    )
                if done:
                    break
        finally:
            n.free_ctx(ctx)

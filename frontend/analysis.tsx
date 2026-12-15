import { useState, useEffect, useRef } from "react";
import {
  Box,
  History as HistoryIcon,
  Trash2,
  Database,
  Timer,
  Play,
  ArrowRight,
  Activity,
} from "lucide-react";
import { Context, Snapshot, Frame, $, fmt, mb, command } from "./types";
type Props = { ctx: Context; go: (page: string) => void };
export function Explore({ ctx }: Props) {
  const m = ctx.d.model;
  const [query, setQuery] = useState(""),
    [dtype, setType] = useState("");
  const [length, setLength] = useState(ctx.settings().context);
  if (!m)
    return (
      <div className="blank">
        <Box />
        <h3>Inspect GGUF weights</h3>
        <p>
          Load a dense Qwen2 model to browse the tensor directory and estimate
          cache size.
        </p>
        <button onClick={() => $("model").click()}>Load model</button>
      </div>
    );
  if (!m.weights)
    return <div className="blank">This trace predates the model explorer.</div>;
  const list = m.weights.filter(
    (t) =>
      t.name.toLowerCase().includes(query.toLowerCase()) &&
      (!dtype || t.dtype === dtype),
  );
  const bytes = length * m.layers * m.kvHeads * (m.width / m.heads) * 4;
  return (
    <div className="surface">
      <div className="title">
        <div>
          <h3>{m.name}</h3>
          <p>
            {m.description} · {m.device} · {m.file}
          </p>
        </div>
        <small>{m.params.toLocaleString()} parameters</small>
      </div>
      <div className="readings">
        <span>
          Blocks / width
          <b>
            {m.layers} × {m.width}
          </b>
        </span>
        <span>
          Query / KV heads
          <b>
            {m.heads} / {m.kvHeads}
          </b>
        </span>
        <span>
          Vocabulary<b>{m.vocab.toLocaleString()}</b>
        </span>
        <span>
          Stored tensors<b>{mb(m.weightBytes)}</b>
        </span>
      </div>
      <div className="filters">
        <strong>KV cache estimate</strong>
        <input
          type="range"
          min="128"
          max={m.context}
          step="128"
          value={length}
          onChange={(e) => setLength(+e.target.value)}
        />
        <span className="num">{length.toLocaleString()} positions</span>
        <b className="mint">{mb(bytes)}</b>
      </div>
      <p>
        FP16 keys and values, one sequence. Excludes padding, compute buffers
        and weights. Model context limit {m.context.toLocaleString()}.
      </p>
      <details>
        <summary>Embedded chat template</summary>
        <pre>{m.chatTemplate || "Unavailable"}</pre>
      </details>
      <details>
        <summary>Model identity</summary>
        <pre>
          {m.path}
          {"\n"}GGUF SHA-256 {m.sha256}
          {"\n"}Piece SHA-256 {m.vocabHash}
        </pre>
      </details>
      <div className="filters">
        <input
          type="search"
          placeholder="Find tensor by name…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select value={dtype} onChange={(e) => setType(e.target.value)}>
          <option value="">All formats</option>
          {[...new Set(m.weights.map((t) => t.dtype))].sort().map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <small>
          {list.length} tensors · {mb(list.reduce((n, t) => n + t.bytes, 0))}
        </small>
      </div>
      <table>
        <thead>
          <tr>
            <th>Tensor</th>
            <th>Shape</th>
            <th>Type</th>
            <th>Storage</th>
          </tr>
        </thead>
        <tbody>
          {list.map((t) => (
            <tr key={t.name}>
              <td>{t.name}</td>
              <td>{t.shape.join(" × ")}</td>
              <td className="violet">{t.dtype}</td>
              <td>{t.bytes.toLocaleString()} B</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
type Run = {
  id: string;
  utc: number;
  model: string;
  backend: string;
  mode: string;
  prompt: string;
  state: string;
  active: number;
};
export function History({ ctx, go }: Props) {
  const [runs, set] = useState<Run[]>([]);
  const [erase, setErase] = useState("");
  async function replay(key: string) {
    try {
      const trace = await command<Snapshot>("recall", { key });
      if (
        !trace.model?.vocabHash ||
        trace.model.vocabHash !== ctx.d.model?.vocabHash
      )
        throw Error("Token vocabularies differ");
      const prefix = trace.events
        .filter((e) => e.kind === "token")
        .map((e) => e.token.id);
      if (!prefix.length) throw Error("No tokens to replay");
      const settings = {
        ...trace.settings,
        expectedInput: trace.input.map((t) => t.id),
        prefix,
        parent: key,
        limit: prefix.length,
        first: false,
        layer: null,
        token: null,
        entropy: null,
        norm: null,
        prob: null,
        opBreak: false,
        lens:
          (trace.settings.lens ?? Infinity) <= prefix.length
            ? trace.settings.lens
            : null,
      };
      await ctx.send("run", { settings });
      go("Trace");
    } catch (e) {
      ctx.warn(String(e));
    }
  }
  function refresh(cmd = "history", key = "") {
    command<{ runs: Run[] }>(cmd, { id: ctx.d.id, key })
      .then((v) => set(v.runs))
      .catch((err) => ctx.warn(err.message));
  }
  useEffect(() => refresh(), []);
  async function recall(key: string, compare: boolean) {
    try {
      const v = await command<Snapshot>("recall", { key });
      if (compare) ctx.compareRuns(v);
      else {
        ctx.openRecording(v);
        go("Trace");
      }
    } catch (e) {
      ctx.warn(String(e));
    }
  }
  return (
    <div className="surface">
      <div className="title">
        <div>
          <h3>Recordings</h3>
          <p>
            Saved on this computer · includes prompts, output, model paths and
            activation samples
          </p>
        </div>
        <button
          id="record"
          className="primary"
          disabled={
            ctx.offline ||
            !ctx.events.length ||
            (ctx.busy && ctx.d.state !== "paused")
          }
          onClick={() => refresh("record")}
        >
          <Database />
          Save snapshot
        </button>
      </div>
      {!runs.length && (
        <div className="blank">
          <HistoryIcon />
          <h3>No recordings yet</h3>
          <p>
            Save a paused or finished run to inspect it later. Saving again
            updates the same recording.
          </p>
        </div>
      )}
      {runs.map((v) => (
        <div className="record" key={v.id}>
          <div>
            <strong>
              {v.model} · {v.backend} · {v.mode}
            </strong>
            <p>{v.prompt}</p>
            <small>
              {new Date(v.utc * 1000).toLocaleString()} · {v.id.slice(0, 8)} ·{" "}
              {v.state} · {fmt(v.active)} ms
            </small>
          </div>
          {erase === v.id ? (
            <>
              <button onClick={() => setErase("")}>Cancel</button>
              <button
                className="bad"
                onClick={() => {
                  refresh("forget", v.id);
                  setErase("");
                }}
              >
                Delete recording
              </button>
            </>
          ) : (
            <>
              <button disabled={ctx.busy} onClick={() => recall(v.id, false)}>
                Open
              </button>
              <button
                disabled={ctx.busy || ctx.offline || !ctx.d.model}
                title="Force this run’s output IDs through the loaded model, replacing the current trace"
                onClick={() => replay(v.id)}
              >
                Replay IDs
              </button>
              <button
                disabled={
                  ctx.busy || !ctx.events.some((t) => t.kind === "token")
                }
                onClick={() => recall(v.id, true)}
              >
                Compare
              </button>
              <button title="Delete recording" onClick={() => setErase(v.id)}>
                <Trash2 />
              </button>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
const mean = (values: number[]) =>
  values.reduce((a, b) => a + b, 0) / values.length;
function rates(events: Frame[]) {
  const steps = events.filter((e) => e.kind === "evaluated" && e.step > 0);
  return 1000 / mean(steps.map((e) => e.ms));
}
export function Performance({ ctx, go }: Props) {
  const tokens = ctx.events.filter((t) => t.kind === "token");
  const [zoom, setZoom] = useState(1),
    [offset, setOffset] = useState(0);
  if (!tokens.length)
    return (
      <div className="blank">
        <Activity />
        <h3>Run a prompt to profile inference</h3>
        <p>
          Profile mode skips graph callbacks. Debug adds per-layer
          synchronization and capture overhead.
        </p>
      </div>
    );
  const count = Math.ceil(tokens.length / zoom),
    start = Math.min(offset, tokens.length - count);
  const shown = tokens.slice(start, start + count);
  const groups = ctx.events.filter((e) => e.kind === "evaluated" && e.step);
  const peak = Math.max(
    ...shown.map((e) => e.ms + (groups[e.step - 1]?.ms || 0)),
  );
  const totals = new Map<number, number[]>();
  for (const e of ctx.events)
    if (e.kind === "layer") {
      if (!totals.has(e.layer)) totals.set(e.layer, []);
      totals.get(e.layer)!.push(e.ms);
    }
  const rows = [...totals]
    .map(([layer, times]) => ({
      layer,
      avg: mean(times),
      peak: Math.max(...times),
    }))
    .sort((a, b) => b.avg - a.avg);
  return (
    <div className="surface">
      <div className="title">
        <h3>Runtime breakdown</h3>
        <small>
          {ctx.d.model?.device} · {ctx.d.settings.mode}
        </small>
      </div>
      <div className="readings">
        <span>
          First token<b>{fmt(tokens[0].at)} ms</b>
        </span>
        <span>
          Decode<b>{fmt(rates(ctx.events))} tok/s</b>
        </span>
        <span>
          Mean sampling<b>{fmt(mean(tokens.map((e) => e.ms)))} ms</b>
        </span>
        <span>
          Peak sampled RAM
          <b>{mb(Math.max(...tokens.map((e) => e.memory.rss)))}</b>
        </span>
      </div>
      <div className="filters">
        <strong>Decode + sampling</strong>
        <small>
          Tokens {start + 1}–{start + count}
        </small>
        <label>
          Zoom
          <input
            type="range"
            min="1"
            max={Math.min(12, tokens.length)}
            value={zoom}
            onChange={(e) => setZoom(+e.target.value)}
          />
        </label>
        <label>
          Pan
          <input
            type="range"
            min="0"
            max={tokens.length - count}
            value={start}
            onChange={(e) => setOffset(+e.target.value)}
          />
        </label>
      </div>
      <div className="columns">
        {shown.map((t) => {
          const decode = groups[t.step - 1]?.ms || 0;
          return (
            <button
              key={t.id}
              onClick={() => {
                go("Trace");
                ctx.select(t.id, true);
              }}
              title={
                "Token " +
                t.number +
                " · decode " +
                fmt(decode) +
                " ms · sample " +
                fmt(t.ms) +
                " ms"
              }
            >
              <span style={{ height: (100 * t.ms) / peak + "%" }} />
              <span style={{ height: (100 * decode) / peak + "%" }} />
            </button>
          );
        })}
      </div>
      <p>
        Blue shows decode. Green shows sampling. Token 1 comes from prefill.
        Choose a bar to inspect its prediction. Scale maximum {fmt(peak)} ms.
      </p>
      {rows.length > 0 && (
        <>
          <strong>Block intervals · longest mean first</strong>
          <p>
            Includes scheduling and synchronization. Intervals are not GPU
            kernel timings.
          </p>
          <table>
            <thead>
              <tr>
                <th>Layer</th>
                <th>Mean</th>
                <th>Peak</th>
                <th>Relative mean</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.layer}>
                  <td>Block {r.layer}</td>
                  <td>{fmt(r.avg)} ms</td>
                  <td>{fmt(r.peak)} ms</td>
                  <td>
                    <div
                      className="meter"
                      style={{ width: (100 * r.avg) / rows[0].avg + "%" }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <strong>Memory at sample boundaries</strong>
      <table>
        <thead>
          <tr>
            <th>Token</th>
            <th>Worker RAM</th>
            <th>Vulkan0 device used</th>
            <th>Active time</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((e) => (
            <tr key={e.id}>
              <td>{e.number}</td>
              <td>{mb(e.memory.rss)}</td>
              <td>{mb(e.memory.vram ?? NaN)}</td>
              <td>{fmt(e.at)} ms</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
type Trial = {
  id: string;
  first: number;
  rate: number;
  ms: number;
  length: number;
};
export function Bench({ ctx, go }: Props) {
  const [number, setNumber] = useState(3);
  const [results, setResults] = useState<Trial[]>([]);
  const [running, setRunning] = useState(false);
  const [status, message] = useState("");
  const abort = useRef(false);
  const latest = useRef(ctx);
  latest.current = ctx;
  async function run() {
    const settings = {
      ...ctx.settings(),
      mode: "Profile",
      first: false,
      lens: null,
      token: null,
      layer: null,
      entropy: null,
      norm: null,
      prob: null,
    };
    abort.current = false;
    setRunning(true);
    setResults([]);
    try {
      for (let i = 0; i <= number; i++) {
        if (abort.current) throw Error("Stopped");
        message(!i ? "Warming up…" : "Trial " + i + " of " + number);
        const id = latest.current.d.id;
        const ok = await latest.current.send("run", { settings });
        if (!ok) throw Error("Could not start trial");
        const deadline = Date.now() + 180000;
        while (latest.current.d.id === id || latest.current.busy) {
          if (Date.now() > deadline) throw Error("Trial timed out");
          await new Promise((r) => setTimeout(r, 80));
        }
        const { d, events } = latest.current;
        if (d.state !== "completed" || abort.current)
          throw Error(d.error || "Stopped");
        const tokens = events.filter((e) => e.kind === "token");
        if (i)
          setResults((prev) => [
            ...prev,
            {
              id: d.id,
              ms: d.active,
              first: tokens[0].at,
              rate: rates(events),
              length: tokens.length,
            },
          ]);
      }
      message("Complete");
    } catch (e) {
      message(String(e));
    } finally {
      setRunning(false);
    }
  }
  const median = (key: "first" | "rate" | "ms") => {
    const a = results.map((t) => t[key]).sort((a, b) => a - b);
    return fmt(
      (a[Math.floor(a.length / 2)] + a[Math.floor((a.length - 1) / 2)]) / 2,
    );
  };
  return (
    <div className="surface">
      <div className="title">
        <h3>Repeatable benchmark</h3>
        <small>{status}</small>
      </div>
      <p>
        Uses the loaded model and current prompt. One warm-up is discarded.
        Profile mode disables breakpoints and capture. Each trial creates a
        fresh context and resets the seed. This replaces the current trace.
      </p>
      <div className="filters">
        <Timer />
        <strong>Measured trials</strong>
        <select
          disabled={running}
          value={number}
          onChange={(e) => setNumber(+e.target.value)}
        >
          {[3, 5, 10].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        {running ? (
          <button
            onClick={() => {
              abort.current = true;
              if (ctx.busy) $("stop").click();
            }}
          >
            End benchmark
          </button>
        ) : (
          <button
            disabled={!ctx.d.model || ctx.busy || ctx.offline}
            id="benchmark"
            className="primary"
            onClick={run}
          >
            <Play />
            Start benchmark
          </button>
        )}
      </div>
      {results.length > 0 && (
        <>
          <div className="readings">
            <span>
              Median TTFT<b>{median("first")} ms</b>
            </span>
            <span>
              Median decode<b>{median("rate")} tok/s</b>
            </span>
            <span>
              Median active<b>{median("ms")} ms</b>
            </span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Run</th>
                <th>Tokens</th>
                <th>First token</th>
                <th>Decode</th>
                <th>Duration</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.id}>
                  <td>{r.id.slice(0, 8)}</td>
                  <td>{r.length}</td>
                  <td>{fmt(r.first)} ms</td>
                  <td>{fmt(r.rate)} tok/s</td>
                  <td>{fmt(r.ms)} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button disabled={running} onClick={() => go("Performance")}>
            Inspect final trial <ArrowRight />
          </button>
        </>
      )}
    </div>
  );
}

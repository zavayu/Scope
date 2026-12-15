import { useState, useRef } from "react";
import { Timer, Play, ArrowRight } from "lucide-react";
import { $, fmt, WorkspaceProps } from "../types";
import { decodeRate } from "../timing";

type Trial = {
  id: string;
  first: number;
  rate: number;
  ms: number;
  length: number;
};
export function Bench({ ctx, go }: WorkspaceProps) {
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
      head: null,
      scale: null,
      opLayer: null,
      opBreak: false,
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
              rate: decodeRate(events),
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

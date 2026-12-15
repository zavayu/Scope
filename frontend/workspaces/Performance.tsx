import { useState } from "react";
import { fmt, mb, WorkspaceProps } from "../types";
import { mean, decodeRate } from "../timing";

export function Performance({ ctx, go }: WorkspaceProps) {
  const tokens = ctx.events.filter((t) => t.kind === "token");
  const [zoom, setZoom] = useState(1),
    [offset, setOffset] = useState(0);
  if (!tokens.length)
    return (
      <div className="blank">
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
          Decode<b>{fmt(decodeRate(ctx.events))} tok/s</b>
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

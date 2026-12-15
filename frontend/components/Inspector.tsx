import { useLayoutEffect, useRef } from "react";
import { Context, Frame, fmt, piece } from "../types";
import { Values } from "./Values";
import type { Watches } from "./Watches";
function Tensor({ frame: e, ctx }: { frame: Frame; ctx: Context }) {
  const a = e.tensor;
  const max = Math.max(0.000001, ...a.values.map((v) => Math.abs(v ?? 0)));
  return (
    <>
      <div className="pad separated">
        {a.scale != null && (
          <p className="editNote">
            Residual × {a.scale} applied before prediction 1. Activations show
            the edited row.
          </p>
        )}
        {a.attention && (
          <div className="attention">
            <strong>Attention · head {a.attention.head}</strong>
            <p>Last prompt token → input positions</p>
            <div>
              {a.attention.weights.map((weight, i) => (
                <div
                  key={i}
                  title={
                    "Position " + i + " · " + (weight * 100).toFixed(4) + "%"
                  }
                >
                  <small>{i}</small>
                  <code>{ctx.d.input[i] ? piece(ctx.d.input[i]) : "—"}</code>
                  <meter min="0" max="1" value={weight} />
                  <span>{(weight * 100).toFixed(2)}%</span>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="line">
          <strong>Activations</strong>
          <small>Last row · first {a.values.length}</small>
        </div>
        <div className="heat">
          {a.values.map((v, i) => (
            <span
              key={i}
              title={"[" + i + "] " + (v ?? "Non-finite")}
              style={{
                background:
                  v == null
                    ? "#ff1266"
                    : "rgba(" +
                      (v < 0 ? "81,156,244" : "251,150,112") +
                      "," +
                      (0.09 + 0.91 * Math.sqrt(Math.abs(v) / max)) +
                      ")",
              }}
            />
          ))}
        </div>
        <div className="line">
          <small>−{fmt(max, 3)}</small>
          <div className="scale" />
          <small>+{fmt(max, 3)}</small>
        </div>
        <small>Hover a cell for its index and value</small>
      </div>
      <div className="pad separated">
        <div className="line">
          <strong>Sample statistics</strong>
        </div>
        <Values
          data={{
            Minimum: fmt(a.min, 5),
            Maximum: fmt(a.max, 5),
            Mean: fmt(a.mean, 5),
            "Std. dev.": fmt(a.std, 5),
            "L2 norm": fmt(a.norm, 5),
            "Non-finite": a.invalid,
          }}
        />
      </div>
      <div className="pad separated">
        <details>
          <summary>Numerical values</summary>
          <pre>
            {a.values.map((v, i) => "[" + i + "] " + fmt(v, 7)).join("\n")}
          </pre>
        </details>
      </div>
    </>
  );
}
type Props = { ctx: Context; go: (page: string) => void; watches: Watches };
export function Inspector({ ctx, go, watches }: Props) {
  const { d, events, selected } = ctx,
    e = events[selected - 1],
    a = e?.tensor;
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    panel.current!.parentElement!.scrollTop = 0;
  }, [d.id, selected]);
  const title = a
    ? "Layer " + e.layer + " · " + (a.op || "Block output")
    : e?.kind === "token"
      ? "Sampled token"
      : e?.step
        ? "Decode"
        : "Prefill";
  return (
    <>
      <h2>
        Inspector <b className="spacer" />
        <small id="selection">
          {e && "#" + e.id + (e.id !== events.length ? " · Snapshot" : "")}
        </small>
      </h2>
      <div ref={panel} id="inspector" key={d.id + "-" + selected}>
        {!e ? (
          <div className="empty">
            <strong>No event selected</strong>
            <p>
              Select a trace event to inspect its tensor or token probabilities.
            </p>
          </div>
        ) : (
          <>
            <div className="pad">
              <div className="line">
                <strong>{title}</strong>
                <small>{fmt(e.wall)} ms wall</small>
              </div>
              {a ? (
                <Values
                  data={{
                    Tensor: a.name,
                    Shape: "[" + a.shape.join(", ") + "]",
                    "Data type": a.dtype,
                    Device: a.device,
                    Bytes: a.bytes.toLocaleString(),
                    Position: e.last,
                  }}
                />
              ) : e.kind === "token" ? (
                <Values
                  data={{
                    Piece: JSON.stringify(e.token.piece),
                    "Token ID": e.token.id,
                    Logit: fmt(e.token.logit, 5),
                    "Raw probability": fmt(e.token.prob * 100, 4) + "%",
                    Position: e.pos,
                    Sampling: fmt(e.ms) + " ms",
                    Entropy: fmt(e.entropy, 3) + " bits",
                    "Post-filter P": fmt(e.token.post * 100, 3) + "%",
                    Selection: e.forced
                      ? "Forced prefix"
                      : d.settings.temp
                        ? "Seeded"
                        : "Greedy",
                    "Candidates kept": e.kept ?? "—",
                  }}
                />
              ) : (
                <>
                  <Values
                    data={{
                      Position: e.pos + "–" + e.last,
                      Backend: d.model?.backend,
                      "Active time": fmt(e.at) + " ms",
                      Mode: d.settings.mode,
                    }}
                  />
                  <p>
                    {d.settings.mode === "Debug"
                      ? "Select a layer to inspect its block output."
                      : "Layer snapshots are disabled in Profile mode."}
                  </p>
                </>
              )}
            </div>
            {a && <Tensor frame={e} ctx={ctx} />}
            {e.kind === "token" && (
              <div className="pad separated">
                <div className="line">
                  <strong>Top candidates</strong>
                  <small>Raw softmax</small>
                </div>
                <div className="cand title">
                  <span>Piece</span>
                  <span>ID</span>
                  <span>Logit</span>
                  <span>Prob.</span>
                </div>
                {e.top.map((t) => (
                  <div
                    className={"cand " + (t.id === e.token.id ? "green" : "")}
                    key={t.id}
                    style={{
                      background:
                        "linear-gradient(90deg,#40365f66 " +
                        t.prob * 100 +
                        "%,transparent 0)",
                    }}
                  >
                    <span>{piece(t)}</span>
                    <span>{t.id}</span>
                    <span>{fmt(t.logit)}</span>
                    <span>{fmt(t.prob * 100)}%</span>
                  </div>
                ))}
                <div className="actions">
                  <button id="showTokens" onClick={() => go("Tokens")}>
                    Inspect sampling
                  </button>
                  {e.lens && (
                    <button id="showLens" onClick={() => go("Lens")}>
                      Logit lens
                    </button>
                  )}
                </div>
                <p>
                  Before temperature, top-k and top-p filtering. Green marks the
                  sampled token.
                </p>
              </div>
            )}
            {e.kind === "layer" && (
              <div className="pad">
                <button id="pinLayer" onClick={() => watches.toggle(e.layer)}>
                  {watches.layers.has(e.layer) ? "Unpin" : "Watch"} layer{" "}
                  {e.layer} norm
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

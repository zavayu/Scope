import { command } from "../api/debugger";
import { useState, useEffect } from "react";
import { GitBranch, ArrowRight } from "lucide-react";
import {
  Frame,
  Distribution,
  Token,
  text,
  pct,
  fmt,
  WorkspaceProps,
} from "../types";

export function Tokens({ ctx, go }: WorkspaceProps) {
  const tokens = ctx.events.filter((e) => e.kind === "token");
  const source = ctx.events[ctx.selected - 1];
  const e = tokens.find((t) => t.step === source?.step) ?? tokens.at(-1);
  if (!e)
    return (
      <div className="blank">
        <h3>Waiting for a sample</h3>
        <p>
          Run a prompt or step one token to inspect its probability
          distribution.
        </p>
      </div>
    );
  return (
    <div className="surface">
      <div className="title">
        <h3>Token explorer</h3>
        <small>
          Output {e.number} of {tokens.length} · position {e.pos}
        </small>
      </div>
      <div className="sequence">
        {tokens.map((t) => (
          <button
            key={t.id}
            className={t === e ? "chosen" : ""}
            onClick={() => ctx.select(t.id, false)}
            title={"Token " + t.number + " · #" + t.token.id}
          >
            {text(t.token)}
          </button>
        ))}
      </div>
      <DistributionPanel key={ctx.d.id + e.id} {...{ ctx, go, e, tokens }} />
    </div>
  );
}
function DistributionPanel({
  ctx,
  go,
  e,
  tokens,
}: WorkspaceProps & { e: Frame; tokens: Frame[] }) {
  const { d } = ctx;
  const [test, setTest] = useState({
    temp: d.settings.temp,
    k: d.settings.k,
    p: d.settings.p,
  });
  const [preview, setPreview] = useState<Distribution | null>(null);
  const [confirm, setConfirm] = useState<Token | null>(null);
  const canPreview =
    !ctx.offline && e.cached && (!ctx.busy || d.state === "paused");
  useEffect(() => {
    if (!canPreview) return;
    let live = true;
    const timer = setTimeout(
      () =>
        command<Distribution>("preview", { id: d.id, step: e.step, ...test })
          .then((r) => {
            if (live) setPreview(r);
          })
          .catch((e) => {
            if (live) ctx.warn(e.message);
          }),
      150,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [test, canPreview]);
  async function branch(t: Token) {
    const prefix = tokens
      .slice(0, e.number - 1)
      .map((t) => t.token.id)
      .concat(t.id);
    try {
      await command("record", { id: d.id });
      await ctx.send("run", {
        settings: {
          ...d.settings,
          prefix,
          parent: d.id,
          first: false,
          token: null,
          layer: null,
          entropy: null,
          norm: null,
          prob: null,
          lens: d.settings.lens ? e.number : null,
        },
      });
      setConfirm(null);
      go("Trace");
    } catch (err) {
      ctx.warn(String(err));
    }
  }
  return (
    <>
      <div className="readings">
        <span>
          {e.forced ? "Forced" : "Sampled"} · #{e.token.id}
          <b className="mint">{text(e.token)}</b>
        </span>
        <span>
          Entropy<b>{fmt(e.entropy)} bits</b>
        </span>
        <span>
          Top-two gap<b>{pct(e.margin)}</b>
        </span>
        <span>
          Kept by sampler<b>{e.kept ?? "—"}</b>
        </span>
      </div>
      {canPreview ? (
        <div className="filters">
          <strong>Preview</strong>
          {(["temp", "k", "p"] as const).map((k, i) => (
            <label key={k}>
              {["Temperature", "Top K", "Top P"][i]}
              <input
                type="number"
                value={test[k]}
                min={i === 2 ? 0.001 : 0}
                max={[5, 1000, 1][i]}
                step={[0.1, 1, 0.05][i]}
                onChange={(ev) => setTest({ ...test, [k]: +ev.target.value })}
              />
            </label>
          ))}
          <button
            onClick={() =>
              setTest({
                temp: d.settings.temp,
                k: d.settings.k,
                p: d.settings.p,
              })
            }
          >
            Reset
          </button>
        </div>
      ) : (
        <p>
          Preview requires cached logits from a live Debug session at a pause or
          after completion.
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th>Piece</th>
            <th>ID</th>
            <th>Logit</th>
            <th>Raw P</th>
            <th>Filtered</th>
            {canPreview && <th>Preview</th>}
            <th></th>
          </tr>
        </thead>
        <tbody>
          {e.top.map((t, i) => (
            <tr key={t.id} className={t.id === e.token.id ? "mint" : ""}>
              <td>{text(t)}</td>
              <td>{t.id}</td>
              <td>{fmt(t.logit)}</td>
              <td
                style={{
                  background:
                    "linear-gradient(90deg,var(--selection) " +
                    100 * t.prob +
                    "%,transparent 0)",
                }}
              >
                {pct(t.prob)}
              </td>
              <td>{pct(t.post)}</td>
              {canPreview && (
                <td className="violet">{pct(preview?.top[i]?.post ?? NaN)}</td>
              )}
              <td>
                <button
                  title="Replay with this token"
                  disabled={ctx.busy || ctx.offline || t.id === e.token.id}
                  onClick={() => setConfirm(t)}
                >
                  <GitBranch /> Branch
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {confirm ? (
        <div className="filters">
          <span>
            Save the parent locally and replay through <b>{text(confirm)}</b>?
          </span>
          <button onClick={() => setConfirm(null)}>Cancel</button>
          <button className="primary" onClick={() => branch(confirm)}>
            Run branch
          </button>
        </div>
      ) : (
        <p>
          Preview recalculates filters on the full vocabulary without changing
          generation. Branch saves a local recording, forces the prefix through
          the chosen token and continues with the original settings.
        </p>
      )}
      {e.lens && (
        <button onClick={() => go("Lens")}>
          View layer predictions <ArrowRight />
        </button>
      )}
    </>
  );
}

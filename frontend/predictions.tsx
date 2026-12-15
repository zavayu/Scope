import { useState, useEffect } from "react";
import {
  GitBranch,
  ArrowRight,
  ScanLine,
  SlidersHorizontal,
  ChevronRight,
} from "lucide-react";
import {
  Context,
  Frame,
  Distribution,
  Token,
  text,
  pct,
  fmt,
  $,
  command,
} from "./types";
type Props = { ctx: Context; go: (p: string) => void };
export function Lens({ ctx, go }: Props) {
  const token = ctx.events.find((e) => e.lens?.length);
  const [hover, setHover] = useState<number | null>(null);
  const [metric, setMetric] = useState("Probability");
  if (!token?.lens)
    return (
      <div className="blank">
        <ScanLine />
        <h3>Trace a prediction through the model</h3>
        <p>
          In Debug, enable Logit lens and select an output token. Continue until
          Scope samples that token. A separate projection reads each block’s
          final hidden vector.
        </p>
        {!ctx.offline && !ctx.busy && (
          <button
            onClick={() => {
              $("debug").click();
              ($("capture") as HTMLInputElement).checked = true;
              $("lens").focus();
            }}
          >
            Configure capture
          </button>
        )}
      </div>
    );
  const rows = token.lens,
    last = rows.at(-1)!,
    focus = rows[hover ?? rows.length - 1] ?? last;
  const first = rows.find((r) => r.rank === 1);
  const jump = (layer: number) => {
    const e = ctx.events.findLast(
      (e) => e.id < token.id && e.kind === "layer" && e.layer === layer,
    );
    if (e) {
      go("Trace");
      ctx.select(e.id, true);
    }
  };
  const x = (i: number) => 36 + (i * 720) / Math.max(1, rows.length - 1);
  const y = (p: number) => 166 - 145 * p;
  const maxBits = Math.max(
    4,
    4 * Math.ceil(Math.max(...rows.map((r) => r.entropy)) / 4),
  );
  const decades = Math.max(
    1,
    Math.ceil(Math.log10(Math.max(...rows.map((r) => r.rank)))),
  );
  const position = (r: typeof last) =>
    y(
      metric === "Probability"
        ? r.prob
        : metric === "Entropy"
          ? r.entropy / maxBits
          : 1 - Math.log10(r.rank) / decades,
    );
  const points = rows.map((r, i) => [x(i), position(r)].join(",")).join(" ");
  const ticks =
    metric === "Rank"
      ? Array.from({ length: decades + 1 }, (_, i) => i / decades)
      : [0, 0.25, 0.5, 0.75, 1];
  return (
    <div className="surface">
      <div className="title">
        <div>
          <h3>Prediction evolution</h3>
          <p>
            Token {token.number} · logit lens approximation ·{" "}
            {fmt(token.projectionMs)} ms separate projection
          </p>
        </div>
        <button
          onClick={() => {
            ctx.select(token.id, false);
            go("Tokens");
          }}
        >
          View sampling <ArrowRight />
        </button>
      </div>
      <div className="readings">
        <span>
          {token.forced ? "Forced" : "Sampled"} piece
          <b className="mint">{text(token.token)}</b>
        </span>
        <span>
          First ranked #1<b>{first ? "Layer " + first.layer : "Never"}</b>
        </span>
        <span>
          Final projection<b>{pct(last.prob)}</b>
        </span>
        <span>
          Actual raw probability<b>{pct(token.token.prob)}</b>
        </span>
      </div>
      <div className="plot">
        <div className="line">
          <div className="switch">
            {["Probability", "Rank", "Entropy"].map((name) => (
              <button
                key={name}
                onClick={() => setMetric(name)}
                className={metric === name ? "on" : ""}
              >
                {name}
              </button>
            ))}
          </div>
          <small>
            Layer {focus.layer} · {pct(focus.prob)} · rank #
            {focus.rank.toLocaleString()} · {fmt(focus.entropy)} bits
          </small>
        </div>
        <svg
          viewBox="0 0 790 192"
          className="curve"
          onMouseLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="#8f7eff" stopOpacity=".35" />
              <stop offset="1" stopColor="#8f7eff" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((p) => (
            <g key={p}>
              <line x1="36" x2="756" y1={y(p)} y2={y(p)} />
              <text x="0" y={y(p) + 4}>
                {metric === "Probability"
                  ? 100 * p + "%"
                  : metric === "Entropy"
                    ? maxBits * p + " b"
                    : Math.round(10 ** ((1 - p) * decades))
                        .toString()
                        .replace(/000000$/, "M")
                        .replace(/000$/, "k")}
              </text>
            </g>
          ))}
          <polygon fill="url(#area)" points={"36,166 " + points + " 756,166"} />
          <polyline
            fill="none"
            stroke="#b4a2ff"
            strokeWidth="2.4"
            points={points}
          />
          {rows.map((r, i) => (
            <g
              key={i}
              onMouseEnter={() => setHover(i)}
              onClick={() => jump(i)}
              style={{ cursor: "pointer" }}
            >
              {i === focus.layer && (
                <line
                  x1={x(i)}
                  x2={x(i)}
                  y1={21}
                  y2={166}
                  style={{ stroke: "#9283ec" }}
                />
              )}
              <circle
                cx={x(i)}
                cy={position(r)}
                r={focus.layer === i ? 5 : 3}
                fill={r.rank === 1 ? "#5cdbb3" : "#b4a2ff"}
              />
              {i % Math.ceil(rows.length / 24) === 0 && (
                <text x={x(i)} textAnchor="middle" y="186">
                  {i}
                </text>
              )}
              <rect
                x={x(i) - 360 / Math.max(1, rows.length - 1)}
                width={720 / Math.max(1, rows.length - 1)}
                height="190"
                fill="transparent"
              >
                <title>
                  Block {i} · {pct(r.prob)} · inspect tensor
                </title>
              </rect>
            </g>
          ))}
        </svg>
      </div>
      <div className="line">
        <strong>Layer predictions</strong>
        <small>Choose a row to inspect the captured block</small>
      </div>
      <table>
        <thead>
          <tr>
            <th>Layer</th>
            <th>Leading piece</th>
            <th>Leader P</th>
            <th>Sampled P</th>
            <th>Rank</th>
            <th>Entropy</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              className="pick"
              key={r.layer}
              onMouseEnter={() => setHover(r.layer)}
              onMouseLeave={() => setHover(null)}
              onClick={() => jump(r.layer)}
            >
              <td>{r.layer}</td>
              <td className={r.rank === 1 ? "mint" : ""}>{text(r.top)}</td>
              <td>{pct(r.top.prob)}</td>
              <td>{pct(r.prob)}</td>
              <td>#{r.rank.toLocaleString()}</td>
              <td>{fmt(r.entropy)} bits</td>
              <td>
                <ChevronRight />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Tokens({ ctx, go }: Props) {
  const tokens = ctx.events.filter((e) => e.kind === "token");
  const source = ctx.events[ctx.selected - 1];
  const e = tokens.find((t) => t.step === source?.step) ?? tokens.at(-1);
  if (!e)
    return (
      <div className="blank">
        <SlidersHorizontal />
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
}: Props & { e: Frame; tokens: Frame[] }) {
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
                    "linear-gradient(90deg,#7962bc44 " +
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

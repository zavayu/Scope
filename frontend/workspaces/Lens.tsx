import { useState } from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import { text, pct, fmt, $, WorkspaceProps } from "../types";

export function Lens({ ctx, go }: WorkspaceProps) {
  const token = ctx.events.find((e) => e.lens?.length);
  const [hover, setHover] = useState<number | null>(null);
  const [metric, setMetric] = useState("Probability");
  const error = ctx.events.find((e) => e.lensError)?.lensError;
  const caps = ctx.d.model?.capabilities;
  if (!token && (error || caps?.lens === false))
    return (
      <div className="blank">
        <h3>Logit lens unavailable</h3>
        <p>{error || caps?.reason}</p>
        <button onClick={() => go("Tokens")}>Inspect tokens</button>
      </div>
    );
  if (!token?.lens)
    return (
      <div className="blank">
        <h3>No lens data</h3>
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
            {ctx.d.settings?.scale != null &&
              " · layer " +
                ctx.d.settings.opLayer +
                " × " +
                ctx.d.settings.scale}
            {ctx.d.settings?.head != null && " · flash attention off"}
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
                aria-pressed={metric === name}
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
          <polyline
            fill="none"
            stroke="var(--accent)"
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
                  style={{ stroke: "var(--muted)" }}
                />
              )}
              <circle
                cx={x(i)}
                cy={position(r)}
                r={focus.layer === i ? 5 : 3}
                fill={r.rank === 1 ? "var(--green)" : "var(--accent)"}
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

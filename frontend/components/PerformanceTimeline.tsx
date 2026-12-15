import { Snapshot, Frame, fmt } from "../types";
import { ReactNode } from "react";
export function PerformanceTimeline({
  d,
  tokens,
  jump,
}: {
  d: Snapshot;
  tokens: Frame[];
  jump: (id: number, page?: string) => void;
}) {
  const events = d.events;
  const phases = events.filter((x) => x.kind === "evaluated");
  function rate(decode: boolean) {
    const list = phases.filter((x) => !!x.step === decode);
    return (
      (list.reduce((a, x) => a + x.last - x.pos + 1, 0) * 1000) /
      list.reduce((a, x) => a + x.ms, 0)
    );
  }
  const last = tokens.at(-1),
    prev = tokens.at(-2);
  const metrics: [string, number | null | undefined, string][] = [
    ["Load", d.load, "ms"],
    ["First token", tokens[0]?.at, "ms"],
    ["Prefill", rate(false), "tok/s"],
    ["Decode", rate(true), "tok/s"],
    ["Last interval", last && prev ? last.at - prev.at : null, "ms"],
    ["Generated", tokens.length, "tok"],
    ["Worker RAM", d.memory.rss ? d.memory.rss / 1048576 : null, "MiB"],
    [
      "GPU 0 · total used",
      d.memory.vram ? d.memory.vram / 1048576 : null,
      "MiB",
    ],
  ];

  const end = d.settings ? d.active : 0;
  const bars: ReactNode[] = [];
  function bar(
    id: number,
    key: string,
    title: string,
    start: number,
    duration: number,
  ) {
    if (end > 0)
      bars.push(
        <div
          className={"bar " + key}
          key={key + id}
          data-id={id}
          title={title}
          onClick={() => jump(id, key === "projection" ? "Lens" : "Trace")}
          style={{
            left: (100 * start) / end + "%",
            width: (100 * duration) / end + "%",
          }}
        />,
      );
  }
  let group = 0;
  for (const x of events) {
    if (x.kind === "prefill" || x.kind === "decode") group = x.id;
    if (x.kind !== "evaluated" && x.kind !== "token") continue;
    const key = x.kind === "token" ? "token" : x.step ? "decode" : "prefill";
    const begin = x.begin ?? x.at - x.ms;
    if (Number.isFinite(x.projectionBegin) && Number.isFinite(x.projectionMs))
      bar(
        x.id,
        "projection",
        "Logit lens · " + fmt(x.projectionMs) + " ms",
        x.projectionBegin,
        x.projectionMs,
      );
    bar(
      key === "token" ? x.id : group,
      key,
      (key === "token" ? "Sampling" : key) +
        " · " +
        fmt(begin) +
        "–" +
        fmt(begin + x.ms) +
        " ms",
      begin,
      x.ms,
    );
  }
  return (
    <details open>
      <summary>
        Performance
        <span id="legend">
          <em>Prefill</em>
          <em>Decode</em>
          <em>Sampling</em>
          <em>Lens</em>
        </span>
        <b className="spacer" />
        <small id="times">
          {d.settings
            ? fmt(end, 1) +
              " ms active  /  " +
              fmt(d.elapsed, 1) +
              " ms elapsed"
            : ""}
        </small>
      </summary>
      <div id="metrics">
        {metrics.map(([label, v, unit]) => (
          <div className="metric" key={label}>
            {label}
            <div>
              <b>{fmt(v, unit === "tok" || unit === "MiB" ? 0 : 1)}</b>
              {Number.isFinite(v) ? unit : "N/A"}
            </div>
          </div>
        ))}
      </div>
      <div id="timeline">
        {bars}
        {Array.from({ length: 11 }, (_, i) => (
          <div key={i} className="tick" style={{ left: 10 * i + "%" }}>
            <small>
              {end || !i ? fmt((i * end) / 10, end < 10 ? 1 : 0) + " ms" : ""}
            </small>
          </div>
        ))}
      </div>
    </details>
  );
}

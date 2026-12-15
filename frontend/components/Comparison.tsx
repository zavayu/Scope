import { useLayoutEffect, useRef } from "react";
import { Snapshot, fmt } from "../types";
import { compare } from "../recordings/compare";
const fields: [string, (v: Snapshot) => string][] = [
  ["Session", (v) => v.id.slice(0, 8)],
  ["Model", (v) => v.model?.file + " · " + v.model?.description],
  [
    "Execution",
    (v) => v.model?.backend + " · " + v.settings.mode + " · " + v.state,
  ],
  ["Active", (v) => fmt(v.active) + " ms"],
  [
    "First token",
    (v) => fmt(v.events.find((e) => e.kind === "token")?.at) + " ms",
  ],
  ["Final process RAM", (v) => fmt(v.memory.rss / 1048576, 1) + " MiB"],
  ["Generated", (v) => v.output.slice(0, 200)],
];
export function Comparison({
  d,
  other,
  close,
}: {
  d: Snapshot;
  other: Snapshot;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  const { rows, first, same, cosine, forced } = compare(d, other);
  return (
    <dialog id="comparison" ref={dialog} onClose={close}>
      <h2>
        Run comparison
        <b className="spacer" />
        <button
          id="dismiss"
          aria-label="Close"
          onClick={() => dialog.current!.close()}
        >
          ✕
        </button>
      </h2>
      <div id="diff" className="pad">
        {fields.map(([label, get]) => (
          <div key={label} className="compareRow">
            <div>{label}</div>
            <span>{get(d)}</span>
            <span>{get(other)}</span>
          </div>
        ))}
        {[d, other].some((v) => v.settings.mode === "Debug") && (
          <p>Debug timing includes synchronization and capture overhead.</p>
        )}
        {forced && (
          <p>
            Forced prefixes follow recorded IDs. Compare raw probabilities to
            see how the models scored those tokens.
          </p>
        )}
        {!same && (
          <p className="bad">
            Input tokens differ. Output positions may have different contexts.
          </p>
        )}
        {cosine && (
          <p>
            Activation sample cosine over {cosine.count} aligned blocks before
            context divergence · mean {fmt(cosine.mean, 5)} · minimum{" "}
            {fmt(cosine.min, 5)} at {cosine.at}
          </p>
        )}
        <p>
          {first
            ? "First difference at output token " + first
            : "All recorded outputs match by ID and piece"}
          . Percentages are raw softmax probabilities.
        </p>
        {rows.map(({ left, right, diff }, i) => (
          <div className={"compareRow " + (diff ? "mismatch" : "")} key={i}>
            <div>Token {i + 1}</div>
            <span>{left}</span>
            <span>{right}</span>
          </div>
        ))}
      </div>
    </dialog>
  );
}

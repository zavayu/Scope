import { Fragment, useLayoutEffect, useMemo, useRef, ReactNode } from "react";
import { Context, Frame, fmt, piece, $ } from "../types";
import { Navigation, currentFrame } from "../hooks/useTraceNavigation";

function groupFrames(events: Frame[]) {
  const groups: { start: Frame; items: Frame[]; ms?: number }[] = [];
  for (const event of events) {
    if (event.kind === "prefill" || event.kind === "decode")
      groups.push({ start: event, items: [] });
    else if (event.kind === "evaluated") groups.at(-1)!.ms = event.ms;
    else groups.at(-1)!.items.push(event);
  }
  return groups;
}
function Label({ frame: e }: { frame: Frame }) {
  if (e.kind === "operation") return <>{e.tensor.name}</>;
  if (e.kind === "layer")
    return (
      <>
        Layer {e.layer}{" "}
        <small>
          {e.tensor.name}
          {e.tensor.attention && " · head " + e.tensor.attention.head}
          {e.tensor.scale != null && " · ×" + e.tensor.scale}
        </small>
      </>
    );
  return (
    <>
      {e.forced ? "Forced " : "Sample "}
      {piece(e.token)} <small>#{e.token.id}</small>
    </>
  );
}
export function ExecutionTrace({
  ctx,
  nav,
}: {
  ctx: Context;
  nav: Navigation;
}) {
  const { d, events, selected, busy } = ctx;
  const current = currentFrame(events);
  const groups = useMemo(() => groupFrames(events), [events]);
  const tree = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = tree.current!;
    if (nav.follow) panel.scrollTop = panel.scrollHeight;
    else if (nav.scrollTo.current !== null) {
      panel.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
      nav.scrollTo.current = null;
    }
  }, [events, nav.follow, nav.folded, selected]);
  function row(
    e: Frame,
    cls: string,
    ms: number | undefined,
    label: ReactNode,
  ) {
    return (
      <div
        key={e.id}
        data-id={e.id}
        className={[
          "row",
          cls,
          e.id === selected && "selected",
          e === current && "current",
        ]
          .filter(Boolean)
          .join(" ")}
        onClick={() => nav.select(e.id)}
      >
        <span>{label}</span>
        <span>
          {e.pos}
          {e.last > e.pos ? "–" + e.last : ""}
        </span>
        <span>{fmt(e.at)} ms</span>
        <span>{fmt(ms)} ms</span>
      </div>
    );
  }
  return (
    <>
      <h2>
        Execution trace{" "}
        <small id="session">
          {d.settings &&
            d.id.slice(0, 8) +
              " · " +
              d.settings.mode +
              (d.settings.prefix?.length ? " · replay" : "")}
        </small>
        <b className="spacer" />
        <button
          id="follow"
          aria-pressed={nav.follow}
          onClick={() => (nav.follow ? nav.select(selected) : nav.reset())}
        >
          Follow
        </button>
      </h2>
      <div className="row headings">
        <span>Event</span>
        <span>Position</span>
        <span>Active</span>
        <span>Duration</span>
      </div>
      <div ref={tree} id="tree">
        {!current && (
          <div className="empty">
            <strong>
              {d.model
                ? busy
                  ? "Preparing context…"
                  : "Ready to trace"
                : busy
                  ? "Updating model…"
                  : "Load a local model"}
            </strong>
            <p>
              {d.model
                ? d.model.capabilities?.reason ||
                  "Run the prompt to record inference events."
                : "Choose a local text GGUF to begin debugging."}
            </p>
            {!busy && !d.model && (
              <button
                className="primary"
                id="choose"
                onClick={() => $("model").click()}
              >
                Choose GGUF
              </button>
            )}
          </div>
        )}
        {groups.map(({ start, items, ms }) => {
          const closed =
            nav.folded.has(start.id) ||
            (nav.follow &&
              d.state === "running" &&
              current!.step - start.step > 6);
          return (
            <Fragment key={start.id}>
              {row(
                start,
                "group",
                ms,
                <>
                  <button
                    data-fold={start.id}
                    aria-expanded={!closed}
                    onClick={(e) => {
                      e.stopPropagation();
                      nav.fold(start.id, selected);
                    }}
                  >
                    {closed ? "▸" : "▾"}
                  </button>
                  {start.step ? "Decode " + start.step : "Prefill"}{" "}
                  <small>{start.last - start.pos + 1} tok</small>
                </>,
              )}
              {!closed &&
                items.map((item) =>
                  row(item, item.kind, item.ms, <Label frame={item} />),
                )}
            </Fragment>
          );
        })}
      </div>
    </>
  );
}

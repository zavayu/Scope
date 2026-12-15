import { useState } from "react";
import { Frame, fmt } from "../types";
export function useWatches() {
  const [layers, setLayers] = useState(
    () =>
      new Set<number>(
        JSON.parse(localStorage.getItem("scope-watches") || "[]"),
      ),
  );
  function toggle(layer: number) {
    const next = new Set(layers);
    if (next.has(layer)) next.delete(layer);
    else next.add(layer);
    localStorage.setItem("scope-watches", JSON.stringify([...next]));
    setLayers(next);
  }
  return { layers, toggle };
}
export type Watches = ReturnType<typeof useWatches>;
export function WatchList({
  watches,
  events,
  jump,
}: {
  watches: Watches;
  events: Frame[];
  jump: (id: number) => void;
}) {
  return (
    <div id="watches" className="pad separated" hidden={!watches.layers.size}>
      <div className="line">
        <strong>Watches</strong>
        <small>Latest block samples</small>
      </div>
      <div id="watchList">
        {[...watches.layers].map((layer) => {
          const hit = events.findLast(
            (e) => e.kind === "layer" && e.layer === layer,
          );
          return (
            <div className="line" key={layer}>
              <button
                data-watch={layer}
                title="Remove watch"
                onClick={() => watches.toggle(layer)}
              >
                ×
              </button>
              Layer {layer} · norm <b className="spacer" />
              <button
                data-jump={hit?.id}
                disabled={!hit}
                title="Latest captured sample · inspect"
                onClick={() => hit && jump(hit.id)}
              >
                {fmt(hit?.tensor.norm, 4)}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

import { useRef, useLayoutEffect, useState } from "react";
import { command } from "../api/debugger";
import { Context, fmt, $ } from "../types";
import { Values } from "./Values";
export function ModelPicker({
  ctx,
  close,
}: {
  ctx: Context;
  close: () => void;
}) {
  const { d, send } = ctx,
    m = d.model;
  const dialog = useRef<HTMLDialogElement>(null);
  const path = useRef<HTMLInputElement>(null);
  const [browsing, setBrowsing] = useState(false);
  async function browse() {
    setBrowsing(true);
    try {
      const result = await command<{ path?: string }>("browse", { id: d.id });
      if (path.current && result.path) path.current.value = result.path;
    } catch (err) {
      ctx.warn(String(err));
    } finally {
      setBrowsing(false);
    }
  }
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  function load() {
    dialog.current!.close();
    send("load", {
      path: path.current!.value,
      backend: $<HTMLSelectElement>("device").value,
      tokenOnly: $<HTMLInputElement>("tokenOnly").checked,
    });
  }
  return (
    <dialog id="picker" ref={dialog} onClose={close}>
      <h2>
        Local model
        <b className="spacer" />
        <button
          id="close"
          aria-label="Close"
          onClick={() => dialog.current!.close()}
        >
          ✕
        </button>
      </h2>
      <div className="pad">
        <p>
          Choose a decoder-only text GGUF. Scope checks available debugging
          features on load.
        </p>
        <label htmlFor="path">Model path</label>
        <div className="line">
          <input
            id="path"
            ref={path}
            list="files"
            defaultValue={m?.path || d.files?.[0] || ""}
            placeholder="C:\Models\model.gguf"
          />
          <datalist id="files">
            {d.files?.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <button id="browse" disabled={browsing} onClick={browse}>
            Browse
          </button>
        </div>
        <label htmlFor="device">Compute backend</label>
        <select id="device" defaultValue={m?.backend || "CPU"}>
          <option>CPU</option>
          <option value="Vulkan" disabled={!d.gpu}>
            {d.gpu ? "Vulkan · " + d.gpu : "Vulkan unavailable"}
          </option>
        </select>
        <label
          className="check"
          title="Skip the graph probe when loading unfamiliar models"
        >
          <input type="checkbox" id="tokenOnly" />
          Token debugging only · skip graph probe
        </label>
        <div id="metadata">
          {m && (
            <Values
              data={{
                "Loaded model": m.description,
                Architecture: m.arch,
                Debugging: m.capabilities?.tier,
                Parameters: m.params.toLocaleString(),
                Layers: m.layers,
                "Context limit": m.context,
                Device: m.device,
                "Load time": fmt(d.load) + " ms",
                Runtime: m.runtime,
                "CPU threads": m.threads,
              }}
            />
          )}
        </div>
        <div className="line">
          <button
            id="unload"
            disabled={!m || browsing}
            onClick={() => {
              dialog.current!.close();
              send("unload");
            }}
          >
            Unload
          </button>
          <button
            className="primary"
            id="load"
            disabled={browsing}
            onClick={load}
          >
            Load model
          </button>
        </div>
      </div>
    </dialog>
  );
}

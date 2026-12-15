import { useLayoutEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw, Square } from "lucide-react";
import { Context, $ } from "../types";
import { lockFields, persist } from "../sessionForm";
import { ModelPicker } from "./ModelPicker";

export function Toolbar({
  ctx,
  pending,
  mode: activeMode,
  changeMode,
  disconnected,
}: {
  ctx: Context;
  pending: boolean;
  mode: string;
  changeMode: (value: string) => void;
  disconnected: boolean;
}) {
  const { d, offline, busy, send, settings } = ctx;
  const [picker, showPicker] = useState(false);
  const loaded = useRef("");

  const paused = d.state === "paused",
    debug = activeMode === "Debug",
    lock = busy || offline || pending;
  const unavailable = offline || pending || disconnected;
  useLayoutEffect(() => {
    lockFields(lock, debug, d.model);
    if (d.state === "ready" && !offline && d.model && loaded.current !== d.id) {
      loaded.current = d.id;
      const context = $<HTMLInputElement>("context");
      context.value = String(Math.min(+context.value, d.model.context, 4096));
      for (const id of ["head", "scale", "opLayer", "bpLayer"])
        $<HTMLInputElement>(id).value = "";
      if (!d.model.chatTemplate) $<HTMLSelectElement>("chat").value = "";
    }
    const temp = $<HTMLInputElement>("temp");
    const strategy = () => {
      $("strategy").textContent = +temp.value ? "Seeded" : "Greedy";
    };
    strategy();
    const aside = document.querySelector("aside")!;
    const save = () => {
      if (!offline && !busy) persist(activeMode);
    };
    temp.addEventListener("input", strategy);
    aside.addEventListener("change", save);
    return () => {
      temp.removeEventListener("input", strategy);
      aside.removeEventListener("change", save);
    };
  }, [lock, debug, offline, busy, d.id, activeMode, d.model?.sha256, d.state]);
  const modeHint = offline
    ? "Read-only snapshot"
    : debug
      ? paused
        ? "Paused · " + (d.reason || "boundary")
        : d.model?.capabilities?.layers === false
          ? "Token debugging"
          : "Layer capture adds overhead"
      : "Token boundaries only";
  const status = offline
    ? "Offline · " + d.state
    : disconnected
      ? "Disconnected"
      : d.state;
  return (
    <>
      <button
        id="model"
        disabled={lock || disconnected}
        title={
          d.model
            ? [d.model.description, d.model.device, d.model.path].join(" · ")
            : "Choose a local GGUF"
        }
        onClick={() => showPicker(true)}
      >
        {d.model?.name || d.model?.file || "Load model"}
      </button>
      <span id="backend">{d.model?.backend}</span>
      <i />
      <div className="switch">
        {["Debug", "Profile"].map((mode) => (
          <button
            key={mode}
            id={mode.toLowerCase()}
            disabled={lock}
            aria-pressed={activeMode === mode}
            className={activeMode === mode ? "on" : ""}
            onClick={() => {
              changeMode(mode);
            }}
          >
            {mode}
          </button>
        ))}
      </div>
      <i />
      <button
        className="primary"
        id="run"
        title="Run or continue (F5)"
        disabled={unavailable || !d.model || (busy && !paused)}
        onClick={() =>
          paused ? send("continue") : send("run", { settings: settings() })
        }
      >
        <Play size={14} />
        <span id="runLabel">{paused && !offline ? "Continue" : "Run"}</span>
      </button>
      <button
        id="pause"
        disabled={unavailable || d.state !== "running"}
        onClick={() => send("pause")}
      >
        <Pause size={14} />
        Pause
      </button>
      <button
        id="layer"
        title={
          debug
            ? "Advance to the next block (F11)"
            : "Layer capture requires Debug mode"
        }
        disabled={
          unavailable ||
          !paused ||
          !debug ||
          d.model?.capabilities?.layers === false
        }
        onClick={() => send("layer")}
      >
        Step layer
      </button>
      <button
        id="token"
        title="F10"
        disabled={unavailable || !paused}
        onClick={() => send("token")}
      >
        Step token
      </button>
      <button
        id="operation"
        disabled={
          unavailable || !paused || !debug || d.settings?.opLayer == null
        }
        title={
          d.settings?.opLayer == null
            ? "Set Ops layer under Breakpoints before running"
            : "Advance to the next captured operation"
        }
        onClick={() => send("operation")}
      >
        Step op
      </button>
      <i />
      <button
        id="restart"
        disabled={lock || disconnected || !d.settings || !d.model}
        onClick={() => send("restart")}
      >
        <RotateCcw size={14} />
        Restart
      </button>
      <button
        id="stop"
        disabled={unavailable || !(paused || d.state === "running")}
        onClick={() => send("stop")}
      >
        <Square size={14} />
        Stop
      </button>
      <b className="spacer" />
      <span id="modehint">{modeHint}</span>
      <span
        id="state"
        className={offline ? "offline" : disconnected ? "failed" : d.state}
      >
        {status}
      </span>
      {picker && <ModelPicker ctx={ctx} close={() => showPicker(false)} />}
    </>
  );
}

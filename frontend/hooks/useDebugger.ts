import { useCallback, useRef, useState, useEffect } from "react";
import { command } from "../api/debugger";
import { useEventStream } from "./useEventStream";
import { populate, settings, persist, restoreForm } from "../sessionForm";
import { Snapshot, Settings } from "../types";

export function useDebugger(reset: () => void) {
  const timer = useRef<number | undefined>(undefined);
  const [message, setMessage] = useState("");
  const warn = useCallback((msg: string) => {
    setMessage(msg);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMessage(""), 8000);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const [mode, setMode] = useState<string>(restoreForm);
  const restore = useCallback((form: Settings) => {
    if (!form) return;
    populate(form);
    setMode(form.mode);
  }, []);
  const stream = useEventStream(warn, reset, restore);
  const { snapshot, offline, disconnected } = stream;
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const busy =
    !!snapshot &&
    !offline &&
    [
      "starting",
      "running",
      "paused",
      "stopping",
      "loading",
      "unloading",
    ].includes(snapshot.state);
  async function send(cmd: string, extra: object = {}) {
    if (sending.current || offline || disconnected || !snapshot) return false;
    sending.current = true;
    setPending(true);
    setMessage("");
    try {
      if (
        ["run", "restart", "token", "layer", "operation", "continue"].includes(
          cmd,
        )
      )
        reset();
      const result = await command<{ error?: string }>(cmd, {
        id: snapshot.id,
        ...extra,
      });
      if (result.error) throw Error(result.error);
      return true;
    } catch (err) {
      warn(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      sending.current = false;
      setPending(false);
    }
  }
  const [comparison, setComparison] = useState<Snapshot | null>(null);
  function compareRuns(other: Snapshot) {
    if (
      ![snapshot, other].every((run) =>
        run?.events.some((e) => e.kind === "token"),
      )
    ) {
      warn("Choose a version 1 trace containing sampled tokens");
      return;
    }
    setComparison(other);
  }
  return {
    ...stream,
    mode,
    settings: () => settings(mode, snapshot?.model),
    changeMode: (value: string) => {
      setMode(value);
      persist(value);
    },
    openRecording: (v: Snapshot) => stream.openRecording(v, settings(mode, snapshot?.model)),
    busy,
    pending,
    send,
    warn,
    message,
    dismiss: () => setMessage(""),
    comparison,
    compareRuns,
    closeComparison: () => setComparison(null),
  };
}

import { useEffect, useState, useRef } from "react";
import { mergeUpdate, Update } from "../api/debugger";
import { Snapshot, Settings } from "../types";

export function useEventStream(
  warn: (message: string) => void,
  reset: () => void,
  restore: (form: Settings) => void,
) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [offline, setOffline] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const draft = useRef<{ id: string; form: Settings } | null>(null);
  const source = useRef<EventSource | null>(null);
  useEffect(() => {
    if (offline) return;
    let previous: Snapshot | null = null;
    function connect() {
      const stream = new EventSource("/events");
      source.current = stream;
      stream.onerror = () => setDisconnected(true);
      stream.onmessage = ({ data }) => {
        if (stream !== source.current) return;
        const next = mergeUpdate(previous, JSON.parse(data) as Update);
        if (!next) {
          stream.close();
          connect();
          return;
        }
        if (next.id !== previous?.id) {
          reset();
          restore(
            draft.current?.id === next.id ? draft.current.form : next.settings,
          );
          draft.current = null;
        }
        if (next.error && next.error !== previous?.error) warn(next.error);
        previous = next;
        setDisconnected(false);
        setSnapshot(next);
      };
    }
    connect();
    return () => {
      source.current?.close();
      source.current = null;
    };
  }, [offline, reset, warn, restore]);
  function openRecording(recording: Snapshot, form: Settings) {
    if (!offline && snapshot) draft.current = { id: snapshot.id, form };
    source.current?.close();
    source.current = null;
    setOffline(true);
    setSnapshot(recording);
    reset();
    restore(recording.settings);
  }
  function returnToLive() {
    setDisconnected(true);
    setOffline(false);
  }
  return { snapshot, disconnected, offline, openRecording, returnToLive };
}

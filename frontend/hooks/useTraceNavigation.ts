import { useCallback, useState, useRef } from "react";
import type { Frame } from "../types";

export function currentFrame(events: Frame[]) {
  const last = events.at(-1);
  return last?.kind === "evaluated"
    ? events.findLast((e) => e.kind === "prefill" || e.kind === "decode")
    : last;
}
export function useTraceNavigation() {
  const [selection, setSelection] = useState<number | null>(null);
  const [folded, setFolded] = useState(new Set<number>());
  const scrollTo = useRef<number | null>(null);
  const reset = useCallback(() => {
    setSelection(null);
    setFolded(new Set());
    scrollTo.current = null;
  }, []);
  function select(id: number, scroll = false) {
    setSelection(id);
    if (scroll) {
      setFolded(new Set());
      scrollTo.current = id;
    }
  }
  function fold(id: number, current: number) {
    setSelection(selection ?? current);
    setFolded((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  return {
    selection,
    follow: selection === null,
    folded,
    select,
    reset,
    fold,
    scrollTo,
  };
}
export type Navigation = ReturnType<typeof useTraceNavigation>;

import type { Snapshot } from "../types";
export async function command<T>(cmd: string, extra: object = {}): Promise<T> {
  const res = await fetch("/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cmd, ...extra }),
  });
  const data = await res.json();
  if (!res.ok || (data.error && !data.version))
    throw Error(data.error || "Request failed");
  return data;
}

export type Update = Snapshot & { offset: number };

// The host omits unchanged input and model data in incremental updates.
// A gap requires a new subscription with a full snapshot.
export function mergeUpdate(
  previous: Snapshot | null,
  next: Update,
): Snapshot | null {
  if (!next.offset) return { ...next, files: next.files ?? previous?.files };
  if (
    !previous ||
    next.id !== previous.id ||
    next.offset !== previous.events.length
  )
    return null;
  return {
    ...next,
    input: previous.input,
    model: next.lostModel ? undefined : previous.model,
    files: next.files ?? previous.files,
    events: previous.events.concat(next.events),
  };
}

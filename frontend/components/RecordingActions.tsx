import { Context, $ } from "../types";
import { readTrace, saveTrace } from "../recordings/files";
export function RecordingActions({
  ctx,
  pending,
  returnToLive,
}: {
  ctx: Context;
  pending: boolean;
  returnToLive: () => void;
}) {
  const { busy, offline, events, d } = ctx;
  async function read(input: HTMLInputElement, compare = false) {
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";
    try {
      const data = await readTrace(file);
      if (compare) ctx.compareRuns(data);
      else ctx.openRecording(data);
    } catch {
      ctx.warn(
        compare
          ? "Choose a version 1 trace containing sampled tokens"
          : "Invalid or unsupported trace",
      );
    }
  }
  return (
    <>
      <button
        id="open"
        disabled={busy || pending}
        onClick={() => (offline ? returnToLive() : $("file").click())}
      >
        {offline ? "Return to live" : "Open trace"}
      </button>
      <input
        hidden
        type="file"
        id="file"
        accept=".json"
        onChange={(e) => read(e.currentTarget)}
      />
      <button
        id="compare"
        disabled={busy || !events.some((e) => e.kind === "token")}
        onClick={() => $("other").click()}
      >
        Compare
      </button>
      <input
        hidden
        type="file"
        id="other"
        accept=".json"
        onChange={(e) => read(e.currentTarget, true)}
      />
      <button id="save" disabled={!events.length} onClick={() => saveTrace(d)}>
        Export
      </button>
    </>
  );
}

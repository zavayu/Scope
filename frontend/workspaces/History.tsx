import { command } from "../api/debugger";
import { useState, useEffect } from "react";
import { Trash2, Database } from "lucide-react";
import { Snapshot, fmt, WorkspaceProps } from "../types";

type Run = {
  id: string;
  utc: number;
  model: string;
  backend: string;
  mode: string;
  prompt: string;
  state: string;
  active: number;
};
export function History({ ctx, go }: WorkspaceProps) {
  const [runs, set] = useState<Run[]>([]);
  const [erase, setErase] = useState("");
  async function replay(key: string) {
    try {
      const trace = await command<Snapshot>("recall", { key });
      if (
        !trace.model?.vocabHash ||
        trace.model.vocabHash !== ctx.d.model?.vocabHash
      )
        throw Error("Token vocabularies differ");
      const prefix = trace.events
        .filter((e) => e.kind === "token")
        .map((e) => e.token.id);
      if (!prefix.length) throw Error("No tokens to replay");
      const caps = ctx.d.model?.capabilities;
      if (trace.settings.scale != null && !caps?.intervention)
        throw Error("This model cannot replay the recorded residual edit");
      if (trace.settings.head != null && !caps?.attention)
        throw Error("This model cannot replay the recorded attention capture");
      const settings = {
        ...trace.settings,
        expectedInput: trace.input.map((t) => t.id),
        prefix,
        parent: key,
        limit: prefix.length,
        first: false,
        layer: null,
        token: null,
        entropy: null,
        norm: null,
        prob: null,
        opBreak: false,
        opLayer: caps?.operations.length ? trace.settings.opLayer : null,
        lens:
          caps?.lens && (trace.settings.lens ?? Infinity) <= prefix.length
            ? trace.settings.lens
            : null,
      };
      await ctx.send("run", { settings });
      go("Trace");
    } catch (e) {
      ctx.warn(String(e));
    }
  }
  function refresh(cmd = "history", key = "") {
    command<{ runs: Run[] }>(cmd, { id: ctx.d.id, key })
      .then((v) => set(v.runs))
      .catch((err) => ctx.warn(err.message));
  }
  useEffect(() => refresh(), []);
  async function recall(key: string, compare: boolean) {
    try {
      const v = await command<Snapshot>("recall", { key });
      if (compare) ctx.compareRuns(v);
      else {
        ctx.openRecording(v);
        go("Trace");
      }
    } catch (e) {
      ctx.warn(String(e));
    }
  }
  return (
    <div className="surface">
      <div className="title">
        <div>
          <h3>Recordings</h3>
          <p>
            Saved on this computer · includes prompts, output, model paths and
            activation samples
          </p>
        </div>
        <button
          id="record"
          className="primary"
          disabled={
            ctx.offline ||
            !ctx.events.length ||
            (ctx.busy && ctx.d.state !== "paused")
          }
          onClick={() => refresh("record")}
        >
          <Database />
          Save snapshot
        </button>
      </div>
      {!runs.length && (
        <div className="blank">
          <h3>No recordings yet</h3>
          <p>
            Save a paused or finished run to inspect it later. Saving again
            updates the same recording.
          </p>
        </div>
      )}
      {runs.map((v) => (
        <div className="record" key={v.id}>
          <div>
            <strong>
              {v.model} · {v.backend} · {v.mode}
            </strong>
            <p>{v.prompt}</p>
            <small>
              {new Date(v.utc * 1000).toLocaleString()} · {v.id.slice(0, 8)} ·{" "}
              {v.state} · {fmt(v.active)} ms
            </small>
          </div>
          {erase === v.id ? (
            <>
              <button onClick={() => setErase("")}>Cancel</button>
              <button
                className="bad"
                onClick={() => {
                  refresh("forget", v.id);
                  setErase("");
                }}
              >
                Delete recording
              </button>
            </>
          ) : (
            <>
              <button disabled={ctx.busy} onClick={() => recall(v.id, false)}>
                Open
              </button>
              <button
                disabled={ctx.busy || ctx.offline || !ctx.d.model}
                title="Force this run’s output IDs through the loaded model, replacing the current trace"
                onClick={() => replay(v.id)}
              >
                Replay IDs
              </button>
              <button
                disabled={
                  ctx.busy || !ctx.events.some((t) => t.kind === "token")
                }
                onClick={() => recall(v.id, true)}
              >
                Compare
              </button>
              <button title="Delete recording" onClick={() => setErase(v.id)}>
                <Trash2 />
              </button>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

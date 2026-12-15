import { Snapshot, Frame, piece } from "../types";
export function SessionOutput({
  d,
  tokens,
  jump,
}: {
  d: Snapshot;
  tokens: Frame[];
  jump: (id: number) => void;
}) {
  return (
    <>
      <div className="pad separated">
        <div className="line">
          <strong>Input tokens</strong>
          <small id="count">{d.input.length || ""}</small>
        </div>
        <div id="pieces" className="pieces muted">
          {d.input.length
            ? d.input.map((t, i) => (
                <span className="chip" title={"ID " + t.id} key={i}>
                  {piece(t)}
                </span>
              ))
            : "Tokenized when you run"}
        </div>
      </div>
      <div className="pad separated">
        <div className="line">
          <strong>Output</strong>
          <small id="total">{tokens.length} tokens</small>
        </div>
        <pre id="output">{d.output}</pre>
        <div id="generated" className="pieces">
          {tokens.map((e) => (
            <span
              className="chip"
              key={e.id}
              data-id={e.id}
              title={"ID " + e.token.id}
              onClick={() => jump(e.id)}
            >
              {piece(e.token)}
            </span>
          ))}
        </div>
      </div>
    </>
  );
}

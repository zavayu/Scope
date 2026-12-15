import { useState } from "react";
import { $, mb, WorkspaceProps } from "../types";

export function Explore({ ctx }: WorkspaceProps) {
  const m = ctx.d.model;
  const [query, setQuery] = useState(""),
    [dtype, setType] = useState("");
  const [length, setLength] = useState(ctx.settings().context);
  if (!m)
    return (
      <div className="blank">
        <h3>Inspect GGUF weights</h3>
        <p>
          Load a text GGUF to browse its weights and debugging capabilities.
        </p>
        <button onClick={() => $("model").click()}>Load model</button>
      </div>
    );
  if (!m.weights)
    return <div className="blank">This trace predates the model explorer.</div>;
  const list = m.weights.filter(
    (t) =>
      t.name.toLowerCase().includes(query.toLowerCase()) &&
      (!dtype || t.dtype === dtype),
  );
  const bytes = length * (m.kvBytesPerToken || 0);
  const caps = m.capabilities;
  return (
    <div className="surface">
      <div className="title">
        <div>
          <h3>{m.name || m.file}</h3>
          <p>
            {m.description} · {m.device} · {m.file}
            {(m.shards || 1) > 1 && " · " + m.shards + " shards"}
          </p>
        </div>
        <small>{m.params.toLocaleString()} parameters</small>
      </div>
      {caps && (
        <section className="capabilities">
          <strong>
            {m.arch} · {caps.tier} debugging
          </strong>
          <p>
            {[
              "Token sampling",
              "Benchmarking",
              caps.layers && "Layer stepping",
              caps.lens && "Logit lens",
              caps.attention && "Attention",
              caps.intervention && "Residual scaling",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {!!caps.operations.length && (
            <p>Operations · {caps.operations.join(" · ")}</p>
          )}
          {caps.reason && <small>{caps.reason}</small>}
        </section>
      )}
      <div className="readings">
        <span>
          Blocks / width
          <b>
            {m.layers} × {m.width}
          </b>
        </span>
        <span>
          Query / KV heads
          <b>
            {m.heads} / {m.kvHeads}
          </b>
        </span>
        <span>
          Vocabulary<b>{m.vocab.toLocaleString()}</b>
        </span>
        <span>
          Stored tensors<b>{mb(m.weightBytes)}</b>
        </span>
      </div>
      {bytes > 0 ? (
        <>
          <div className="filters">
            <strong>KV cache estimate</strong>
            <input
              type="range"
              min="128"
              max={m.context}
              step="128"
              value={length}
              onChange={(e) => setLength(+e.target.value)}
            />
            <span className="num">{length.toLocaleString()} positions</span>
            <b className="mint">{mb(bytes)}</b>
          </div>
          <p>
            FP16 keys and values, one sequence. Excludes padding, compute
            buffers and weights. Model context limit{" "}
            {m.context.toLocaleString()}.
          </p>
        </>
      ) : (
        <p>
          Model context limit {m.context.toLocaleString()} · KV estimate
          unavailable for this layout.
        </p>
      )}
      <details>
        <summary>Embedded chat template</summary>
        <pre>{m.chatTemplate || "Unavailable"}</pre>
      </details>
      <details>
        <summary>Model identity</summary>
        <pre>
          {m.path}
          {"\n"}GGUF SHA-256 {m.sha256}
          {"\n"}Piece SHA-256 {m.vocabHash}
        </pre>
      </details>
      <div className="filters">
        <input
          type="search"
          placeholder="Find tensor by name…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select value={dtype} onChange={(e) => setType(e.target.value)}>
          <option value="">All formats</option>
          {[...new Set(m.weights.map((t) => t.dtype))].sort().map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <small>
          {list.length} tensors · {mb(list.reduce((n, t) => n + t.bytes, 0))}
        </small>
      </div>
      <table>
        <thead>
          <tr>
            <th>Tensor</th>
            <th>Shape</th>
            <th>Type</th>
            <th>Storage</th>
          </tr>
        </thead>
        <tbody>
          {list.map((t) => (
            <tr key={t.name}>
              <td>{t.name}</td>
              <td>{t.shape.join(" × ")}</td>
              <td className="violet">{t.dtype}</td>
              <td>{t.bytes.toLocaleString()} B</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

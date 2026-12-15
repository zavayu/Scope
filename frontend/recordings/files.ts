import type { Snapshot, Token } from "../types";
export function saveTrace(d: Snapshot) {
  const url = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify({
          ...d,
          model: d.model || d.lostModel,
          files: undefined,
          offset: 0,
        }),
      ],
      {
        type: "application/json",
      },
    ),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "scope-" + d.id.slice(0, 8) + ".trace.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readTrace(f: File): Promise<Snapshot> {
  if (!f || f.size > 64 * 1024 * 1024) throw Error("Trace too large");
  const v: Snapshot = JSON.parse(await f.text());
  const validToken = (t: Token) =>
    Number.isInteger(t?.id) && typeof t.piece === "string";
  if (
    v.version !== 1 ||
    !["Debug", "Profile"].includes(v.settings?.mode) ||
    !v.model ||
    !v.memory ||
    !Array.isArray(v.events) ||
    !v.events.length ||
    v.events.length > 20000 ||
    !Array.isArray(v.input) ||
    !v.input.every(validToken) ||
    typeof v.id !== "string" ||
    typeof v.output !== "string"
  )
    throw Error();
  const caps = v.model.capabilities;
  if (
    caps &&
    (!["Universal", "Standard", "Deep"].includes(caps.tier) ||
      !Array.isArray(caps.operations) ||
      !caps.operations.every((op) => typeof op === "string") ||
      typeof caps.reason !== "string" ||
      [caps.layers, caps.lens, caps.attention, caps.intervention].some(
        (flag) => typeof flag !== "boolean",
      ))
  )
    throw Error("Invalid model capabilities");
  let phase = false,
    evaluated = false;
  for (const [i, x] of v.events.entries()) {
    if (x.id !== i + 1 || !Number.isFinite(x.at) || !Number.isInteger(x.pos))
      throw Error();
    if (["prefill", "decode"].includes(x.kind)) {
      phase = true;
      evaluated = false;
    } else if (
      phase &&
      !evaluated &&
      (x.kind === "layer" || x.kind === "operation")
    ) {
      const a = x.tensor;
      const attention = a?.attention;
      if (
        attention != null &&
        (!Number.isInteger(attention.head) ||
          attention.head < 0 ||
          attention.head >= v.model.heads ||
          !Array.isArray(attention.weights) ||
          attention.weights.length !== v.input.length ||
          attention.weights.length > 4096 ||
          !attention.weights.every(
            (p) => Number.isFinite(p) && p >= 0 && p <= 1,
          ) ||
          Math.abs(attention.weights.reduce((sum, p) => sum + p, 0) - 1) >
            0.005)
      )
        throw Error("Invalid attention row");
      if (
        a?.scale != null &&
        (!Number.isFinite(a.scale) || Math.abs(a.scale) > 2)
      )
        throw Error("Invalid residual scale");
      if (
        !Array.isArray(a?.values) ||
        a.values.length > 128 ||
        !a.values.every((v) => v === null || Number.isFinite(v)) ||
        !Array.isArray(a.shape) ||
        !Number.isFinite(a.bytes)
      )
        throw Error();
    } else if (phase && !evaluated && x.kind === "evaluated") {
      evaluated = true;
    } else if (phase && evaluated && x.kind === "token") {
      if (
        !validToken(x.token) ||
        !Array.isArray(x.top) ||
        x.top.length > 8 ||
        !x.top.every(validToken)
      )
        throw Error();
      phase = false;
    } else throw Error();
  }
  return v;
}

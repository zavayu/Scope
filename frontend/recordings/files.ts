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

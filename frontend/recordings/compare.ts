import { Snapshot, Frame, fmt } from "../types";
function finite(values: (number | null)[]): values is number[] {
  return values.every(Number.isFinite);
}
function similarity(events: Frame[], other: Snapshot, first: number) {
  const key = (e: Frame) => [e.step, e.pos, e.last, e.layer].join("/");
  const ref = new Map(
    other.events
      .filter((e) => e.kind === "layer")
      .map((e) => [key(e), e.tensor.values]),
  );
  let total = 0,
    n = 0,
    min = Infinity,
    at = "";
  for (const e of events) {
    if (e.kind !== "layer" || (first && e.step >= first)) continue;
    const l = e.tensor.values,
      r = ref.get(key(e));
    if (!r || l.length !== r.length || !finite(l) || !finite(r)) continue;
    const den = Math.hypot(...l) * Math.hypot(...r);
    if (!den) continue;
    const cos = l.reduce((s, v, i) => s + v * r[i], 0) / den;
    total += cos;
    n++;
    if (cos < min) {
      min = cos;
      at = "step " + e.step + " · layer " + e.layer;
    }
  }

  return n ? { count: n, mean: total / n, min, at } : null;
}
export function compare(d: Snapshot, other: Snapshot) {
  const a = d.events.filter((e) => e.kind === "token"),
    b = other.events.filter((e) => e.kind === "token");
  const same =
    d.input.length === other.input.length &&
    d.input.every(
      (t, i) => t.id === other.input[i].id && t.piece === other.input[i].piece,
    );

  const describe = (x: Frame | undefined) =>
    x
      ? JSON.stringify(x.token.piece) +
        " #" +
        x.token.id +
        " · " +
        fmt(x.token.prob * 100) +
        "%"
      : "—";

  const rows = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ({
    left: describe(a[i]),
    right: describe(b[i]),
    diff:
      a[i]?.token.id !== b[i]?.token.id ||
      a[i]?.token.piece !== b[i]?.token.piece,
  }));
  const first = rows.findIndex((row) => row.diff) + 1;
  const cosine =
    same &&
    d.model?.width === other.model?.width &&
    d.model?.layers === other.model?.layers
      ? similarity(d.events, other, first)
      : null;
  return {
    rows,
    first,
    same,
    cosine,
    forced: a.some((t) => t.forced) || b.some((t) => t.forced),
  };
}

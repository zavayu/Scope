import type { Frame } from "./types";

export const mean = (values: number[]) =>
  values.reduce((a, b) => a + b, 0) / values.length;
export function decodeRate(events: Frame[]) {
  const steps = events.filter((e) => e.kind === "evaluated" && e.step > 0);
  return 1000 / mean(steps.map((e) => e.ms));
}

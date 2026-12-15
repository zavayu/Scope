export type Token = {
  id: number;
  piece: string;
  logit: number;
  prob: number;
  post: number;
};
export type LensRow = {
  layer: number;
  top: Token;
  entropy: number;
  prob: number;
  rank: number;
};
export type Distribution = {
  token: Token;
  top: Token[];
  entropy: number;
  margin: number;
  kept: number;
};
export type Frame = Distribution & {
  kind: string;
  id: number;
  number: number;
  step: number;
  pos: number;
  at: number;
  ms: number;
  layer: number;
  forced: boolean;
  cached: boolean;
  lens?: LensRow[];
  projectionMs: number;
  memory: { rss: number; vram: number | null };
  tensor: { norm: number; values: number[] };
};
export type Settings = {
  mode: string;
  prompt: string;
  limit: number;
  context: number;
  seed: number;
  k: number;
  temp: number;
  p: number;
  chat: boolean;
  first: boolean;
  lens: number | null;
  prefix?: number[];
  parent?: string;
};
export type Model = {
  file: string;
  name: string;
  path: string;
  device: string;
  backend: string;
  arch: string;
  description: string;
  params: number;
  weightBytes: number;
  layers: number;
  width: number;
  heads: number;
  kvHeads: number;
  context: number;
  vocab: number;
  chatTemplate: string;
  sha256: string;
  vocabHash: string;
  weights: { name: string; dtype: string; shape: number[]; bytes: number }[];
};
export type Snapshot = {
  id: string;
  model?: Model;
  input: Token[];
  settings: Settings;
  state: string;
  output: string;
  active: number;
  elapsed: number;
  events: Frame[];
  error?: string;
  reason?: string;
  workerPid?: number;
};
export type Context = {
  d: Snapshot;
  events: Frame[];
  busy: boolean;
  offline: boolean;
  selected: number;
  settings: () => Settings;
  send: (cmd: string, extra?: object) => Promise<boolean>;
  select: (id: number, scroll: boolean) => void;
  warn: (message: string) => void;
  openRecording: (v: Snapshot) => void;
  compareRuns: (v: Snapshot) => void;
};
export const text = (t: Token) =>
  t.piece.replaceAll(" ", "·").replaceAll("\n", "↵");
export const pct = (v: number) =>
  isFinite(v)
    ? v > 0 && v < 0.0001
      ? "<0.01%"
      : (v * 100).toFixed(2) + "%"
    : "—";
export const fmt = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : "—");
export const mb = (v: number) =>
  Number.isFinite(v) ? (v / 1048576).toFixed(1) + " MiB" : "—";
export const $ = (id: string) => document.getElementById(id)!;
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

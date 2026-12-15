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
  lensError?: string;
  projectionMs: number;
  memory: { rss: number; vram: number | null };
  last: number;
  wall: number;
  begin?: number;
  projectionBegin: number;
  tensor: {
    name: string;
    op?: string;
    shape: number[];
    dtype: string;
    device: string;
    bytes: number;
    min: number;
    max: number;
    mean: number;
    std: number;
    invalid: number;
    norm: number;
    values: (number | null)[];
    attention?: { head: number; weights: number[] };
    scale?: number;
  };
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
  layer?: number | null;
  token?: number | null;
  opLayer?: number | null;
  opBreak?: boolean;
  head?: number | null;
  scale?: number | null;
  entropy?: number | null;
  prob?: number | null;
  norm?: number | null;
  prefix?: number[];
  parent?: string;
};
export type Model = {
  runtime: string;
  threads: number;
  file: string;
  name: string;
  path: string;
  device: string;
  backend: string;
  arch: string;
  capabilities?: {
    tier: "Universal" | "Standard" | "Deep";
    layers: boolean;
    operations: string[];
    attention: boolean;
    intervention: boolean;
    lens: boolean;
    reason: string;
  };
  kvBytesPerToken?: number;
  shards?: number;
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
  lostModel?: Model;
  memory: Frame["memory"];
  load: number;
  files?: string[];
  gpu?: string;
  version: number;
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
export const fmt = (v: number | null | undefined, digits = 2) =>
  v != null && Number.isFinite(v) ? v.toFixed(digits) : "—";
export const mb = (v: number) =>
  Number.isFinite(v) ? (v / 1048576).toFixed(1) + " MiB" : "—";
export const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id)! as T;
export const piece = (token: Token) => text(token).replaceAll("\t", "⇥");

export type WorkspaceProps = { ctx: Context; go: (page: string) => void };

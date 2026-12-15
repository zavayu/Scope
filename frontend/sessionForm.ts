import { $, Settings } from "./types";
const field = (id: string) => $<HTMLInputElement>(id);
const keys = ["temp", "k", "p", "seed", "context", "limit"] as const;
export function settings(mode: string): Settings {
  const optional = (id: string) =>
    field(id).value === "" ? null : +field(id).value;
  const debug = mode === "Debug";
  return {
    mode,
    prompt: field("prompt").value,
    chat: !!field("chat").value,
    first: field("first").checked,
    opBreak: field("opBreak").checked,
    lens: debug && field("capture").checked ? +field("lens").value : null,
    opLayer: debug ? optional("opLayer") : null,
    layer: debug ? optional("bpLayer") : null,
    token: optional("bpToken"),
    entropy: optional("entropy"),
    prob: optional("prob"),
    norm: optional("norm"),
    // Empty numeric fields serialize to null in JSON for server validation.
    temp: field("temp").valueAsNumber,
    k: field("k").valueAsNumber,
    p: field("p").valueAsNumber,
    seed: field("seed").valueAsNumber,
    context: field("context").valueAsNumber,
    limit: field("limit").valueAsNumber,
  };
}
export function populate(s: Settings) {
  if (!s) return;
  for (const k of keys) field(k).value = String(s[k] ?? "");
  field("prompt").value = s.prompt;
  field("chat").value = s.chat ? "1" : "";
  field("first").checked = s.first;

  field("bpLayer").value = String(s.layer ?? "");
  field("bpToken").value = String(s.token ?? "");
  field("opLayer").value = String(s.opLayer ?? "");
  field("opBreak").checked = !!s.opBreak;
  if (s.mode === "Debug") {
    field("capture").checked = s.lens != null;
    field("lens").value = String(s.lens ?? 1);
  }
  for (const k of ["entropy", "prob", "norm"] as const)
    field(k).value = String(s[k] ?? "");
  $<HTMLDetailsElement>("breaks").open = [
    s.layer,
    s.token,
    s.norm,
    s.entropy,
    s.prob,
    s.opLayer,
  ].some((x) => x != null);
}

export function lockFields(lock: boolean, debug: boolean) {
  for (const id of [...keys, "chat", "prompt", "bpToken", "entropy", "prob"])
    field(id).disabled = lock;
  for (const id of [
    "first",
    "bpLayer",
    "opLayer",
    "opBreak",
    "norm",
    "capture",
    "lens",
  ])
    field(id).disabled = lock || !debug;
}
export function restoreForm() {
  const persisted = localStorage.getItem("scope-form");
  if (persisted) {
    try {
      const form = { ...JSON.parse(persisted), prompt: field("prompt").value };
      populate(form);
      return form.mode === "Profile" ? "Profile" : "Debug";
    } catch {}
  }
  return "Debug";
}
export function persist(mode: string) {
  const { prompt, ...form } = settings(mode);
  localStorage.setItem("scope-form", JSON.stringify(form));
}

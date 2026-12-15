import { $, Model, Settings } from "./types";
const field = (id: string) => $<HTMLInputElement>(id);
const keys = ["temp", "k", "p", "seed", "context", "limit"] as const;
export function settings(mode: string, model?: Model): Settings {
  const caps = model?.capabilities;
  const optional = (id: string) =>
    field(id).value === "" ? null : +field(id).value;
  const debug = mode === "Debug";
  return {
    mode,
    prompt: field("prompt").value,
    chat: !!field("chat").value,
    first: field("first").checked,
    opBreak: debug && !!caps?.operations.length && field("opBreak").checked,
    lens:
      debug && caps?.lens !== false && field("capture").checked
        ? +field("lens").value
        : null,
    opLayer:
      debug && caps?.operations.length !== 0 ? optional("opLayer") : null,
    head: debug && caps?.attention ? optional("head") : null,
    scale: debug && caps?.intervention ? optional("scale") : null,
    layer: debug && caps?.layers !== false ? optional("bpLayer") : null,
    token: optional("bpToken"),
    entropy: optional("entropy"),
    prob: optional("prob"),
    norm: debug && caps?.layers !== false ? optional("norm") : null,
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
  field("head").value = String(s.head ?? "");
  field("scale").value = String(s.scale ?? "");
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

export function lockFields(lock: boolean, debug: boolean, model?: Model) {
  const caps = model?.capabilities;
  $("tier").textContent = caps ? model!.arch + " · " + caps.tier : "";
  $("tier").title = caps?.reason || "See Model for available features";
  $("firstLabel").textContent =
    caps?.layers === false ? "Pause after first token" : "Pause at first layer";
  $("advancedOps").hidden = !caps?.attention && !caps?.intervention;
  for (const id of [...keys, "chat", "prompt", "bpToken", "entropy", "prob"])
    field(id).disabled = lock;
  const support = {
    first: true,
    bpLayer: caps?.layers,
    norm: caps?.layers,
    opLayer: caps?.operations.length !== 0,
    opBreak: caps?.operations.length !== 0,
    capture: caps?.lens,
    lens: caps?.lens,
    head: caps?.attention,
    scale: caps?.intervention,
  };
  for (const [id, available] of Object.entries(support)) {
    field(id).disabled = lock || !debug || available === false;
    field(id).title =
      available === false ? caps?.reason || "Unavailable for this model" : "";
  }
  if (model) {
    field("head").max = String(model.heads - 1);
    field("bpLayer").max = field("opLayer").max = String(model.layers - 1);
  }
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

"use strict";
const $ = (id) => document.getElementById(id);
const icons = {
  box: "M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7 5l9 5",
  folder: "M2 6h8l2 2h10v12H2zM2 6V4h7l2 2",
  save: "M12 2v13m-5-5 5 5 5-5M3 15v6h18v-6",
  play: "M6 4l13 8-13 8z",
  pause: "M8 5v14m8-14v14",
  stop: "M5 5h14v14H5z",
  restart: "M4 10a8 8 0 1 1 1 7M4 4v6h6",
  layers: "M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  step: "M4 5l11 7-11 7zM19 5v14",
  pulse: "M1 12h6l3-9 4 18 3-9h6",
  bug: "M7 10a5 5 0 0 1 10 0v6a5 5 0 0 1-10 0zM7 11h10M9 6 6 3m9 3 3-3M3 8l4 2m10 0 4-2M3 14h4m10 0h4M3 20l4-2m10 0 4 2M12 11v10",
  tune: "M3 6h4m4 0h10M3 17h10m4 0h4M7 4h4v4H7zM13 15h4v4h-4z",
  tree: "M4 4h6v5H4zM7 9v9h7m-7-6h7m0-2h6v4h-6zm0 6h6v4h-6z",
  target: "M12 2v5m0 10v5M2 12h5m10 0h5M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0",
  inspect: "M3 3h18v18H3zM14 3v18M6 8h5m-5 4h3",
};
const icon = (key) =>
  '<svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="' +
  icons[key] +
  '"/></svg>';
document
  .querySelectorAll("[data-icon]")
  .forEach((el) => el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon)));
const esc = (x) =>
  String(x ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const piece = (t) =>
  esc(t.piece.replaceAll(" ", "·").replaceAll("\n", "↵").replaceAll("\t", "⇥"));
const fmt = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "—");
const kv = (obj) =>
  '<div class="kv">' +
  Object.entries(obj)
    .map(([k, v]) => "<div>" + k + "<b>" + esc(v) + "</b></div>")
    .join("") +
  "</div>";
const empty = (key, title, body) =>
  '<div class="empty">' +
  icon(key) +
  "<strong>" +
  title +
  "</strong><p>" +
  body +
  "</p></div>";
const keys = ["temp", "k", "p", "seed", "context", "limit"];
let d = {},
  events = [],
  offline = false,
  follow = true,
  selected = 0,
  mode = "Debug",
  folded = new Set(),
  busy = false,
  stream,
  pending = false,
  disconnected = false,
  liveDraft = null,
  errorTimer;
function warn(msg) {
  $("error").textContent = msg + "   ×";
  $("error").hidden = false;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => ($("error").hidden = true), 8000);
}
$("error").onclick = () => ($("error").hidden = true);
function settings() {
  let s = {
    mode,
    prompt: $("prompt").value,
    opLayer:
      mode === "Debug" && $("opLayer").value !== ""
        ? +$("opLayer").value
        : null,
    opBreak: $("opBreak").checked,
    lens: mode === "Debug" && $("capture").checked ? +$("lens").value : null,
    ...Object.fromEntries(
      ["entropy", "prob", "norm"].map((k) => [
        k,
        $(k).value === "" ? null : +$(k).value,
      ]),
    ),
    chat: !!$("chat").value,
    first: $("first").checked,
    layer:
      mode === "Debug" && $("bpLayer").value !== ""
        ? +$("bpLayer").value
        : null,
    token: $("bpToken").value !== "" ? +$("bpToken").value : null,
  };
  for (const k of keys) s[k] = $(k).value === "" ? null : +$(k).value;
  return s;
}
function populate(s) {
  if (!s) return;
  for (const k of keys) $(k).value = s[k];
  $("prompt").value = s.prompt;
  $("chat").value = s.chat ? "1" : "";
  $("first").checked = s.first;
  mode = s.mode;
  $("bpLayer").value = s.layer ?? "";
  $("bpToken").value = s.token ?? "";
  $("opLayer").value = s.opLayer ?? "";
  $("opBreak").checked = !!s.opBreak;
  if (mode === "Debug") {
    $("capture").checked = s.lens != null;
    $("lens").value = s.lens ?? 1;
  }
  for (const k of ["entropy", "prob", "norm"]) $(k).value = s[k] ?? "";
  $("breaks").open = [
    s.layer,
    s.token,
    s.norm,
    s.entropy,
    s.prob,
    s.opLayer,
  ].some((x) => x != null);
}
function controls() {
  const paused = d.state === "paused",
    debug = mode === "Debug";
  busy =
    [
      "starting",
      "running",
      "paused",
      "stopping",
      "loading",
      "unloading",
    ].includes(d.state) && !offline;
  const lock = busy || offline || pending;
  $("state").textContent = offline ? "Offline · " + d.state : d.state;
  $("state").className = offline ? "offline" : d.state;
  $("backend").textContent = d.model?.backend || "";
  $("model").innerHTML =
    icon("box") + esc(d.model?.name || d.model?.file || "Load model");
  $("model").title = d.model
    ? [d.model.description, d.model.device, d.model.path].join(" · ")
    : "Choose a local GGUF";
  $("model").disabled = lock;
  $("open").disabled = busy || pending;
  $("open").innerHTML =
    icon("folder") + (offline ? "Return to live" : "Open trace");
  $("save").disabled = !events.length;
  $("compare").disabled = busy || !events.some((x) => x.kind === "token");
  $("run").innerHTML = icon("play") + (paused && !offline ? "Continue" : "Run");
  $("run").disabled = offline || pending || !d.model || (busy && !paused);
  $("restart").disabled = lock || !d.settings || !d.model;
  $("opLayer").disabled = $("opBreak").disabled = lock || !debug;
  $("operation").disabled =
    !paused ||
    !debug ||
    pending ||
    offline ||
    disconnected ||
    d.settings?.opLayer == null;
  $("operation").title =
    d.settings?.opLayer == null
      ? "Set Ops layer under Breakpoints before running"
      : "Advance to the next captured operation";
  $("pause").disabled = pending || offline || d.state !== "running";
  $("stop").disabled = pending || offline || !(paused || d.state === "running");
  $("layer").disabled = pending || offline || !paused || !debug;
  $("layer").title = debug
    ? "Advance to the next block (F11)"
    : "Layer capture requires Debug mode";
  $("token").disabled = pending || offline || !paused;
  for (const id of [
    ...keys,
    "chat",
    "prompt",
    "debug",
    "profile",
    "first",
    "bpLayer",
    "bpToken",
  ])
    $(id).disabled = lock;
  $("entropy").disabled = $("prob").disabled = lock;
  $("norm").disabled =
    $("capture").disabled =
    $("lens").disabled =
      lock || !debug;
  $("first").disabled = $("bpLayer").disabled = lock || !debug;
  $("debug").classList.toggle("on", debug);
  $("profile").classList.toggle("on", !debug);
  $("modehint").textContent = offline
    ? "Read-only snapshot"
    : debug
      ? d.state === "paused"
        ? "Paused · " + (d.reason || "boundary")
        : "Layer capture adds overhead"
      : "Token boundaries only";
  $("strategy").textContent = +$("temp").value ? "Seeded" : "Greedy";
  $("follow").classList.toggle("on", follow);
  if (disconnected && !offline) {
    $("state").textContent = "Disconnected";
    $("state").className = "failed";
    for (const id of [
      "model",
      "run",
      "pause",
      "stop",
      "restart",
      "layer",
      "token",
    ])
      $(id).disabled = true;
  }
}
$("temp").oninput = controls;
for (const id of ["debug", "profile"])
  $(id).onclick = () => {
    mode = $(id).textContent;
    controls();
  };
async function send(cmd, extra = {}) {
  if (pending || offline || disconnected) return false;
  pending = true;
  $("error").hidden = true;
  controls();
  try {
    if (
      ["run", "restart", "token", "layer", "operation", "continue"].includes(
        cmd,
      )
    ) {
      follow = true;
      folded.clear();
    }
    const res = await fetch("/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cmd, id: d.id, ...extra }),
    });
    const v = await res.json();
    if (v.error) throw Error(v.error);
    if (cmd === "browse") {
      if (v.path) $("path").value = v.path;
      return;
    }
    return true;
  } catch (err) {
    warn(err.message);
  } finally {
    pending = false;
    controls();
  }
}
$("model").onclick = () => {
  $("path").value = d.model?.path || d.files?.[0] || "";
  $("device").options[1].disabled = !d.gpu;
  $("device").options[1].textContent = d.gpu
    ? "Vulkan · " + d.gpu
    : "Vulkan unavailable";
  $("device").options[1].value = "Vulkan";
  $("device").value = d.model?.backend || "CPU";
  $("files").innerHTML = (d.files || [])
    .map((p) => '<option value="' + esc(p) + '"></option>')
    .join("");
  $("unload").disabled = !d.model;
  let m = d.model;
  $("metadata").innerHTML = m
    ? kv({
        "Loaded model": m.description,
        Parameters: m.params.toLocaleString(),
        Layers: m.layers,
        "Context limit": m.context,
        Device: m.device,
        "Load time": fmt(d.load) + " ms",
        Runtime: m.runtime,
        "CPU threads": m.threads,
      })
    : "";
  $("picker").showModal();
};
$("close").onclick = () => $("picker").close();
$("browse").onclick = () => send("browse");
$("load").onclick = () => {
  $("picker").close();
  send("load", { path: $("path").value, backend: $("device").value });
};
$("unload").onclick = () => {
  $("picker").close();
  send("unload");
};
$("run").onclick = () =>
  d.state === "paused"
    ? send("continue")
    : send("run", { settings: settings() });
for (const cmd of ["pause", "layer", "operation", "token", "stop", "restart"])
  $(cmd).onclick = () => send(cmd);
document.onkeydown = (e) => {
  const id = { F5: "run", F10: "token", F11: "layer" }[e.key];
  if (id && !document.querySelector("dialog[open]")) {
    e.preventDefault();
    $(id).click();
  }
};
function inspect(e) {
  $("selection").textContent = e
    ? "#" + e.id + (e.id !== events.length ? " · Snapshot" : "")
    : "";
  const panel = $("inspector");
  if (panel.dataset.event !== d.id + "-" + e?.id) {
    panel.parentElement.scrollTop = 0;
    panel.dataset.event = d.id + "-" + e?.id;
  }
  if (!e) {
    panel.innerHTML = empty(
      "inspect",
      "No event selected",
      "Select a trace event to inspect its tensor or token probabilities.",
    );
    return;
  }
  const a = e.tensor;
  let html =
    '<div class="pad"><div class="line"><strong>' +
    esc(
      a
        ? "Layer " + e.layer + " · " + (a.op || "Block output")
        : e.kind === "token"
          ? "Sampled token"
          : e.step
            ? "Decode"
            : "Prefill",
    ) +
    "</strong><small>" +
    fmt(e.wall) +
    " ms wall</small></div>";
  if (a) {
    html +=
      kv({
        Tensor: a.name,
        Shape: "[" + a.shape.join(", ") + "]",
        "Data type": a.dtype,
        Device: a.device,
        Bytes: a.bytes.toLocaleString(),
        Position: e.last,
      }) + "</div>";
    let max = Math.max(0.000001, ...a.values.map(Math.abs));
    html +=
      '<div class="pad separated"><div class="line"><strong>Activations</strong><small>Last row · first ' +
      a.values.length +
      '</small></div><div class="heat">';
    a.values.forEach((v, i) => {
      let t = Math.sqrt(Math.abs(v) / max);
      html +=
        '<span title="[' +
        i +
        "] " +
        esc(v ?? "Non-finite") +
        '" style="background:' +
        (v == null
          ? "#ff1266"
          : "rgba(" +
            (v < 0 ? "81,156,244" : "251,150,112") +
            "," +
            (0.09 + 0.91 * t) +
            ")") +
        '"></span>';
    });
    html +=
      '</div><div class="line"><small>−' +
      fmt(max, 3) +
      '</small><div class="scale"></div><small>+' +
      fmt(max, 3) +
      "</small></div><small>Hover a cell for its index and value</small></div>";
    html +=
      '<div class="pad separated"><div class="line"><strong>Sample statistics</strong></div>' +
      kv({
        Minimum: fmt(a.min, 5),
        Maximum: fmt(a.max, 5),
        Mean: fmt(a.mean, 5),
        "Std. dev.": fmt(a.std, 5),
        "L2 norm": fmt(a.norm, 5),
        "Non-finite": a.invalid,
      }) +
      "</div>";
    html +=
      '<div class="pad separated"><details><summary>Numerical values</summary><pre>' +
      a.values.map((v, i) => "[" + i + "] " + fmt(v, 7)).join("\n") +
      "</pre></details></div>";
  } else if (e.kind === "token") {
    html +=
      kv({
        Piece: JSON.stringify(e.token.piece),
        "Token ID": e.token.id,
        Logit: fmt(e.token.logit, 5),
        "Raw probability": fmt(e.token.prob * 100, 4) + "%",
        Position: e.pos,
        Sampling: fmt(e.ms) + " ms",
        Entropy: fmt(e.entropy, 3) + " bits",
        "Post-filter P": fmt(e.token.post * 100, 3) + "%",
        Selection: e.forced
          ? "Forced prefix"
          : d.settings.temp
            ? "Seeded"
            : "Greedy",
        "Candidates kept": e.kept ?? "—",
      }) + "</div>";
    html +=
      '<div class="pad separated"><div class="line"><strong>Top candidates</strong><small>Raw softmax</small></div><div class="cand title"><span>Piece</span><span>ID</span><span>Logit</span><span>Prob.</span></div>';
    for (const t of e.top)
      html +=
        '<div class="cand ' +
        (t.id === e.token.id ? "green" : "") +
        '" style="background:linear-gradient(90deg,#40365f66 ' +
        +t.prob * 100 +
        '%,transparent 0)"><span>' +
        piece(t) +
        "</span><span>" +
        esc(t.id) +
        "</span><span>" +
        fmt(t.logit) +
        "</span><span>" +
        fmt(t.prob * 100) +
        "%</span></div>";
    html +=
      '<div class="actions"><button id="showTokens">Inspect sampling</button>' +
      (e.lens ? '<button id="showLens">Logit lens</button>' : "") +
      "</div>";
    html +=
      "<p>Before temperature, top-k and top-p filtering. Green marks the sampled token.</p></div>";
  } else {
    html +=
      kv({
        Position: e.pos + "–" + e.last,
        Backend: d.model.backend,
        "Active time": fmt(e.at) + " ms",
        Mode: d.settings.mode,
      }) +
      "<p>" +
      (d.settings.mode === "Debug"
        ? "Select a layer to inspect its block output."
        : "Layer snapshots are disabled in Profile mode.") +
      "</p></div>";
  }
  if (e.kind === "layer")
    html +=
      '<div class="pad"><button id="pinLayer">' +
      (watches.has(e.layer) ? "Unpin" : "Watch") +
      " layer " +
      esc(e.layer) +
      " norm</button></div>";
  panel.innerHTML = html;
  if ($("pinLayer"))
    $("pinLayer").onclick = () => {
      if (watches.has(e.layer)) watches.delete(e.layer);
      else watches.add(e.layer);
      localStorage.setItem("scope-watches", JSON.stringify([...watches]));
      inspect(e);
      watchValues();
    };
  if ($("showTokens"))
    $("showTokens").onclick = () => window.Scope.go("Tokens");
  if ($("showLens")) $("showLens").onclick = () => window.Scope.go("Lens");
}
function trace() {
  let current = events.at(-1);
  if (current?.kind === "evaluated")
    current = events.findLast(
      (x) => x.kind === "prefill" || x.kind === "decode",
    );
  if (follow) selected = current?.id || 0;
  const e = events[selected - 1];
  $("session").textContent = d.settings
    ? d.id.slice(0, 8) +
      " · " +
      d.settings.mode +
      (d.settings.prefix?.length ? " · replay" : "")
    : "";
  $("follow").classList.toggle("on", follow);
  if (!current) {
    $("tree").innerHTML = d.model
      ? empty(
          "tree",
          busy ? "Preparing context…" : "Ready to trace",
          "Run the prompt to record inference events.",
        )
      : empty(
          "box",
          busy ? "Updating model…" : "Load a local model",
          "Choose a Qwen2 or Qwen2.5 GGUF to begin debugging.",
        );
    if (!busy && !d.model)
      $("tree").firstChild.insertAdjacentHTML(
        "beforeend",
        '<button class="primary" id="choose">Choose GGUF</button>',
      );
    if ($("choose")) $("choose").onclick = () => $("model").click();
    inspect();
    return;
  }
  const groups = [];
  for (const x of events) {
    if (["prefill", "decode"].includes(x.kind)) groups.push({ x, items: [] });
    else if (x.kind === "evaluated") groups.at(-1).ms = x.ms;
    else groups.at(-1).items.push(x);
  }
  let html = "";
  function row(x, label, cls, dur) {
    return (
      '<div data-id="' +
      +x.id +
      '" class="row ' +
      cls +
      (x.id === selected ? " selected" : "") +
      (x === current ? " current" : "") +
      '"><span>' +
      label +
      "</span><span>" +
      esc(x.pos) +
      (x.last > x.pos ? "–" + esc(x.last) : "") +
      "</span><span>" +
      fmt(x.at) +
      " ms</span><span>" +
      fmt(dur) +
      " ms</span></div>"
    );
  }
  for (const { x, items, ms } of groups) {
    const closed =
      folded.has(x.id) ||
      (follow && d.state === "running" && current.step - x.step > 6);
    html += row(
      x,
      '<button data-fold="' +
        +x.id +
        '">' +
        (closed ? "▸" : "▾") +
        "</button>" +
        (x.step ? "Decode " + esc(x.step) : "Prefill") +
        " <small>" +
        esc(x.last - x.pos + 1) +
        " tok</small>",
      "group",
      ms,
    );
    if (!closed)
      for (const y of items) {
        const label =
          y.kind === "operation"
            ? icon("tree") + esc(y.tensor.name)
            : y.kind === "layer"
              ? icon("layers") +
                "Layer " +
                esc(y.layer) +
                " <small>" +
                esc(y.tensor.name) +
                "</small>"
              : icon("step") +
                (y.forced ? "Forced " : "Sample ") +
                piece(y.token) +
                " <small>#" +
                esc(y.token.id) +
                "</small>";
        html += row(
          y,
          label,
          y.kind === "operation"
            ? "operation"
            : y.kind === "layer"
              ? "layer"
              : "token",
          y.ms,
        );
      }
  }
  $("tree").innerHTML = html;
  inspect(e);
  if (follow) $("tree").scrollTop = $("tree").scrollHeight;
}
function select(id, scroll) {
  follow = false;
  selected = id;
  refreshWorkspace();
  if (scroll) folded.clear();
  trace();
  if (scroll)
    document.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
}
$("tree").onclick = (e) => {
  let fold = +e.target.dataset.fold;
  if (fold) {
    folded.has(fold) ? folded.delete(fold) : folded.add(fold);
    follow = false;
    trace();
    return;
  }
  let row = e.target.closest("[data-id]");
  if (row) select(+row.dataset.id);
};
$("follow").onclick = () => {
  follow = !follow;
  if (follow) folded.clear();
  trace();
};
for (const id of ["generated", "timeline"])
  $(id).onclick = (e) => {
    if (e.target.dataset.id) {
      window.Scope.go(
        e.target.classList.contains("projection") ? "Lens" : "Trace",
      );
      select(+e.target.dataset.id, true);
    }
  };
function profile(tokens) {
  const phases = events.filter((x) => x.kind === "evaluated");
  function rate(decode) {
    const list = phases.filter((x) => !!x.step === decode);
    return (
      (list.reduce((a, x) => a + x.last - x.pos + 1, 0) * 1000) /
      list.reduce((a, x) => a + x.ms, 0)
    );
  }
  const last = tokens.at(-1),
    prev = tokens.at(-2);
  const metrics = [
    ["Load", d.load, "ms"],
    ["First token", tokens[0]?.at, "ms"],
    ["Prefill", rate(false), "tok/s"],
    ["Decode", rate(true), "tok/s"],
    ["Last interval", last?.at - prev?.at, "ms"],
    ["Generated", tokens.length, "tok"],
    ["Worker RAM", d.memory.rss ? d.memory.rss / 1048576 : null, "MiB"],
    [
      "GPU 0 · total used",
      d.memory.vram ? d.memory.vram / 1048576 : null,
      "MiB",
    ],
  ];
  $("metrics").innerHTML = metrics
    .map(
      ([k, v, u]) =>
        '<div class="metric">' +
        k +
        "<div><b>" +
        fmt(v, u === "tok" || u === "MiB" ? 0 : 1) +
        "</b>" +
        (Number.isFinite(v) ? u : "N/A") +
        "</div></div>",
    )
    .join("");
  const end = d.settings ? d.active : 0;
  $("times").textContent = d.settings
    ? fmt(end, 1) + " ms active  /  " + fmt(d.elapsed, 1) + " ms elapsed"
    : "";
  let html = "";
  let group;
  for (const x of events) {
    if (["decode", "prefill"].includes(x.kind)) group = x;
    if (!["evaluated", "token"].includes(x.kind)) continue;
    let key = x.kind === "token" ? "token" : x.step ? "decode" : "prefill";
    const begin = Number(x.begin ?? x.at - x.ms);
    if (Number.isFinite(x.projectionBegin) && Number.isFinite(x.projectionMs))
      html +=
        '<div class="bar projection" data-id="' +
        +x.id +
        '" title="Logit lens · ' +
        fmt(x.projectionMs) +
        ' ms" style="left:' +
        (100 * x.projectionBegin) / end +
        "%;width:" +
        (100 * x.projectionMs) / end +
        '%"></div>';
    html +=
      '<div class="bar ' +
      key +
      '" data-id="' +
      (key === "token" ? +x.id : +group.id) +
      '" title="' +
      (key === "token" ? "Sampling" : key) +
      " · " +
      fmt(begin) +
      "–" +
      fmt(begin + Number(x.ms)) +
      ' ms" style="left:' +
      (100 * begin) / end +
      "%;width:" +
      (100 * x.ms) / end +
      '%"></div>';
  }
  for (let i = 0; i <= 10; i++)
    html +=
      '<div class="tick" style="left:' +
      10 * i +
      '%"><small>' +
      (end || !i ? fmt((i * end) / 10, end < 10 ? 1 : 0) + " ms" : "") +
      "</small></div>";
  $("timeline").innerHTML = html;
}
function render(changed) {
  controls();
  watchValues();
  const tokens = events.filter((x) => x.kind === "token");
  if (changed) {
    $("count").textContent = d.input.length || "";
    $("pieces").innerHTML =
      d.input
        .map(
          (t) =>
            '<span class="chip" title="ID ' +
            esc(t.id) +
            '">' +
            piece(t) +
            "</span>",
        )
        .join("") || "Tokenized when you run";
    $("total").textContent = tokens.length + " tokens";
    $("output").textContent = d.output;
    $("generated").innerHTML = tokens
      .map(
        (x) =>
          '<span class="chip" data-id="' +
          +x.id +
          '" title="ID ' +
          esc(x.token.id) +
          '">' +
          piece(x.token) +
          "</span>",
      )
      .join("");
    trace();
  }
  profile(tokens);
  refreshWorkspace();
}
function refreshWorkspace() {
  window.Scope.update({
    d,
    events,
    offline,
    busy,
    selected,
    settings,
    send,
    select,
    warn,
    openRecording,
    compareRuns,
  });
}
function connect() {
  stream?.close();
  stream = new EventSource("/events");
  stream.onerror = () => {
    disconnected = true;
    controls();
  };
  stream.onmessage = ({ data }) => {
    if (offline) return;
    const v = JSON.parse(data);
    disconnected = false;
    const fresh = v.id !== d.id;
    if (fresh) {
      follow = true;
      folded.clear();
      populate(liveDraft?.id === v.id ? liveDraft.form : v.settings);
      liveDraft = null;
    }
    if (v.offset === 0) events = [];
    else if (v.offset !== events.length || fresh) {
      connect();
      return;
    }
    if (v.error && v.error !== d.error) warn(v.error);
    if (v.offset) {
      v.input = d.input;
      v.model = v.lostModel ? null : d.model;
    }
    v.files = v.files || d.files;
    events.push(...v.events);
    d = v;
    render(true);
  };
}
function openRecording(v) {
  if (!offline) liveDraft = { id: d.id, form: settings() };
  stream?.close();
  offline = true;
  d = v;
  events = d.events;
  follow = true;
  folded.clear();
  populate(d.settings);
  render(true);
}
$("save").onclick = () => {
  const url = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify({
          ...d,
          model: d.model || d.lostModel,
          events,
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
};
$("open").onclick = () => {
  if (!offline) {
    $("file").click();
    return;
  }
  offline = false;
  events = [];
  d = {};
  connect();
};
async function readTrace(f) {
  if (!f || f.size > 64 * 1024 * 1024) throw Error("Trace too large");
  const v = JSON.parse(await f.text());
  const validToken = (t) =>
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
$("file").onchange = async () => {
  const f = $("file").files[0];
  if (!f) return;
  try {
    const v = await readTrace(f);
    openRecording(v);
  } catch {
    warn("Invalid or unsupported trace");
    if (offline) $("open").click();
  }
  $("file").value = "";
};
const watches = new Set(
  JSON.parse(localStorage.getItem("scope-watches") || "[]"),
);
function watchValues() {
  $("watches").hidden = !watches.size;
  $("watchList").innerHTML = [...watches]
    .map((layer) => {
      const hits = events.filter(
        (e) => e.kind === "layer" && e.layer === layer,
      );
      const hit = hits.at(-1);
      return (
        '<div class="line"><button data-watch="' +
        Number(layer) +
        '" title="Remove watch">×</button>Layer ' +
        esc(layer) +
        ' · norm <b class="spacer"></b><button data-jump="' +
        Number(hit?.id) +
        '" ' +
        (hit ? "" : "disabled") +
        ' title="Latest captured sample · inspect">' +
        fmt(hit?.tensor.norm, 4) +
        "</button></div>"
      );
    })
    .join("");
}
$("watchList").onclick = (e) => {
  if (e.target.dataset.watch != null) {
    watches.delete(+e.target.dataset.watch);
    localStorage.setItem("scope-watches", JSON.stringify([...watches]));
    watchValues();
    inspect(events[selected - 1]);
  } else if (e.target.dataset.jump) {
    window.Scope.go("Trace");
    select(+e.target.dataset.jump, true);
  }
};
const persisted = localStorage.getItem("scope-form");
if (persisted) {
  try {
    populate({ ...JSON.parse(persisted), prompt: $("prompt").value });
  } catch {}
}
function persist() {
  if (offline || busy) return;
  const { prompt, ...form } = settings();
  localStorage.setItem("scope-form", JSON.stringify(form));
}
document.querySelector("aside").addEventListener("change", persist);
for (const id of ["profile", "debug"]) $(id).addEventListener("click", persist);
connect();
$("compare").onclick = () => $("other").click();
$("dismiss").onclick = () => $("comparison").close();
$("other").onchange = async () => {
  try {
    const f = $("other").files[0];
    compareRuns(await readTrace(f));
  } catch {
    warn("Choose a version 1 trace containing sampled tokens");
  }
  $("other").value = "";
};
function compareRuns(other) {
  try {
    const a = events.filter((x) => x.kind === "token"),
      b = other.events.filter((x) => x.kind === "token");
    if (!a.length || !b.length) throw Error();
    const row = (label, l, r, diff = false) =>
      '<div class="compareRow ' +
      (diff ? "mismatch" : "") +
      '"><div>' +
      esc(label) +
      "</div><span>" +
      esc(l) +
      "</span><span>" +
      esc(r) +
      "</span></div>";
    let html = row("Session", d.id.slice(0, 8), other.id.slice(0, 8));
    const prop = (label, get) => row(label, get(d), get(other));
    html += prop("Model", (v) => v.model.file + " · " + v.model.description);
    html += prop(
      "Execution",
      (v) => v.model.backend + " · " + v.settings.mode + " · " + v.state,
    );
    html += prop("Active", (v) => fmt(v.active) + " ms");
    html += row("First token", fmt(a[0].at) + " ms", fmt(b[0].at) + " ms");
    html += prop(
      "Final process RAM",
      (v) => fmt(v.memory.rss / 1048576, 1) + " MiB",
    );
    html += prop("Generated", (v) => v.output.slice(0, 200));
    if ([d, other].some((v) => v.settings.mode === "Debug"))
      html +=
        "<p>Debug timing includes synchronization and capture overhead.</p>";
    const same =
      d.input.length === other.input.length &&
      d.input.every(
        (t, i) =>
          t.id === other.input[i].id && t.piece === other.input[i].piece,
      );
    if (a.some((t) => t.forced) || b.some((t) => t.forced))
      html +=
        "<p>Forced prefixes follow recorded IDs. Compare raw probabilities to see how the models scored those tokens.</p>";
    if (!same)
      html +=
        '<p class="bad">Input tokens differ. Output positions may have different contexts.</p>';
    let first = 0,
      rows = "";
    const describe = (x) =>
      x
        ? JSON.stringify(x.token.piece) +
          " #" +
          x.token.id +
          " · " +
          fmt(x.token.prob * 100) +
          "%"
        : "—";
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const diff =
        a[i]?.token.id !== b[i]?.token.id ||
        a[i]?.token.piece !== b[i]?.token.piece;
      if (diff && !first) first = i + 1;
      rows += row("Token " + (i + 1), describe(a[i]), describe(b[i]), diff);
    }
    if (
      same &&
      d.model.width === other.model.width &&
      d.model.layers === other.model.layers
    ) {
      const key = (e) => [e.step, e.pos, e.last, e.layer].join("/");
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
        if (!r || l.length !== r.length || l.includes(null) || r.includes(null))
          continue;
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
      if (n)
        html +=
          "<p>Activation sample cosine over " +
          n +
          " aligned blocks before context divergence · mean " +
          fmt(total / n, 5) +
          " · minimum " +
          fmt(min, 5) +
          " at " +
          esc(at) +
          "</p>";
    }
    $("diff").innerHTML =
      html +
      "<p>" +
      (first
        ? "First difference at output token " + first
        : "All recorded outputs match by ID and piece") +
      ". Percentages are raw softmax probabilities.</p>" +
      rows;
    $("comparison").showModal();
  } catch {
    warn("Choose a version 1 trace containing sampled tokens");
  }
  $("other").value = "";
}

import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import { Command } from "cmdk";
import { Pause, Play, RotateCcw, Search, Square } from "lucide-react";
import { Lens, Tokens } from "./predictions";
import { Bench, Performance, History, Explore } from "./analysis";
import { Context, $ } from "./types";

const pages = ["Trace", "Lens", "Tokens", "Performance", "Model", "Bench", "History"];
const host = createRoot($("workspaces"));
let current: Context,
  page = "Trace";
function go(name: string) {
  page = name;
  if (page === "Trace") delete document.body.dataset.panel;
  else document.body.dataset.panel = "open";
  $("workspace").hidden = page === "Trace";
  $("workspace").scrollTop = 0;
  render();
}
function render() {
  if (!current) return;
  const props = { ctx: current, go };
  const Component = (
    { Lens, Tokens, Model: Explore, History, Performance } as Record<
      string,
      typeof Lens
    >
  )[page];
  host.render(
    <>
      {createPortal(<Play size={14} />, $("runIcon"))}
      {createPortal(<Pause size={14} />, $("pauseIcon"))}
      {createPortal(<RotateCcw size={14} />, $("restartIcon"))}
      {createPortal(<Square size={14} />, $("stopIcon"))}
      {pages.map((name, i) => (
        <button
          key={name}
          aria-current={page === name ? "page" : undefined}
          data-page={name}
          title={name + " · Alt+" + (i + 1)}
          onClick={() => go(name)}
        >
          {name}
        </button>
      ))}
      {createPortal(
        <>
          <div hidden={page !== "Bench"}>
            <Bench {...props} />
          </div>
          {Component && <Component {...props} />}
        </>,
        $("workspace"),
      )}
    </>,
  );
}
Object.assign(window, {
  Scope: {
    update(ctx: Context) {
      current = ctx;
      render();
    },
    go,
  },
});
const dialog = $("commands") as HTMLDialogElement;
function Palette() {
  const commands: [string, () => void][] = [
    ...pages.map(
      (name) =>
        ["Workspace · " + name, () => go(name)] as [string, () => void],
    ),
    ...[
      "model",
      "run",
      "pause",
      "layer",
      "token",
      "operation",
      "stop",
      "restart",
      "open",
      "compare",
      "save",
    ].map(
      (id) =>
        [$(id).textContent!.trim(), () => $(id).click()] as [
          string,
          () => void,
        ],
    ),
    [
      "Reset panel sizes",
      () => {
        for (const key of ["left", "right"]) {
          localStorage.removeItem(key);
          document.body.style.removeProperty("--" + key);
        }
      },
    ],
  ];
  return (
    <Command className="pad" label="Commands" loop>
      <div className="line">
        <Search />
        <Command.Input autoFocus placeholder="Search commands and workspaces" />
      </div>
      <Command.List>
        <Command.Empty>No matching commands</Command.Empty>
        {commands.map(([label, run]) => (
          <Command.Item
            key={label}
            value={label}
            onSelect={() => {
              dialog.close();
              run();
            }}
          >
            {label}
          </Command.Item>
        ))}
      </Command.List>
    </Command>
  );
}
const palette = createRoot(dialog);
function showCommands() {
  if (document.querySelector("dialog[open]")) return;
  dialog.showModal();
  palette.render(<Palette />);
}
dialog.onclose = () => palette.render(null);
$("palette").onclick = showCommands;
window.addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]")) return;
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "p") {
    e.preventDefault();
    showCommands();
  } else if (e.altKey && pages[+e.key - 1]) {
    e.preventDefault();
    go(pages[+e.key - 1]);
  }
});
for (const side of ["left", "right"]) {
  const split = $(side + "Split");
  const size = localStorage.getItem(side);
  if (size) document.body.style.setProperty("--" + side, size);
  split.onpointerdown = (e) => split.setPointerCapture(e.pointerId);
  split.onpointermove = (e) => {
    if (!split.hasPointerCapture(e.pointerId)) return;
    const px =
      (side === "left"
        ? e.clientX
        : document.body.clientWidth - e.clientX) + "px";
    document.body.style.setProperty("--" + side, px);
    localStorage.setItem(side, px);
  };
  split.ondblclick = () => {
    document.body.style.removeProperty("--" + side);
    localStorage.removeItem(side);
  };
}

import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import { useEffect, useState, useRef } from "react";
import {
  Workflow,
  ScanLine,
  ChartNoAxesCombined,
  Boxes,
  History as Clock,
  Timer,
  TextCursorInput,
  Command,
} from "lucide-react";
import { Lens, Tokens } from "./predictions";
import { Bench, Performance, History, Explore } from "./analysis";
import { Context, $ } from "./types";

const pages = [
  ["Trace", Workflow],
  ["Lens", ScanLine],
  ["Tokens", TextCursorInput],
  ["Performance", ChartNoAxesCombined],
  ["Model", Boxes],
  ["Bench", Timer],
  ["History", Clock],
] as const;
const host = createRoot($("rail"));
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
      {pages.map(([name, Icon], i) => (
        <button
          key={name}
          className={page === name ? "active" : ""}
          data-page={name}
          title={name + " · Alt+" + (i + 1)}
          onClick={() => go(name)}
        >
          <Icon />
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
  const [q, set] = useState(""),
    [index, focus] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const show = () => {
      set("");
      focus(0);
      dialog.showModal();
      input.current?.focus();
    };
    $("palette").onclick = show;
    window.addEventListener("keydown", (e) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        show();
      }
      if (
        e.altKey &&
        pages[+e.key - 1] &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        go(pages[+e.key - 1][0]);
      }
    });
  }, []);
  const commands: [string, () => void][] = [
    ...pages.map(
      ([name]) =>
        ["Workspace · " + name, () => go(name)] as [string, () => void],
    ),
    ...[
      "model",
      "run",
      "pause",
      "layer",
      "token",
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
  const filtered = commands.filter(([label]) =>
    label.toLowerCase().includes(q.toLowerCase()),
  );
  const pick = (i: number) => {
    if (filtered[i]) {
      dialog.close();
      filtered[i][1]();
    }
  };
  return (
    <div className="pad">
      <div className="line">
        <Command />
        <input
          placeholder="Search commands and workspaces"
          ref={input}
          value={q}
          onChange={(e) => {
            set(e.target.value);
            focus(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") pick(index);
            if (e.key === "ArrowDown")
              focus(Math.min(filtered.length - 1, index + 1));
            if (e.key === "ArrowUp") focus(Math.max(0, index - 1));
          }}
        />
      </div>
      {filtered.map(([label], i) => (
        <button
          key={i}
          className={index === i ? "chosen" : ""}
          onClick={() => pick(i)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
createRoot(dialog).render(<Palette />);
for (const side of ["left", "right"]) {
  const split = $(side + "Split");
  const size = localStorage.getItem(side);
  if (size) document.body.style.setProperty("--" + side, size);
  split.onpointerdown = (e) => split.setPointerCapture(e.pointerId);
  split.onpointermove = (e) => {
    if (!split.hasPointerCapture(e.pointerId)) return;
    const px =
      (side === "left"
        ? e.clientX - $("rail").clientWidth
        : document.body.clientWidth - e.clientX) + "px";
    document.body.style.setProperty("--" + side, px);
    localStorage.setItem(side, px);
  };
  split.ondblclick = () => {
    document.body.style.removeProperty("--" + side);
    localStorage.removeItem(side);
  };
}

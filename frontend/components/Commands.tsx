import { useEffect, useState, useRef } from "react";
import { Command } from "cmdk";
import { Search } from "lucide-react";
import { $ } from "../types";
export const pages = [
  "Trace",
  "Lens",
  "Tokens",
  "Performance",
  "Model",
  "Bench",
  "History",
];
type Props = { go: (name: string) => void };
function Palette({
  go,
  dialog,
}: {
  go: Props["go"];
  dialog: HTMLDialogElement;
}) {
  const commands: [string, () => void][] = [
    ...pages.map(
      (name) => ["Workspace · " + name, () => go(name)] as [string, () => void],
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

export function Commands({ go }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  function show() {
    dialog.current!.showModal();
    setOpen(true);
  }
  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      const id: Record<string, string> = {
        F5: "run",
        F10: "token",
        F11: "layer",
      };
      if (id[e.key]) {
        e.preventDefault();
        $(id[e.key]).click();
      } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        show();
      } else if (e.altKey && pages[+e.key - 1]) {
        e.preventDefault();
        go(pages[+e.key - 1]);
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [go]);
  return (
    <>
      <button id="palette" title="Commands (Ctrl+Shift+P)" onClick={show}>
        Commands
      </button>
      <dialog
        id="commands"
        aria-label="Commands"
        ref={dialog}
        onClose={() => setOpen(false)}
      >
        {open && <Palette go={go} dialog={dialog.current!} />}
      </dialog>
    </>
  );
}

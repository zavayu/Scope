import { Tokens } from "./workspaces/Tokens";
import { Lens } from "./workspaces/Lens";
import { Bench } from "./workspaces/Bench";
import { Performance } from "./workspaces/Performance";
import { History } from "./workspaces/History";
import { Explore } from "./workspaces/Explore";
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import { useCallback, useState } from "react";
import { Context, $ } from "./types";
import { Commands, pages } from "./components/Commands";
import { Toolbar } from "./components/Toolbar";
import { RecordingActions } from "./components/RecordingActions";
import { Comparison } from "./components/Comparison";
import { ExecutionTrace } from "./components/ExecutionTrace";
import { Inspector } from "./components/Inspector";
import { WatchList, useWatches } from "./components/Watches";
import { PerformanceTimeline } from "./components/PerformanceTimeline";
import { SessionOutput } from "./components/SessionOutput";
import { useTraceNavigation, currentFrame } from "./hooks/useTraceNavigation";
import { useDebugger } from "./hooks/useDebugger";

import "./panels";

const workspaces: Record<string, typeof Lens> = {
  Lens,
  Tokens,
  Model: Explore,
  History,
  Performance,
};
function App() {
  const [page, setPage] = useState("Trace");
  const go = useCallback((name: string) => {
    setPage(name);
    if (name === "Trace") delete document.body.dataset.panel;
    else document.body.dataset.panel = "open";
    $("workspace").hidden = name === "Trace";
    $("workspace").scrollTop = 0;
  }, []);
  const nav = useTraceNavigation();
  const session = useDebugger(nav.reset);
  const watches = useWatches();
  const { snapshot: d, pending, disconnected, comparison } = session;
  if (!d)
    return (
      <span id="state">{disconnected ? "Disconnected" : "Connecting"}</span>
    );
  const events = d.events;
  const ctx: Context = {
    d,
    events,
    settings: session.settings,
    select: nav.select,
    selected: nav.selection ?? currentFrame(events)?.id ?? 0,
    busy: session.busy,
    offline: session.offline,
    send: session.send,
    warn: session.warn,
    openRecording: session.openRecording,
    compareRuns: session.compareRuns,
  };
  const tokens = events.filter((e) => e.kind === "token");
  function jump(id: number, target = "Trace") {
    go(target);
    nav.select(id, true);
  }
  const Component = workspaces[page];
  return (
    <>
      <div className="brand">
        <img src="scope.svg" width="24" height="24" alt="" />
        Scope
      </div>
      <div id="workspaces" role="navigation" aria-label="Workspaces">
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
      </div>
      <b className="spacer" />
      <RecordingActions
        ctx={ctx}
        pending={pending}
        returnToLive={session.returnToLive}
      />
      <Commands go={go} />
      <div
        hidden={!session.message}
        id="error"
        role="alert"
        onClick={session.dismiss}
      >
        {session.message} ×
      </div>
      {comparison && (
        <Comparison d={d} other={comparison} close={session.closeComparison} />
      )}
      {createPortal(
        <Toolbar
          mode={session.mode}
          changeMode={session.changeMode}
          ctx={ctx}
          pending={pending}
          disconnected={disconnected}
        />,
        $("toolbar"),
      )}
      {createPortal(
        <>
          <WatchList watches={watches} events={events} jump={jump} />
          <SessionOutput d={d} jump={jump} tokens={tokens} />
        </>,
        $("sessionOutput"),
      )}
      {createPortal(<ExecutionTrace ctx={ctx} nav={nav} />, $("center"))}
      {createPortal(
        <Inspector ctx={ctx} go={go} watches={watches} />,
        $("right"),
      )}
      {createPortal(
        <PerformanceTimeline d={d} tokens={tokens} jump={jump} />,
        $("performance"),
      )}
      {createPortal(
        <>
          <div hidden={page !== "Bench"}>
            <Bench ctx={ctx} go={go} />
          </div>
          {Component && <Component ctx={ctx} go={go} />}
        </>,
        $("workspace"),
      )}
    </>
  );
}
createRoot($("header")).render(<App />);

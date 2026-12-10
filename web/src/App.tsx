import React, { lazy, Suspense, useMemo } from "react";
import { setState, useStore } from "./state/store";
import { LeftSidebar, RightSidebar, TopBar } from "./components/panels";
import { ChatBar } from "./components/ChatBar";
import { ControlView, ConversationView, DecisionsView, DevelopmentView, ExecutionsView, MemoryView, ObjectivesView, SkillsView, TimelineView } from "./components/views";
import Fallback2D from "./cortex/Fallback2D";
import { webglAvailable } from "./cortex/palette";

const Cortex = lazy(() => import("./cortex/Cortex"));

export default function App() {
  const view = useStore((s) => s.view);
  const immersive = useStore((s) => s.immersive);
  const highlight = useStore((s) => s.highlight);
  const gl = useMemo(() => webglAvailable() && !location.search.includes("fallback2d"), []);
  const views: Record<string, React.ReactElement> = {
    conversation: <ConversationView />,
    memory: <MemoryView />,
    decisions: <DecisionsView />,
    objectives: <ObjectivesView />,
    executions: <ExecutionsView />,
    timeline: <TimelineView />,
    development: <DevelopmentView />,
    skills: <SkillsView />,
    control: <ControlView />,
  };
  return (
    <div className={`app ${immersive ? "immersive" : ""}`}>
      <TopBar />
      <main className="main">
        {!immersive && <LeftSidebar />}
        <section className="stage">
          <div className="viewport">
            <div className="cortex-wrap">{gl ? <Suspense fallback={<div className="loading">Initialising Cortex…</div>}><Cortex /></Suspense> : <Fallback2D />}</div>
            {highlight && (
              <div className="hl-banner">
                <span>
                  Highlighting {highlight.nodeIds.length} {highlight.nodeIds.length === 1 ? "record" : "records"} · {highlight.reason}
                </span>
                <button className="btn ghost" onClick={() => setState({ highlight: null })}>
                  Clear
                </button>
              </div>
            )}
            {view !== "cortex" && !immersive && <div className="overlay-view">{views[view]}</div>}
          </div>
          <ChatBar />
        </section>
        {!immersive && <RightSidebar />}
      </main>
    </div>
  );
}

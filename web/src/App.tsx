import React, { lazy, Suspense, useMemo } from "react";
import { setState, useStore } from "./state/store";
import { LeftSidebar, RightSidebar, TopBar } from "./components/panels";
import { ChatBar } from "./components/ChatBar";
import { ErrorBoundary } from "./components/ErrorBoundary";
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
        {!immersive && (
          <ErrorBoundary name="Sidebar">
            <LeftSidebar />
          </ErrorBoundary>
        )}
        <section className="stage">
          <div className="viewport">
            <div className="cortex-wrap">
              <ErrorBoundary name="Cortex">{gl ? <Suspense fallback={<div className="loading">Initialising Cortex…</div>}><Cortex /></Suspense> : <Fallback2D />}</ErrorBoundary>
            </div>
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
            {view !== "cortex" && !immersive && <div className="overlay-view">
                <ErrorBoundary name="This view" resetKey={view}>
                  {views[view]}
                </ErrorBoundary>
              </div>}
          </div>
          <ErrorBoundary name="Conversation">
            <ChatBar />
          </ErrorBoundary>
        </section>
        {!immersive && <RightSidebar />}
      </main>
    </div>
  );
}

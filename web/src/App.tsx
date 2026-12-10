import React, { lazy, Suspense, useMemo } from "react";
import { setState, useStore } from "./state/store";
import { ChatBar, LeftSidebar, RightSidebar, TopBar, ViewTabs } from "./components/panels";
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
      {!immersive && <ViewTabs />}
      <main className="main">
        {!immersive && <LeftSidebar />}
        <section className="stage">
          <div className="cortex-wrap">{gl ? <Suspense fallback={<div className="loading">Initialising Cortex…</div>}><Cortex /></Suspense> : <Fallback2D />}</div>
          {highlight && (
            <div className="hl-banner">
              Highlighting {highlight.nodeIds.length} record(s): {highlight.reason}{" "}
              <button onClick={() => setState({ highlight: null })}>clear</button>
            </div>
          )}
          {view !== "cortex" && !immersive && <div className="overlay-view">{views[view]}</div>}
        </section>
        {!immersive && <RightSidebar />}
      </main>
      <ChatBar />
    </div>
  );
}

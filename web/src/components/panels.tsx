import { useEffect, useRef, useState } from "react";
import { REGION_INFO, type CognitiveEvent, type RegionId } from "../../../shared/cognition";
import { api, refreshStatus, sendMessage, setState, useStore, type View } from "../state/store";
import { TYPE_COLORS } from "../cortex/palette";

const STATE_LABEL: Record<string, string> = {
  idle: "IDLE",
  interpreting: "INTERPRETING",
  reasoning: "REASONING",
  executing: "EXECUTING",
  awaiting_approval: "AWAITING APPROVAL",
  paused: "PAUSED",
};

export function TopBar() {
  const status = useStore((s) => s.status);
  const connected = useStore((s) => s.connected);
  const layout = useStore((s) => s.layout);
  const immersive = useStore((s) => s.immersive);
  const state = status?.state ?? "idle";
  return (
    <header className="topbar">
      <div className="brand">
        <div className="logo" />
        <div>
          <div className="name">ABI</div>
          <div className="sub">Artificial Brain Intelligence</div>
        </div>
      </div>
      <div className={`state-pill s-${state}`} data-testid="runtime-state">
        <span className="dot" />
        {connected ? STATE_LABEL[state] ?? state : "DISCONNECTED"}
      </div>
      <div className="meta">
        <span title="Autonomy level">L{status?.autonomy ?? "–"} autonomy</span>
        <span title={status?.models.status.detail}>
          {status?.models.status.ok ? "●" : "○"} {status?.models.deep ?? "model"}
        </span>
        <span title="Total tokens and estimated cost (all model calls)">
          {((status?.usage.input ?? 0) + (status?.usage.output ?? 0)).toLocaleString()} tok · ${(status?.usage.cost ?? 0).toFixed(3)}
        </span>
        <span>
          {status?.graph.nodeCount ?? 0} nodes · {status?.graph.edgeCount ?? 0} edges
        </span>
      </div>
      <div className="controls">
        <button onClick={() => setState({ layout: layout === "anatomical" ? "network" : "anatomical" })}>{layout === "anatomical" ? "Network view" : "Anatomical view"}</button>
        <button
          onClick={() => {
            setState({ immersive: !immersive });
            if (!immersive) document.documentElement.requestFullscreen?.().catch(() => undefined);
            else if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
          }}
        >
          {immersive ? "Exit immersive" : "Immersive"}
        </button>
        {status?.paused ? (
          <button className="ok" onClick={async () => (await api("/api/control/resume", { method: "POST" }), refreshStatus())}>
            Resume
          </button>
        ) : (
          <button className="danger" data-testid="estop" onClick={async () => (await api("/api/control/stop", { method: "POST" }), refreshStatus())}>
            Emergency stop
          </button>
        )}
      </div>
    </header>
  );
}

const VIEWS: [View, string][] = [
  ["cortex", "Cortex"],
  ["conversation", "Conversation"],
  ["memory", "Memory"],
  ["decisions", "Decisions"],
  ["objectives", "Objectives"],
  ["executions", "Execution"],
  ["timeline", "Time Machine"],
  ["development", "Development"],
  ["skills", "Skills"],
  ["control", "Control Center"],
];
export function ViewTabs() {
  const view = useStore((s) => s.view);
  return (
    <nav className="tabs">
      {VIEWS.map(([v, label]) => (
        <button key={v} className={view === v ? "active" : ""} onClick={() => setState({ view: v })}>
          {label}
        </button>
      ))}
    </nav>
  );
}

interface ObjectiveLite {
  id: string;
  title: string;
  status: string;
  created_at: string;
}
export function LeftSidebar() {
  const [objs, setObjs] = useState<ObjectiveLite[]>([]);
  const lastEvent = useStore((s) => s.events[s.events.length - 1]?.seq);
  useEffect(() => {
    api<ObjectiveLite[]>("/api/objectives").then(setObjs).catch(() => undefined);
  }, [lastEvent]);
  const active = objs.filter((o) => ["running", "awaiting_approval", "interrupted"].includes(o.status));
  const done = objs.filter((o) => !active.includes(o));
  const item = (o: ObjectiveLite) => (
    <li key={o.id} onClick={() => setState({ selection: { kind: "objective", id: o.id } })}>
      <span className={`badge b-${o.status}`}>{o.status.replace("_", " ")}</span>
      <span className="title">{o.title}</span>
    </li>
  );
  return (
    <aside className="sidebar left">
      <h3>Active objectives</h3>
      {active.length ? <ul className="list">{active.map(item)}</ul> : <p className="muted">No active objectives.</p>}
      <h3>Task history</h3>
      {done.length ? <ul className="list">{done.slice(0, 40).map(item)}</ul> : <p className="muted">Nothing yet. Give ABI an objective below.</p>}
      <h3>Conversations</h3>
      <ul className="list">
        <li onClick={() => setState({ view: "conversation" })}>
          <span className="title">Main conversation</span>
        </li>
      </ul>
    </aside>
  );
}

function Approvals() {
  const pending = useStore((s) => s.status?.pendingApprovals ?? 0);
  const [list, setList] = useState<{ id: string; tool: string; input: string; reason: string }[]>([]);
  useEffect(() => {
    api<typeof list>("/api/approvals").then(setList).catch(() => undefined);
  }, [pending]);
  if (!list.length) return null;
  return (
    <section className="card approvals" data-testid="approvals">
      <h3>Authorization required</h3>
      {list.map((a) => (
        <div key={a.id} className="approval">
          <div>
            <b>{a.tool}</b> — {a.reason}
          </div>
          <pre>{a.input.slice(0, 400)}</pre>
          <div className="row">
            <button className="ok" onClick={() => api(`/api/approvals/${a.id}`, { method: "POST", json: { approve: true } }).finally(refreshStatus)}>
              Approve
            </button>
            <button className="danger" onClick={() => api(`/api/approvals/${a.id}`, { method: "POST", json: { approve: false } }).finally(refreshStatus)}>
              Deny
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

export function EventLine({ e }: { e: CognitiveEvent }) {
  return (
    <div className={`event ${/failed|denied|contradiction|stop/.test(e.type) ? "bad" : /passed|completed|learned|granted/.test(e.type) ? "good" : ""}`}>
      <span className="ev-time">{new Date(e.ts).toLocaleTimeString()}</span>
      <span className="ev-region" style={{ color: REGION_INFO[e.region].color }}>
        {REGION_INFO[e.region].name.split(" ")[0]}
      </span>
      <span className="ev-type">{e.type}</span>
      <div className="ev-sum">{e.summary}</div>
    </div>
  );
}

function ActivityFeed() {
  const events = useStore((s) => s.events);
  const state = useStore((s) => s.status?.state);
  return (
    <section className="card feed" data-testid="activity-feed">
      <h3>
        Cognitive activity <span className="muted small">{state === "idle" ? "· idle — no process running" : ""}</span>
      </h3>
      <div className="events">
        {[...events]
          .reverse()
          .filter((e) => e.type !== "runtime.status")
          .slice(0, 60)
          .map((e) => (
            <EventLine key={e.seq} e={e} />
          ))}
        {!events.length && <p className="muted">No events recorded yet.</p>}
      </div>
    </section>
  );
}

function Detail() {
  const sel = useStore((s) => s.selection);
  const isolate = useStore((s) => s.isolate);
  const [data, setData] = useState<any>(null);
  const lastSeq = useStore((s) => s.events[s.events.length - 1]?.seq);
  useEffect(() => {
    if (!sel) return setData(null);
    const url = sel.kind === "region" ? `/api/regions/${sel.id}` : sel.kind === "node" ? `/api/graph/node/${sel.id}` : sel.kind === "decision" ? `/api/decisions/${sel.id}` : `/api/objectives/${sel.id}`;
    api(url).then(setData).catch((e) => setData({ error: (e as Error).message }));
  }, [sel?.kind, sel?.id, sel?.kind === "region" ? lastSeq : 0]);
  if (!sel) return <section className="card muted">Select a region, node, decision or objective to inspect it.</section>;
  if (!data) return <section className="card">Loading…</section>;
  if (data.error) return <section className="card">Error: {data.error}</section>;
  const close = (
    <button className="close" onClick={() => setState({ selection: null, openDecisionId: null })}>
      ×
    </button>
  );
  if (sel.kind === "region") {
    const r = sel.id as RegionId;
    return (
      <section className="card detail" data-testid="region-detail">
        {close}
        <h3 style={{ color: REGION_INFO[r].color }}>{data.name}</h3>
        <p className="muted">{data.summary}</p>
        <div className="row">
          <button onClick={() => setState({ isolate: isolate === r ? null : r })}>{isolate === r ? "Show all regions" : "Isolate region"}</button>
          <button onClick={() => setState({ focusRegion: r })}>Focus camera</button>
        </div>
        <h4>Records ({data.counts.total})</h4>
        <div className="chips">
          {Object.entries(data.counts.byType as Record<string, number>).map(([t, c]) => (
            <span key={t} className="chip" style={{ borderColor: TYPE_COLORS[t] }}>
              {t} {c}
            </span>
          ))}
        </div>
        <ul className="list compact">
          {data.recentNodes.slice(0, 12).map((n: any) => (
            <li key={n.id} onClick={() => setState({ selection: { kind: "node", id: n.id } })}>
              <span className="chip" style={{ borderColor: TYPE_COLORS[n.type] }}>
                {n.type}
              </span>{" "}
              {n.label}
            </li>
          ))}
        </ul>
        <h4>Recent activity</h4>
        {data.recentEvents.length ? data.recentEvents.slice(0, 10).map((e: any) => <div key={e.seq} className="event"><span className="ev-type">{e.type}</span><div className="ev-sum">{e.summary}</div></div>) : <p className="muted">No activity recorded in this region yet.</p>}
      </section>
    );
  }
  if (sel.kind === "node") {
    return (
      <section className="card detail" data-testid="node-detail">
        {close}
        <h3>
          <span className="chip" style={{ borderColor: TYPE_COLORS[data.node.type] }}>
            {data.node.type}
          </span>{" "}
          {data.node.label}
        </h3>
        <p className="muted small">
          {data.node.id} · {REGION_INFO[data.node.region as RegionId].name} · status {data.node.status ?? "–"} · {new Date(data.node.createdAt).toLocaleString()}
        </p>
        {data.record?.table === "decisions" && (
          <button onClick={() => setState({ openDecisionId: data.record.id, selection: { kind: "decision", id: data.record.id } })}>Open in Decision Explorer</button>
        )}
        <h4>Persisted record ({data.node.ref?.table ?? "runtime"})</h4>
        <pre>{JSON.stringify(data.record, null, 1)?.slice(0, 2500)}</pre>
        <h4>Connections ({data.edges.length})</h4>
        <ul className="list compact">
          {data.edges.map((e: any) => {
            const other = data.nodes.find((n: any) => n.id === (e.src === data.node.id ? e.dst : e.src));
            return (
              <li key={e.id} onClick={() => other && setState({ selection: { kind: "node", id: other.id } })}>
                <span className="muted">{e.src === data.node.id ? `—${e.type}→` : `←${e.type}—`}</span> {other?.label ?? "?"} <span className="muted small">w{e.weight.toFixed(1)}</span>
              </li>
            );
          })}
        </ul>
        <h4>Events</h4>
        {data.events.map((e: any) => (
          <div key={e.seq} className="event">
            <span className="ev-type">{e.type}</span>
            <div className="ev-sum">{e.summary}</div>
          </div>
        ))}
      </section>
    );
  }
  if (sel.kind === "decision") return <DecisionDetail d={data} close={close} />;
  return (
    <section className="card detail" data-testid="objective-detail">
      {close}
      <h3>{data.title}</h3>
      <p>
        <span className={`badge b-${data.status}`}>{data.status}</span> <span className="muted small">{data.iterations} reasoning steps · ${Number(data.cost_usd).toFixed(4)}</span>
      </p>
      <div className="row">
        {["running", "awaiting_approval", "interrupted"].includes(data.status) && <button onClick={() => api(`/api/objectives/${data.id}/cancel`, { method: "POST" })}>Cancel</button>}
        {data.status === "interrupted" && <button className="ok" onClick={() => api(`/api/objectives/${data.id}/resume`, { method: "POST" })}>Resume</button>}
        {data.nodeId && <button onClick={() => setState({ selection: { kind: "node", id: data.nodeId } })}>Show in graph</button>}
      </div>
      <h4>Request</h4>
      <p>{data.request}</p>
      {data.interpretation && (
        <>
          <h4>Interpretation</h4>
          <p>{data.interpretation.likely_goal}</p>
          {data.interpretation.assumptions?.length > 0 && <p className="muted small">Assumptions: {data.interpretation.assumptions.join("; ")}</p>}
        </>
      )}
      {data.decisions.map((d: any) => (
        <button key={d.id} onClick={() => setState({ openDecisionId: d.id, selection: { kind: "decision", id: d.id } })}>
          Decision: {d.question}
        </button>
      ))}
      <h4>Execution ({data.invocations.length})</h4>
      {data.invocations.map((i: any) => (
        <details key={i.id} className={`inv s-${i.status}`}>
          <summary>
            {i.tool} — {i.status}
          </summary>
          <pre>{i.input.slice(0, 600)}</pre>
          {i.output && <pre>{i.output.slice(0, 1500)}</pre>}
        </details>
      ))}
      {data.result && (
        <>
          <h4>Result</h4>
          <p className="pre">{data.result}</p>
        </>
      )}
    </section>
  );
}

export function DecisionDetail({ d, close }: { d: any; close?: React.ReactNode }) {
  return (
    <section className="card detail" data-testid="decision-detail">
      {close}
      <h3>Decision Explorer</h3>
      <p>
        <b>{d.question}</b>
      </p>
      {d.objective && <p className="muted small">Objective: {d.objective.title} ({d.objective.status})</p>}
      <h4>Alternatives</h4>
      {d.alternatives.map((a: any) => (
        <div key={a.name} className={`alt ${a.name === d.selected ? "selected" : "rejected"}`}>
          <b>
            {a.name === d.selected ? "✓ selected" : "✗ rejected"} · {a.name}
          </b>
          <div>{a.summary}</div>
          {a.pros?.length > 0 && <div className="small">+ {a.pros.join("; ")}</div>}
          {a.cons?.length > 0 && <div className="small">− {a.cons.join("; ")}</div>}
        </div>
      ))}
      <h4>Rationale (model-generated, concise)</h4>
      <p>{d.rationale}</p>
      {d.criteria?.length > 0 && <p className="small">Criteria: {d.criteria.join(", ")}</p>}
      {d.assumptions?.length > 0 && <p className="small">Assumptions: {d.assumptions.join("; ")}</p>}
      {d.risks?.length > 0 && <p className="small">Risks: {d.risks.join("; ")}</p>}
      <p className="small">Authorization: {d.authorization}</p>
      <h4>Evidence / retrieved memories ({d.evidence.length})</h4>
      <ul className="list compact">
        {d.evidence.map((n: any) => (
          <li key={n.id} onClick={() => setState({ selection: { kind: "node", id: n.id }, highlight: { nodeIds: d.evidence.map((x: any) => x.id), reason: "decision evidence" } })}>
            {n.label}
          </li>
        ))}
      </ul>
      <h4>Execution actions ({d.actions.length})</h4>
      <ul className="list compact">
        {d.actions.map((a: any) => (
          <li key={a.id}>
            {a.tool} — {a.status}
          </li>
        ))}
      </ul>
      <h4>Verification</h4>
      {d.verifications.length ? d.verifications.map((v: any) => <div key={v.seq} className={`event ${v.type.endsWith("passed") ? "good" : "bad"}`}>{v.summary}</div>) : <p className="muted">No verification recorded.</p>}
      <p className="small">Outcome: {d.outcome ?? "pending"}</p>
      <p className="muted small">This shows recorded decisions, evidence and concise rationales — not hidden model chain-of-thought.</p>
    </section>
  );
}

export function RightSidebar() {
  return (
    <aside className="sidebar right">
      <Approvals />
      <Detail />
      <ActivityFeed />
    </aside>
  );
}

export function ChatBar() {
  const [text, setText] = useState("");
  const sending = useStore((s) => s.sending);
  const messages = useStore((s) => s.messages);
  const [open, setOpen] = useState(true);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, open]);
  const submit = () => {
    const t = text.trim();
    if (!t || sending) return;
    setText("");
    void sendMessage(t);
  };
  return (
    <footer className="chatbar">
      {open && (
        <div className="transcript" data-testid="transcript">
          {messages.slice(-6).map((m) => (
            <div key={m.id} className={`msg ${m.role}`}>
              <div className="bubble">{m.content}</div>
            </div>
          ))}
          {sending && <div className="msg assistant"><div className="bubble muted">ABI is working… (see live activity)</div></div>}
          <div ref={endRef} />
        </div>
      )}
      <div className="composer">
        <button className="ghost" onClick={() => setOpen(!open)} title="Toggle transcript">
          {open ? "▾" : "▴"}
        </button>
        <textarea
          data-testid="composer"
          value={text}
          placeholder="ABI에게 자연스럽게 말하세요 — 목표, 질문, 또는 “어떻게 결정했는지 보여줘”"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          rows={1}
        />
        <button className="send" onClick={submit} disabled={sending || !text.trim()}>
          Send
        </button>
      </div>
    </footer>
  );
}

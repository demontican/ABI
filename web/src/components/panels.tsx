import { useEffect, useRef, useState } from "react";
import { REGION_INFO, type CognitiveEvent, type RegionId } from "../../../shared/cognition";
import { api, refreshStatus, sendMessage, setState, useStore, type View } from "../state/store";
import { TYPE_COLORS } from "../cortex/palette";
import { RichReply } from "./RichReply";

const STATE_LABEL: Record<string, string> = {
  idle: "Idle",
  interpreting: "Interpreting",
  reasoning: "Reasoning",
  executing: "Executing",
  awaiting_approval: "Waiting for approval",
  paused: "Paused",
};

const fmt = new Intl.NumberFormat("en-US");

export function TopBar() {
  const status = useStore((s) => s.status);
  const connected = useStore((s) => s.connected);
  const layout = useStore((s) => s.layout);
  const immersive = useStore((s) => s.immersive);
  const state = connected ? status?.state ?? "idle" : "offline";
  const tokens = (status?.usage.input ?? 0) + (status?.usage.output ?? 0);
  return (
    <header className="topbar">
      <div className="brand">
        <svg className="mark" viewBox="0 0 20 20" aria-hidden>
          <circle cx="10" cy="10" r="7.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="10" cy="10" r="2.25" fill="currentColor" />
        </svg>
        <span className="wordmark">ABI</span>
      </div>
      <div className={`status s-${state}`} data-testid="runtime-state" title={state === "idle" ? "No cognitive process is running" : undefined}>
        <span className="dot" />
        {connected ? STATE_LABEL[state] ?? state : "Disconnected"}
      </div>
      <dl className="meta">
        <div>
          <dt>Autonomy</dt>
          <dd>L{status?.autonomy ?? "–"}</dd>
        </div>
        <div title={status?.models.status.detail}>
          <dt>Model</dt>
          <dd className={status?.models.status.ok ? "" : "warn"}>{status?.models.status.ok ? status.models.deep : "not connected"}</dd>
        </div>
        <div>
          <dt>Usage</dt>
          <dd>
            {fmt.format(tokens)} tok · ${(status?.usage.cost ?? 0).toFixed(2)}
          </dd>
        </div>
        <div>
          <dt>Graph</dt>
          <dd>
            {fmt.format(status?.graph.nodeCount ?? 0)} nodes · {fmt.format(status?.graph.edgeCount ?? 0)} edges
          </dd>
        </div>
      </dl>
      <div className="controls">
        <div className="segmented" role="group" aria-label="Cortex layout">
          <button className={layout === "anatomical" ? "on" : ""} onClick={() => setState({ layout: "anatomical" })}>
            Anatomical
          </button>
          <button className={layout === "network" ? "on" : ""} onClick={() => setState({ layout: "network" })}>
            Network
          </button>
        </div>
        <button
          className="btn"
          onClick={() => {
            setState({ immersive: !immersive });
            if (!immersive) document.documentElement.requestFullscreen?.().catch(() => undefined);
            else if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
          }}
        >
          {immersive ? "Exit full screen" : "Full screen"}
        </button>
        {status?.paused ? (
          <button className="btn" onClick={async () => (await api("/api/control/resume", { method: "POST" }), refreshStatus())}>
            Resume
          </button>
        ) : (
          <button className="btn negative" data-testid="estop" onClick={async () => (await api("/api/control/stop", { method: "POST" }), refreshStatus())}>
            Stop all
          </button>
        )}
      </div>
    </header>
  );
}

const NAV: [View, string][] = [
  ["cortex", "Cortex"],
  ["conversation", "Conversation"],
  ["objectives", "Objectives"],
  ["decisions", "Decisions"],
  ["memory", "Memory"],
  ["executions", "Execution history"],
  ["timeline", "Time machine"],
  ["development", "Development"],
  ["skills", "Skills"],
  ["control", "Control center"],
];

interface ObjectiveLite {
  id: string;
  title: string;
  status: string;
  created_at: string;
}

export function LeftSidebar() {
  const view = useStore((s) => s.view);
  const sel = useStore((s) => s.selection);
  const [objs, setObjs] = useState<ObjectiveLite[]>([]);
  const lastEvent = useStore((s) => s.events[s.events.length - 1]?.seq);
  useEffect(() => {
    api<ObjectiveLite[]>("/api/objectives").then(setObjs).catch(() => undefined);
  }, [lastEvent]);
  const active = objs.filter((o) => ["running", "awaiting_approval", "interrupted"].includes(o.status));
  const recent = objs.filter((o) => !active.includes(o)).slice(0, 12);
  const item = (o: ObjectiveLite) => (
    <li key={o.id}>
      <button className={`row ${sel?.kind === "objective" && sel.id === o.id ? "on" : ""}`} onClick={() => setState({ selection: { kind: "objective", id: o.id } })}>
        <span className={`sdot ${o.status}`} aria-label={o.status} />
        <span className="truncate">{o.title}</span>
      </button>
    </li>
  );
  return (
    <aside className="sidebar">
      <nav aria-label="Views">
        <ul className="nav">
          {NAV.map(([v, label]) => (
            <li key={v}>
              <button className={`row ${view === v ? "on" : ""}`} onClick={() => setState({ view: v })}>
                {label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <section>
        <h2 className="section">Active</h2>
        {active.length ? <ul className="nav">{active.map(item)}</ul> : <p className="empty">Nothing running</p>}
      </section>
      <section>
        <h2 className="section">Recent objectives</h2>
        {recent.length ? <ul className="nav">{recent.map(item)}</ul> : <p className="empty">Give ABI an objective below</p>}
      </section>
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
  const resolve = (id: string, approve: boolean) => api(`/api/approvals/${id}`, { method: "POST", json: { approve } }).finally(refreshStatus);
  return (
    <section className="panel approvals" data-testid="approvals">
      <header className="panel-head">
        <h2>Needs your approval</h2>
        <span className="hint">{list.length}</span>
      </header>
      {list.map((a) => (
        <div key={a.id} className="approval">
          <p>
            <b>{a.tool}</b> <span className="secondary">· {a.reason}</span>
          </p>
          <pre>{a.input.slice(0, 400)}</pre>
          <div className="actions">
            <button className="btn primary" onClick={() => resolve(a.id, true)}>
              Approve
            </button>
            <button className="btn" onClick={() => resolve(a.id, false)}>
              Deny
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

const tone = (t: string) => (/failed|denied|contradiction|stop|cancelled/.test(t) ? "negative" : /passed|completed|learned|granted/.test(t) ? "positive" : /permission\.requested/.test(t) ? "warn" : "");

export function EventLine({ e }: { e: CognitiveEvent }) {
  return (
    <li className={`event ${tone(e.type)}`}>
      <div className="event-head">
        <span className="rdot" style={{ background: REGION_INFO[e.region].color }} />
        <span className="event-region">{REGION_INFO[e.region].name.replace(/ (Cortex|Intelligence)$/, "")}</span>
        <span className="event-type">{e.type}</span>
        <time>{new Date(e.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>
      </div>
      <p className="event-sum">{e.summary}</p>
    </li>
  );
}

function ActivityFeed() {
  const events = useStore((s) => s.events);
  const state = useStore((s) => s.status?.state);
  const list = [...events].reverse().filter((e) => e.type !== "runtime.status").slice(0, 80);
  return (
    <section className="panel feed" data-testid="activity-feed">
      <header className="panel-head">
        <h2>Activity</h2>
        <span className="hint">{state === "idle" ? "Idle, nothing running" : STATE_LABEL[state ?? "idle"]}</span>
      </header>
      {list.length ? <ul className="events">{list.map((e) => <EventLine key={e.seq} e={e} />)}</ul> : <p className="empty pad">No events recorded yet</p>}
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
  if (!sel) return <section className="panel inspector-empty"><p className="empty">Select a region, record or decision in the Cortex to inspect it</p></section>;
  if (!data) return <section className="panel"><p className="empty">Loading</p></section>;
  if (data.error) return <section className="panel"><p className="empty">{data.error}</p></section>;
  const close = (
    <button className="close" aria-label="Close" onClick={() => setState({ selection: null, openDecisionId: null })}>
      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.4" /></svg>
    </button>
  );
  if (sel.kind === "region") {
    const r = sel.id as RegionId;
    return (
      <section className="panel detail" data-testid="region-detail">
        {close}
        <h3 style={{ color: REGION_INFO[r].color }}>{data.name}</h3>
        <p className="muted">{data.summary}</p>
        <div className="actions">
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
      <section className="panel detail" data-testid="node-detail">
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
    <section className="panel detail" data-testid="objective-detail">
      {close}
      <h3>{data.title}</h3>
      <p>
        <span className={`badge b-${data.status}`}>{data.status}</span> <span className="muted small">{data.iterations} reasoning steps · ${Number(data.cost_usd).toFixed(4)}</span>
      </p>
      <div className="actions">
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
    <section className="panel detail" data-testid="decision-detail">
      {close}
      <h3>{d.question}</h3>
      {d.objective && <p className="muted small">Objective: {d.objective.title} ({d.objective.status})</p>}
      <h4>Alternatives</h4>
      {d.alternatives.map((a: any) => (
        <div key={a.name} className={`alt ${a.name === d.selected ? "selected" : "rejected"}`}>
          <b>
            {a.name}</b> <span className="small">{a.name === d.selected ? "selected" : "rejected"}</span><b>
          </b>
          <div>{a.summary}</div>
          {a.pros?.length > 0 && <div className="small">+ {a.pros.join("; ")}</div>}
          {a.cons?.length > 0 && <div className="small">− {a.cons.join("; ")}</div>}
        </div>
      ))}
      <h4>Rationale, as recorded by the model</h4>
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
      <p className="muted small">Shows the recorded decision, its evidence and a short rationale. It does not expose hidden model reasoning.</p>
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
  const state = useStore((s) => s.status?.state);
  const [open, setOpen] = useState(true);
  const [tall, setTall] = useState(false);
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
  const recent = messages.slice(-6);
  return (
    <div className="chat">
      {open && recent.length > 0 && (
        <div className={`transcript${tall ? " tall" : ""}`} data-testid="transcript">
          {recent.map((m) => (
            <div key={m.id} className={`msg ${m.role}`}>
              {m.role === "assistant" ? <RichReply text={m.content} /> : <p>{m.content}</p>}
            </div>
          ))}
          {sending && <p className="working">{STATE_LABEL[state ?? "reasoning"] ?? "Working"}, follow along in Activity</p>}
          <div ref={endRef} />
        </div>
      )}
      <div className="composer">
        <textarea
          data-testid="composer"
          value={text}
          placeholder="Message ABI"
          aria-label="Message ABI"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          rows={1}
        />
        {messages.length > 0 && open && (
          <button className="btn ghost expand" onClick={() => setTall(!tall)} aria-label={tall ? "Shrink transcript" : "Expand transcript"}>
            {tall ? "Shrink" : "Expand"}
          </button>
        )}
        {messages.length > 0 && (
          <button className="btn ghost" onClick={() => setOpen(!open)} aria-label="Toggle transcript">
            {open ? "Hide" : "Show"}
          </button>
        )}
        <button className="btn primary" onClick={submit} disabled={sending || !text.trim()}>
          Send
        </button>
      </div>
    </div>
  );
}

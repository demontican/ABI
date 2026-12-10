import { useEffect, useState } from "react";
import type { CognitiveEvent } from "../../../shared/cognition";
import { api, refreshStatus, setState, useStore } from "../state/store";
import { DecisionDetail, EventLine } from "./panels";
import { RichReply } from "./RichReply";

function useApi<T>(url: string, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reload = () => api<T>(url).then(setData).catch((e) => setErr((e as Error).message));
  useEffect(() => {
    void reload();
  }, [url, ...deps]);
  return { data, err, reload };
}

export function ConversationView() {
  const messages = useStore((s) => s.messages);
  return (
    <div className="view">
      <h2>Conversation</h2>
      <div className="transcript full">
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role}`}>
            {m.role === "assistant" ? <RichReply text={m.content} /> : <p>{m.content}</p>}
            {m.attachments?.length ? <p className="muted small">Attached: {m.attachments.map((a) => a.name).join(", ")}</p> : null}
            <p className="muted small">{new Date(m.created_at).toLocaleString()}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MemoryView() {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const lastSeq = useStore((s) => s.events[s.events.length - 1]?.seq);
  const { data, reload } = useApi<{ records: any[]; stats: any[] }>(`/api/memory?${new URLSearchParams({ ...(q ? { q } : {}), ...(kind ? { kind } : {}) })}`, [lastSeq]);
  return (
    <div className="view">
      <h2>Memory</h2>
      <div className="actions">
        <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">all kinds</option>
          {["working", "episodic", "semantic", "procedural", "user", "project", "failure"].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </div>
      <p className="muted small">{data?.stats.map((s) => `${s.kind}/${s.status}: ${s.c}`).join(" · ")}</p>
      <table className="table">
        <thead>
          <tr>
            <th>kind</th>
            <th>content</th>
            <th>source</th>
            <th>used</th>
            <th>created</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {data?.records.map((m) => (
            <tr key={m.id}>
              <td>{m.kind}</td>
              <td>
                {m.content}
                {m.subjectKey && <div className="muted small">key: {m.subjectKey}</div>}
              </td>
              <td className="small">{m.source}</td>
              <td>{m.useCount}</td>
              <td className="small">{new Date(m.createdAt).toLocaleString()}</td>
              <td>
                {m.nodeId && <button onClick={() => setState({ view: "cortex", selection: { kind: "node", id: m.nodeId }, highlight: { nodeIds: [m.nodeId], reason: "memory" } })}>Show</button>}
                <button
                  className="danger"
                  onClick={async () => {
                    if (confirm("Permanently delete this memory (also redacted from history)?")) {
                      await api(`/api/memory/${m.id}`, { method: "DELETE" });
                      reload();
                    }
                  }}
                >
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!data?.records.length && <p className="muted">No memories match.</p>}
    </div>
  );
}

export function DecisionsView() {
  const { data } = useApi<any[]>("/api/decisions");
  const [sel, setSel] = useState<string | null>(null);
  const { data: d } = useApi<any>(sel ? `/api/decisions/${sel}` : "/api/status", [sel]);
  return (
    <div className="view split">
      <div>
        <h2>Decisions</h2>
        <ul className="list">
          {data?.map((x) => (
            <li key={x.id} onClick={() => setSel(x.id)} className={sel === x.id ? "active" : ""}>
              <span className="title">{x.question}</span>
              <span className="muted small"> → {x.selected}</span>
            </li>
          ))}
        </ul>
        {!data?.length && <p className="muted">No decisions recorded yet. ABI records a decision whenever it chooses between real alternatives.</p>}
      </div>
      <div>
        {sel && d?.alternatives && (
          <>
            <button onClick={() => setState({ view: "cortex", openDecisionId: sel, selection: { kind: "decision", id: sel }, focusRegion: "decision" })}>Show branches in 3D Cortex</button>
            <DecisionDetail d={d} />
          </>
        )}
      </div>
    </div>
  );
}

export function ObjectivesView() {
  const lastSeq = useStore((s) => s.events[s.events.length - 1]?.seq);
  const { data } = useApi<any[]>("/api/objectives", [lastSeq]);
  return (
    <div className="view">
      <h2>Objectives</h2>
      <table className="table">
        <thead>
          <tr>
            <th>status</th>
            <th>title</th>
            <th>steps</th>
            <th>cost</th>
            <th>created</th>
          </tr>
        </thead>
        <tbody>
          {data?.map((o) => (
            <tr key={o.id} onClick={() => setState({ selection: { kind: "objective", id: o.id } })} className="click">
              <td>
                <span className={`badge b-${o.status}`}>{o.status}</span>
              </td>
              <td>{o.title}</td>
              <td>{o.iterations}</td>
              <td>${Number(o.cost_usd).toFixed(4)}</td>
              <td className="small">{new Date(o.created_at).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ExecutionsView() {
  const lastSeq = useStore((s) => s.events[s.events.length - 1]?.seq);
  const { data } = useApi<any[]>("/api/executions", [lastSeq]);
  return (
    <div className="view">
      <h2>Execution history</h2>
      <table className="table">
        <thead>
          <tr>
            <th>tool</th>
            <th>status</th>
            <th>risk</th>
            <th>policy</th>
            <th>input</th>
            <th>started</th>
          </tr>
        </thead>
        <tbody>
          {data?.map((i) => (
            <tr key={i.id} className={`s-${i.status}`}>
              <td>{i.tool}</td>
              <td>{i.status}</td>
              <td>{i.risk}</td>
              <td>{i.decision}</td>
              <td className="small mono">{i.input}</td>
              <td className="small">{new Date(i.started_at).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TimelineView() {
  const [objective, setObjective] = useState("");
  const { data: objs } = useApi<any[]>("/api/objectives");
  const { data } = useApi<CognitiveEvent[]>(objective ? `/api/events?objectiveId=${objective}&limit=2000` : "/api/events?limit=300", [objective]);
  return (
    <div className="view">
      <h2>Time machine</h2>
      <p className="muted">
        Phase 1 provides the persisted, ordered, versioned event log below (filterable per objective). Interactive replay of graph state, scrubbing and snapshot comparison are scheduled for Phase 3 —
        replay will never re-execute tools.
      </p>
      <select value={objective} onChange={(e) => setObjective(e.target.value)}>
        <option value="">All recent events</option>
        {objs?.map((o) => (
          <option key={o.id} value={o.id}>
            {o.title}
          </option>
        ))}
      </select>
      <ul className="events">
        {data?.map((e) => (
          <EventLine key={e.seq} e={e} />
        ))}
      </ul>
    </div>
  );
}

export function DevelopmentView() {
  const status = useStore((s) => s.status);
  const { data: objs } = useApi<any[]>("/api/objectives");
  const { data: execs } = useApi<any[]>("/api/executions");
  const completed = objs?.filter((o) => o.status === "completed").length ?? 0;
  const finished = objs?.filter((o) => ["completed", "failed", "cancelled"].includes(o.status)).length ?? 0;
  const failedTools = execs?.filter((e) => e.status === "failed").length ?? 0;
  const denied = execs?.filter((e) => e.status === "denied").length ?? 0;
  return (
    <div className="view">
      <h2>Development</h2>
      <p className="muted">
        Only directly measured counts are shown. Comparative metrics (decision quality, retrieval accuracy, prompt sensitivity, version comparison) require the Phase 3 evaluation harness and are not
        estimated here. Graph size is not a measure of intelligence.
      </p>
      <div className="stats">
        <div className="stat">
          <b>{completed}</b>/{finished}
          <span>objectives completed / finished</span>
        </div>
        <div className="stat">
          <b>{execs?.length ?? 0}</b>
          <span>tool invocations (last 200)</span>
        </div>
        <div className="stat">
          <b>{failedTools}</b>
          <span>failed tool calls</span>
        </div>
        <div className="stat">
          <b>{denied}</b>
          <span>policy/user denials</span>
        </div>
        <div className="stat">
          <b>{status?.usage.calls ?? 0}</b>
          <span>model calls · ${(status?.usage.cost ?? 0).toFixed(3)}</span>
        </div>
      </div>
    </div>
  );
}

export function SkillsView() {
  const { data: skills, reload } = useApi<any[]>("/api/skills");
  const { data } = useApi<any>("/api/memory?kind=procedural");
  const toggle = async (name: string, enabled: boolean) => {
    await api(`/api/skills/${encodeURIComponent(name)}`, { method: "POST", json: { enabled } });
    void reload();
  };
  return (
    <div className="view">
      <h2>Skills</h2>
      <p className="muted">
        Installed skills are procedures ABI follows when Intent Intelligence decides one applies (for example “teach me …” starts the Socratic tutor). Skills are instructions only: they never add tools or
        change permissions. Add one by putting its folder (with SKILL.md) in the skills folder and restarting ABI.
      </p>
      <div data-testid="skills-list">
        {skills?.map((s: any) => (
          <div key={s.name} className={`skill-card${s.enabled ? "" : " off"}`}>
            <header>
              <h3>{s.name}</h3>
              <button onClick={() => toggle(s.name, !s.enabled)}>{s.enabled ? "Turn off" : "Turn on"}</button>
            </header>
            <p>{s.description}</p>
            <dl>
              <dt>Source</dt>
              <dd>{s.source}</dd>
              <dt>License</dt>
              <dd>{s.license ?? "unknown"}</dd>
              <dt>Used</dt>
              <dd>{s.uses} times</dd>
              <dt>sha256</dt>
              <dd className="mono small">{String(s.sha256).slice(0, 16)}…</dd>
            </dl>
          </div>
        ))}
        {skills && !skills.length && <p className="muted">No skills installed.</p>}
      </div>
      <h2 style={{ marginTop: 28 }}>Learned procedures</h2>
      <p className="muted">Procedural lessons ABI recorded from its own work. They are memories, not yet validated skills.</p>
      <ul className="list">
        {data?.records.map((m: any) => (
          <li key={m.id}>
            <span className="title">{m.content}</span>
          </li>
        ))}
      </ul>
      {!data?.records.length && <p className="muted">No procedural lessons yet.</p>}
    </div>
  );
}

export function ControlView() {
  const status = useStore((s) => s.status);
  const { data } = useApi<any>("/api/tools");
  const setLevel = async (level: number) => {
    await api("/api/control/autonomy", { method: "POST", json: { level } });
    refreshStatus();
  };
  return (
    <div className="view">
      <h2>Control center</h2>
      <div className="actions">
        {[1, 2, 3, 4].map((l) => (
          <button key={l} className={status?.autonomy === l ? "active" : ""} onClick={() => setLevel(l)}>
            L{l} {["Advisory", "Supervised", "Bounded autonomous", "Delegated"][l - 1]}
          </button>
        ))}
      </div>
      <p className="muted small">
        Workspace: <code>{status?.workspace}</code> · shell {data?.allowShell ? "enabled" : "disabled"} · network allowlist: {data?.networkAllowlist?.join(", ") || "none"}
      </p>
      <p className="muted small">Model: {status?.models.status.detail}</p>
      <h3>Registered tools</h3>
      <table className="table">
        <thead>
          <tr>
            <th>tool</th>
            <th>risk</th>
            <th>capabilities</th>
            <th>side effects</th>
            <th>input schema</th>
          </tr>
        </thead>
        <tbody>
          {data?.tools.map((t: any) => (
            <tr key={t.name}>
              <td>
                <b>{t.name}</b>
                <div className="muted small">{t.description}</div>
              </td>
              <td>{t.risk}</td>
              <td className="small">{t.capabilities.join(", ")}</td>
              <td className="small">{t.sideEffects}</td>
              <td className="small mono">{Object.keys(t.inputSchema.properties ?? {}).join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

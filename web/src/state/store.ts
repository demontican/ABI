import { useSyncExternalStore } from "react";
import type { CognitiveEvent, CortexDirective, GraphEdgeDTO, GraphNodeDTO, RegionId, RuntimeState } from "../../../shared/cognition";
import { REGIONS } from "../../../shared/cognition";

export type View = "cortex" | "conversation" | "memory" | "decisions" | "objectives" | "executions" | "timeline" | "development" | "skills" | "control";

export interface Status {
  state: RuntimeState;
  paused: boolean;
  autonomy: number;
  models: { deep: string; fast: string; provider: string; status: { ok: boolean; detail: string } };
  workspace: string;
  usage: { input: number; output: number; cost: number; calls: number };
  pendingApprovals: number;
  graph: { nodeCount: number; edgeCount: number; regions: Record<RegionId, { total: number; byType: Record<string, number> }> };
}

export interface AttachmentInfo {
  id: string;
  name: string;
  kind: "image" | "pdf" | "text";
  mime: string;
  bytes: number;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  objective_id: string | null;
  created_at: string;
  attachments?: AttachmentInfo[];
}

/** Upload one file (raw bytes; the server checks the type from the content). */
export async function uploadFile(file: File): Promise<AttachmentInfo> {
  const res = await fetch(`/api/uploads?name=${encodeURIComponent(file.name || "pasted")}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? res.statusText);
  return data as AttachmentInfo;
}

export interface Selection {
  kind: "region" | "node" | "decision" | "objective";
  id: string;
}

export interface AppState {
  connected: boolean;
  status: Status | null;
  events: CognitiveEvent[];
  /** event seq → time received (ms) for animation; activation is derived from these */
  lastEventAt: number;
  messages: Message[];
  sending: boolean;
  graph: { nodes: GraphNodeDTO[]; edges: GraphEdgeDTO[] };
  selection: Selection | null;
  highlight: { nodeIds: string[]; reason: string } | null;
  focusRegion: RegionId | null;
  isolate: RegionId | null;
  layout: "anatomical" | "network";
  view: View;
  immersive: boolean;
  openDecisionId: string | null;
}

const state: AppState = {
  connected: false,
  status: null,
  events: [],
  lastEventAt: 0,
  messages: [],
  sending: false,
  graph: { nodes: [], edges: [] },
  selection: null,
  highlight: null,
  focusRegion: null,
  isolate: null,
  layout: "anatomical",
  view: "cortex",
  immersive: false,
  openDecisionId: null,
};

let snapshot = { ...state };
const listeners = new Set<() => void>();
export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const p = typeof patch === "function" ? patch(snapshot) : patch;
  snapshot = { ...snapshot, ...p };
  listeners.forEach((l) => l());
}
export const getState = () => snapshot;
export function useStore<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => sel(snapshot),
  );
}

/** Non-React event channel for the 3D renderer (avoids re-rendering on every event). */
type EventListener = (e: CognitiveEvent) => void;
const eventListeners = new Set<EventListener>();
export const onCognitiveEvent = (l: EventListener) => {
  eventListeners.add(l);
  return () => eventListeners.delete(l);
};

export async function api<T = unknown>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.json !== undefined ? { "content-type": "application/json" } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? res.statusText);
  return data as T;
}

export async function refreshStatus() {
  try {
    setState({ status: await api<Status>("/api/status") });
  } catch {
    /* offline */
  }
}
export async function refreshMessages() {
  setState({ messages: await api<Message[]>("/api/messages?limit=200") });
}

let graphTimer: ReturnType<typeof setTimeout> | null = null;
/** Batched graph refresh: at most every 400ms regardless of event rate. */
export function scheduleGraphRefresh(delay = 400) {
  if (graphTimer) return;
  graphTimer = setTimeout(async () => {
    graphTimer = null;
    try {
      setState({ graph: await api("/api/graph?limit=800") });
      void refreshStatus();
    } catch {
      /* ignore */
    }
  }, delay);
}

export function applyDirective(d: CortexDirective) {
  switch (d.action) {
    case "focus_region":
      setState({ focusRegion: d.region, selection: { kind: "region", id: d.region }, view: "cortex" });
      break;
    case "highlight_nodes":
      setState({ highlight: { nodeIds: d.nodeIds, reason: d.reason }, view: "cortex" });
      break;
    case "open_decision":
      setState({ openDecisionId: d.decisionId, selection: { kind: "decision", id: d.decisionId }, focusRegion: "decision", view: "cortex" });
      break;
    case "open_view":
      setState({ view: d.view as View });
      break;
    case "reset_view":
      setState({ focusRegion: null, isolate: null, highlight: null, openDecisionId: null, selection: null });
      break;
  }
}

let ws: WebSocket | null = null;
let lastSeq = 0;
export function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = async () => {
    setState({ connected: true });
    // Catch up on anything missed while disconnected (ordered by seq).
    const missed = await api<CognitiveEvent[]>(lastSeq ? `/api/events?after=${lastSeq}` : "/api/events?limit=150");
    for (const e of missed) ingest(e, !lastSeq);
    refreshStatus();
    refreshMessages();
    scheduleGraphRefresh(0);
  };
  ws.onmessage = (m) => ingest(JSON.parse(m.data) as CognitiveEvent, false);
  ws.onclose = () => {
    setState({ connected: false });
    setTimeout(connect, 1500);
  };
}

function ingest(e: CognitiveEvent, historical: boolean) {
  if (e.seq <= lastSeq) return;
  lastSeq = e.seq;
  setState((s) => ({ events: [...s.events.slice(-299), e], lastEventAt: historical ? s.lastEventAt : performance.now() }));
  if (!historical) eventListeners.forEach((l) => l(e));
  if (e.type === "runtime.status") setState((s) => (s.status ? { status: { ...s.status, state: (e.data as { state: RuntimeState }).state } } : {}));
  if (e.type === "cortex.directive" && !historical) applyDirective((e.data as { directive: CortexDirective }).directive);
  if (e.nodeIds.length) scheduleGraphRefresh();
  if (!historical && /^(objective|permission|response|control|runtime)/.test(e.type)) {
    refreshStatus();
    if (e.type === "response.delivered" || e.type.startsWith("objective.")) refreshMessages();
  }
}

export async function sendMessage(text: string, attachments: AttachmentInfo[] = []) {
  setState((s) => ({
    sending: true,
    messages: [...s.messages, { id: `local-${Date.now()}`, role: "user", content: text, objective_id: null, created_at: new Date().toISOString(), attachments }],
  }));
  try {
    await api("/api/messages", { method: "POST", json: { text, attachments: attachments.map((a) => a.id) } });
  } catch (e) {
    setState((s) => ({ messages: [...s.messages, { id: `err-${Date.now()}`, role: "assistant", content: `⚠️ ${(e as Error).message}`, objective_id: null, created_at: new Date().toISOString() }] }));
  } finally {
    setState({ sending: false });
    refreshMessages();
  }
}

export const regionIndex = (r: RegionId) => REGIONS.indexOf(r);

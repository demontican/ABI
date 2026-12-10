import type { DB } from "../db.js";
import { newId, now } from "../db.js";
import {
  CognitiveEventSchema,
  EVENT_SCHEMA_VERSION,
  type CognitiveEvent,
  type EventType,
  type RegionId,
} from "../../shared/cognition.js";

export type EventInput = {
  type: EventType;
  region: RegionId;
  from?: RegionId;
  objectiveId?: string | null;
  nodeIds?: string[];
  summary: string;
  data?: Record<string, unknown>;
};

type Listener = (e: CognitiveEvent) => void;

interface EventRow {
  seq: number;
  id: string;
  v: number;
  type: EventType;
  ts: string;
  region: RegionId;
  from_region: RegionId | null;
  objective_id: string | null;
  node_ids: string;
  summary: string;
  data: string | null;
}

const rowToEvent = (r: EventRow): CognitiveEvent => ({
  id: r.id,
  seq: r.seq,
  v: r.v as typeof EVENT_SCHEMA_VERSION,
  type: r.type,
  ts: r.ts,
  region: r.region,
  ...(r.from_region ? { from: r.from_region } : {}),
  objectiveId: r.objective_id,
  nodeIds: JSON.parse(r.node_ids),
  summary: r.summary,
  ...(r.data ? { data: JSON.parse(r.data) } : {}),
});

/**
 * Cognitive event bus. Every event is schema-validated, persisted (ordered by seq)
 * and only then broadcast. Visualization subscribes; it is never authoritative.
 */
export class EventBus {
  private listeners = new Set<Listener>();
  private insert;

  constructor(private db: DB) {
    this.insert = db.prepare(
      `INSERT INTO events (id, v, type, ts, region, from_region, objective_id, node_ids, summary, data)
       VALUES (@id, @v, @type, @ts, @region, @from_region, @objective_id, @node_ids, @summary, @data)`,
    );
  }

  emit(input: EventInput): CognitiveEvent {
    const draft = {
      id: newId("ev"),
      seq: 0,
      v: EVENT_SCHEMA_VERSION,
      type: input.type,
      ts: now(),
      region: input.region,
      ...(input.from ? { from: input.from } : {}),
      objectiveId: input.objectiveId ?? null,
      nodeIds: input.nodeIds ?? [],
      summary: input.summary.slice(0, 500),
      ...(input.data ? { data: input.data } : {}),
    };
    CognitiveEventSchema.parse(draft);
    const info = this.insert.run({
      id: draft.id,
      v: draft.v,
      type: draft.type,
      ts: draft.ts,
      region: draft.region,
      from_region: input.from ?? null,
      objective_id: draft.objectiveId,
      node_ids: JSON.stringify(draft.nodeIds),
      summary: draft.summary,
      data: input.data ? JSON.stringify(input.data) : null,
    });
    const event = { ...draft, seq: Number(info.lastInsertRowid) } as CognitiveEvent;
    for (const l of this.listeners) {
      try {
        l(event);
      } catch {
        /* a broken subscriber must never break cognition */
      }
    }
    return event;
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  list(opts: { afterSeq?: number; objectiveId?: string; limit?: number; types?: EventType[] } = {}): CognitiveEvent[] {
    const where: string[] = ["seq > ?"];
    const args: unknown[] = [opts.afterSeq ?? 0];
    if (opts.objectiveId) {
      where.push("objective_id = ?");
      args.push(opts.objectiveId);
    }
    if (opts.types?.length) {
      where.push(`type IN (${opts.types.map(() => "?").join(",")})`);
      args.push(...opts.types);
    }
    const rows = this.db
      .prepare(`SELECT * FROM events WHERE ${where.join(" AND ")} ORDER BY seq ASC LIMIT ?`)
      .all(...args, Math.min(opts.limit ?? 500, 5000)) as EventRow[];
    return rows.map(rowToEvent);
  }

  recent(limit = 100): CognitiveEvent[] {
    const rows = this.db.prepare("SELECT * FROM events ORDER BY seq DESC LIMIT ?").all(limit) as EventRow[];
    return rows.reverse().map(rowToEvent);
  }

  /** Privacy: strip a deleted record's content from historical event summaries/data. */
  redactNodeReferences(nodeId: string) {
    const rows = this.db.prepare("SELECT seq, node_ids FROM events WHERE node_ids LIKE ?").all(`%${nodeId}%`) as {
      seq: number;
      node_ids: string;
    }[];
    const upd = this.db.prepare("UPDATE events SET summary = '[redacted: deleted record]', data = NULL WHERE seq = ?");
    for (const r of rows) if ((JSON.parse(r.node_ids) as string[]).includes(nodeId)) upd.run(r.seq);
  }
}

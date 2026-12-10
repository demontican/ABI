import crypto from "node:crypto";
import type { DB } from "../db.js";
import { newId, now } from "../db.js";
import type { EventBus } from "../events/bus.js";
import type { CognitiveGraph } from "../graph/graph.js";

export const MEMORY_KINDS = ["working", "episodic", "semantic", "procedural", "user", "project", "failure"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export type Privacy = "normal" | "sensitive" | "secret";

export interface MemoryRecord {
  id: string;
  kind: MemoryKind;
  content: string;
  subjectKey: string | null;
  source: string;
  provenance: unknown;
  confidence: string | null;
  privacy: Privacy;
  relevance: number;
  useCount: number;
  status: "active" | "superseded" | "archived" | "deleted";
  supersededBy: string | null;
  objectiveId: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  nodeId: string | null;
}

interface Row {
  id: string;
  kind: MemoryKind;
  content: string;
  subject_key: string | null;
  content_hash: string;
  source: string;
  provenance: string | null;
  confidence: string | null;
  privacy: Privacy;
  relevance: number;
  use_count: number;
  status: MemoryRecord["status"];
  superseded_by: string | null;
  objective_id: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
}

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const hash = (s: string) => crypto.createHash("sha256").update(normalize(s)).digest("hex");

/** Secrets must never be persisted in memory. Deterministic, conservative patterns. */
const SECRET_PATTERNS = [
  /sk-ant-[a-z0-9_-]{10,}/i,
  /sk-[a-z0-9]{20,}/i,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /ghp_[A-Za-z0-9]{20,}/,
  /xox[baprs]-[A-Za-z0-9-]{10,}/,
];
export const containsSecret = (s: string) => SECRET_PATTERNS.some((p) => p.test(s));

/** FTS5 query from free text: quoted tokens OR-ed, safe against FTS syntax injection. */
function ftsQuery(text: string): string | null {
  const toks = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((t) => t.length >= 2 && !STOP.has(t))
    .slice(0, 24);
  if (!toks.length) return null;
  return [...new Set(toks)].map((t) => `"${t.replace(/"/g, "")}"*`).join(" OR ");
}
const STOP = new Set(
  "the a an and or but of to in on for with is are was were be been it this that these those i you me my your we our please can could would should do does did what how why when where who which".split(
    " ",
  ),
);

export class MemoryCortex {
  constructor(
    private db: DB,
    private graph: CognitiveGraph,
    private bus: EventBus,
  ) {}

  private toRecord(r: Row): MemoryRecord {
    return {
      id: r.id,
      kind: r.kind,
      content: r.content,
      subjectKey: r.subject_key,
      source: r.source,
      provenance: r.provenance ? JSON.parse(r.provenance) : null,
      confidence: r.confidence,
      privacy: r.privacy,
      relevance: r.relevance,
      useCount: r.use_count,
      status: r.status,
      supersededBy: r.superseded_by,
      objectiveId: r.objective_id,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      lastUsedAt: r.last_used_at,
      nodeId: this.graph.findByRef("memories", r.id),
    };
  }

  get(id: string): MemoryRecord | null {
    const r = this.db.prepare("SELECT * FROM memories WHERE id = ?").get(id) as Row | undefined;
    return r ? this.toRecord(r) : null;
  }

  /**
   * Store a memory with deduplication and contradiction handling.
   * - exact duplicate (normalized hash, same kind, active) → reinforce existing, no new node
   * - same subjectKey with different content → new record supersedes old (contradiction event)
   */
  remember(p: {
    kind: MemoryKind;
    content: string;
    source: string;
    subjectKey?: string | null;
    provenance?: unknown;
    confidence?: string | null;
    privacy?: Privacy;
    objectiveId?: string | null;
    ttlDays?: number;
    relatedNodeIds?: string[];
  }): { record: MemoryRecord; created: boolean; superseded?: MemoryRecord } {
    const content = p.content.trim().slice(0, 4000);
    if (!content) throw new Error("empty memory");
    if (containsSecret(content)) throw new Error("refused: memory content looks like a credential/secret");
    const h = hash(content);
    const dup = this.db
      .prepare("SELECT * FROM memories WHERE content_hash = ? AND kind = ? AND status = 'active'")
      .get(h, p.kind) as Row | undefined;
    if (dup) {
      this.db.prepare("UPDATE memories SET relevance = MIN(10, relevance + 0.5), updated_at = ? WHERE id = ?").run(now(), dup.id);
      const rec = this.get(dup.id)!;
      if (rec.nodeId) this.graph.touchNode(rec.nodeId, 0.2);
      this.bus.emit({
        type: "memory.updated",
        region: "memory",
        objectiveId: p.objectiveId,
        nodeIds: rec.nodeId ? [rec.nodeId] : [],
        summary: `Reinforced existing ${p.kind} memory (duplicate not stored)`,
        data: { memoryId: rec.id, dedup: true },
      });
      return { record: rec, created: false };
    }

    const subjectKey = p.subjectKey ? normalize(p.subjectKey) : null;
    const id = newId("mem");
    const t = now();
    const expires = p.ttlDays ? new Date(Date.now() + p.ttlDays * 86400_000).toISOString() : p.kind === "working" ? new Date(Date.now() + 2 * 86400_000).toISOString() : null;

    let superseded: MemoryRecord | undefined;
    const txn = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO memories (id, kind, content, subject_key, content_hash, source, provenance, confidence, privacy, objective_id, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, p.kind, content, subjectKey, h, p.source, p.provenance ? JSON.stringify(p.provenance) : null, p.confidence ?? null, p.privacy ?? "normal", p.objectiveId ?? null, expires, t, t);
      this.db.prepare("INSERT INTO memories_fts (content, memory_id) VALUES (?, ?)").run(content, id);
      if (subjectKey) {
        const old = this.db
          .prepare("SELECT * FROM memories WHERE subject_key = ? AND status = 'active' AND id != ?")
          .all(subjectKey, id) as Row[];
        for (const o of old) {
          this.db.prepare("UPDATE memories SET status = 'superseded', superseded_by = ?, updated_at = ? WHERE id = ?").run(id, t, o.id);
          superseded = this.toRecord(o);
        }
      }
    });
    txn();

    const nodeId = this.graph.addNode({
      type: p.kind === "failure" ? "failure" : p.kind === "semantic" ? "fact" : "memory",
      region: p.kind === "failure" ? "learning" : "memory",
      label: p.privacy === "secret" ? `[${p.kind} memory]` : content.slice(0, 120),
      status: p.kind,
      ref: { table: "memories", id },
    });
    for (const rel of p.relatedNodeIds ?? []) this.graph.connect(nodeId, rel, "derived_from");

    if (superseded?.nodeId) {
      this.graph.connect(nodeId, superseded.nodeId, "supersedes", { evidence: "same subject, newer statement" });
      this.graph.connect(nodeId, superseded.nodeId, "contradicts");
      this.graph.updateNode(superseded.nodeId, { status: "superseded", archived: true });
      this.bus.emit({
        type: "memory.contradiction",
        region: "memory",
        objectiveId: p.objectiveId,
        nodeIds: [nodeId, superseded.nodeId],
        summary: `New ${p.kind} memory supersedes an older conflicting one on "${subjectKey}"`,
        data: { newId: id, oldId: superseded.id },
      });
    }
    this.bus.emit({
      type: "memory.created",
      region: p.kind === "failure" ? "learning" : "memory",
      from: "executive",
      objectiveId: p.objectiveId,
      nodeIds: [nodeId],
      summary: `Stored ${p.kind} memory: ${p.privacy === "secret" ? "[private]" : content.slice(0, 100)}`,
      data: { memoryId: id, kind: p.kind },
    });
    return { record: this.get(id)!, created: true, superseded };
  }

  /**
   * Retrieval: FTS5 BM25 ranking blended with relevance & recency; always includes
   * active user-preference memories (small, high-value set). Marks retrieved memories as used.
   */
  retrieve(query: string, opts: { limit?: number; kinds?: MemoryKind[]; objectiveId?: string | null; emit?: boolean } = {}): MemoryRecord[] {
    this.expire();
    const limit = opts.limit ?? 8;
    const results = new Map<string, { row: Row; score: number }>();
    const q = ftsQuery(query);
    if (q) {
      const rows = this.db
        .prepare(
          `SELECT m.*, bm25(memories_fts) AS rank FROM memories_fts
           JOIN memories m ON m.id = memories_fts.memory_id
           WHERE memories_fts MATCH ? AND m.status = 'active'
           ORDER BY rank LIMIT 50`,
        )
        .all(q) as (Row & { rank: number })[];
      for (const r of rows) {
        if (opts.kinds && !opts.kinds.includes(r.kind)) continue;
        const ageDays = (Date.now() - Date.parse(r.updated_at)) / 86400_000;
        const score = -r.rank + Math.log1p(r.relevance) * 0.5 + Math.log1p(r.use_count) * 0.2 - Math.min(ageDays / 365, 1) * 0.3;
        results.set(r.id, { row: r, score });
      }
    }
    if (!opts.kinds || opts.kinds.includes("user")) {
      const prefs = this.db
        .prepare("SELECT * FROM memories WHERE kind = 'user' AND status = 'active' ORDER BY relevance DESC, updated_at DESC LIMIT 10")
        .all() as Row[];
      for (const r of prefs) if (!results.has(r.id)) results.set(r.id, { row: r, score: 0.1 });
    }
    const picked = [...results.values()].sort((a, b) => b.score - a.score).slice(0, limit);
    const t = now();
    const upd = this.db.prepare("UPDATE memories SET use_count = use_count + 1, last_used_at = ? WHERE id = ?");
    this.db.transaction(() => picked.forEach((p) => upd.run(t, p.row.id)))();
    const recs = picked.map((p) => this.toRecord(p.row));
    if (opts.emit !== false) {
      this.bus.emit({
        type: "memory.retrieved",
        region: "memory",
        from: "executive",
        objectiveId: opts.objectiveId,
        nodeIds: recs.map((r) => r.nodeId).filter((x): x is string => !!x),
        summary: recs.length ? `Retrieved ${recs.length} relevant memories` : "Memory search returned no relevant records",
        data: { query: query.slice(0, 200), memoryIds: recs.map((r) => r.id) },
      });
    }
    return recs;
  }

  list(opts: { kind?: MemoryKind; status?: string; q?: string; limit?: number } = {}): MemoryRecord[] {
    if (opts.q) return this.retrieve(opts.q, { limit: opts.limit ?? 50, kinds: opts.kind ? [opts.kind] : undefined, emit: false });
    const where: string[] = [];
    const args: unknown[] = [];
    if (opts.kind) (where.push("kind = ?"), args.push(opts.kind));
    where.push("status = ?");
    args.push(opts.status ?? "active");
    const rows = this.db
      .prepare(`SELECT * FROM memories WHERE ${where.join(" AND ")} ORDER BY updated_at DESC LIMIT ?`)
      .all(...args, opts.limit ?? 200) as Row[];
    return rows.map((r) => this.toRecord(r));
  }

  correct(id: string, content: string, source: string) {
    const old = this.get(id);
    if (!old) throw new Error("memory not found");
    const res = this.remember({ kind: old.kind, content, source, subjectKey: old.subjectKey ?? `correction:${id}`, provenance: { corrects: id } });
    if (old.status === "active") {
      this.db.prepare("UPDATE memories SET status = 'superseded', superseded_by = ?, updated_at = ? WHERE id = ?").run(res.record.id, now(), id);
      if (old.nodeId && res.record.nodeId) {
        this.graph.connect(res.record.nodeId, old.nodeId, "supersedes", { evidence: "user correction" });
        this.graph.updateNode(old.nodeId, { status: "superseded", archived: true });
      }
    }
    return res.record;
  }

  /**
   * Hard deletion honoring privacy: removes content from memory tables, FTS index,
   * the graph node label/data and historical event summaries (replay included).
   */
  delete(id: string) {
    const rec = this.get(id);
    if (!rec) return false;
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM memories_fts WHERE memory_id = ?").run(id);
      this.db.prepare("UPDATE memories SET content = '[deleted]', content_hash = ?, status = 'deleted', subject_key = NULL, provenance = NULL, updated_at = ? WHERE id = ?").run(`deleted:${id}`, now(), id);
      if (rec.nodeId) {
        this.graph.redactNode(rec.nodeId);
        this.bus.redactNodeReferences(rec.nodeId);
      }
    })();
    this.bus.emit({ type: "memory.deleted", region: "memory", nodeIds: rec.nodeId ? [rec.nodeId] : [], summary: `Deleted a ${rec.kind} memory at user request`, data: { memoryId: id } });
    return true;
  }

  /** Expiration: working memory and TTL'd records are archived (not silently kept active). */
  expire() {
    const rows = this.db.prepare("SELECT id FROM memories WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at < ?").all(now()) as { id: string }[];
    for (const r of rows) {
      this.db.prepare("UPDATE memories SET status = 'archived', updated_at = ? WHERE id = ?").run(now(), r.id);
      const n = this.graph.findByRef("memories", r.id);
      if (n) this.graph.updateNode(n, { archived: true, status: "expired" });
    }
    return rows.length;
  }

  stats() {
    return this.db.prepare("SELECT kind, status, COUNT(*) c FROM memories GROUP BY kind, status").all() as { kind: string; status: string; c: number }[];
  }
}

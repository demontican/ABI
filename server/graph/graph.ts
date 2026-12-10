import type { DB } from "../db.js";
import { newId, now } from "../db.js";
import type { EdgeType, GraphEdgeDTO, GraphNodeDTO, NodeType, RegionId } from "../../shared/cognition.js";
import { REGIONS } from "../../shared/cognition.js";

/** Which region owns each node type (rendering + region panels). */
export const TYPE_REGION: Record<NodeType, RegionId> = {
  objective: "executive",
  intention: "intent",
  message: "intent",
  fact: "memory",
  concept: "memory",
  memory: "memory",
  experience: "memory",
  hypothesis: "reasoning",
  solution: "reasoning",
  decision: "decision",
  plan: "planning",
  task: "planning",
  tool_invocation: "execution",
  execution_result: "execution",
  verification: "verification",
  failure: "learning",
  lesson: "learning",
  skill: "learning",
};

interface NodeRow {
  id: string;
  type: NodeType;
  region: RegionId;
  label: string;
  status: string | null;
  data: string | null;
  ref_table: string | null;
  ref_id: string | null;
  weight: number;
  archived: number;
  created_at: string;
  updated_at: string;
}

const toDTO = (r: NodeRow): GraphNodeDTO => ({
  id: r.id,
  type: r.type,
  region: r.region,
  label: r.label,
  status: r.status,
  createdAt: r.created_at,
  weight: r.weight,
  archived: !!r.archived,
});

/**
 * Persistent semantic cognitive graph. Every node references either a persisted
 * record (ref_table/ref_id) or an identifiable runtime component.
 */
export class CognitiveGraph {
  constructor(private db: DB) {}

  addNode(p: {
    id?: string;
    type: NodeType;
    label: string;
    region?: RegionId;
    status?: string | null;
    data?: unknown;
    ref?: { table: string; id: string };
  }): string {
    const id = p.id ?? newId("n");
    const t = now();
    this.db
      .prepare(
        `INSERT INTO nodes (id, type, region, label, status, data, ref_table, ref_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        p.type,
        p.region ?? TYPE_REGION[p.type],
        p.label.slice(0, 200),
        p.status ?? null,
        p.data === undefined ? null : JSON.stringify(p.data),
        p.ref?.table ?? null,
        p.ref?.id ?? null,
        t,
        t,
      );
    return id;
  }

  updateNode(id: string, patch: { label?: string; status?: string | null; data?: unknown; archived?: boolean }) {
    const cur = this.getRow(id);
    if (!cur) return;
    this.db
      .prepare("UPDATE nodes SET label = ?, status = ?, data = ?, archived = ?, updated_at = ? WHERE id = ?")
      .run(
        (patch.label ?? cur.label).slice(0, 200),
        patch.status === undefined ? cur.status : patch.status,
        patch.data === undefined ? cur.data : JSON.stringify(patch.data),
        patch.archived === undefined ? cur.archived : patch.archived ? 1 : 0,
        now(),
        id,
      );
  }

  /** Adds an edge, or if it already exists, strengthens it by `delta` (evidence-based, bounded). */
  connect(src: string, dst: string, type: EdgeType, opts: { evidence?: string; delta?: number } = {}): string | null {
    if (src === dst) return null;
    const existing = this.db.prepare("SELECT id, weight FROM edges WHERE src = ? AND dst = ? AND type = ?").get(src, dst, type) as
      | { id: string; weight: number }
      | undefined;
    if (existing) {
      if (opts.delta) this.adjustEdge(existing.id, opts.delta);
      return existing.id;
    }
    const id = newId("e");
    const t = now();
    this.db
      .prepare("INSERT INTO edges (id, src, dst, type, weight, evidence, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)")
      .run(id, src, dst, type, opts.evidence ?? null, t, t);
    return id;
  }

  /** Strength stays within [0.1, 5]; it is a usefulness signal, not a synaptic weight. */
  adjustEdge(edgeId: string, delta: number) {
    this.db
      .prepare("UPDATE edges SET weight = MIN(5, MAX(0.1, weight + ?)), updated_at = ? WHERE id = ?")
      .run(delta, now(), edgeId);
  }

  touchNode(id: string, delta = 0.1) {
    this.db.prepare("UPDATE nodes SET weight = MIN(10, weight + ?), updated_at = ? WHERE id = ?").run(delta, now(), id);
  }

  private getRow(id: string) {
    return this.db.prepare("SELECT * FROM nodes WHERE id = ?").get(id) as NodeRow | undefined;
  }

  getNode(id: string) {
    const r = this.getRow(id);
    if (!r) return null;
    return { ...toDTO(r), data: r.data ? JSON.parse(r.data) : null, ref: r.ref_table ? { table: r.ref_table, id: r.ref_id } : null };
  }

  findByRef(table: string, id: string): string | null {
    const r = this.db.prepare("SELECT id FROM nodes WHERE ref_table = ? AND ref_id = ?").get(table, id) as { id: string } | undefined;
    return r?.id ?? null;
  }

  neighborhood(id: string, limit = 100) {
    const edges = this.db
      .prepare("SELECT id, src, dst, type, weight FROM edges WHERE src = ? OR dst = ? ORDER BY weight DESC LIMIT ?")
      .all(id, id, limit) as GraphEdgeDTO[];
    const ids = new Set<string>();
    for (const e of edges) ids.add(e.src === id ? e.dst : e.src);
    const nodes = this.nodesByIds([...ids]);
    return { edges, nodes };
  }

  nodesByIds(ids: string[]): GraphNodeDTO[] {
    if (!ids.length) return [];
    const out: GraphNodeDTO[] = [];
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const rows = this.db.prepare(`SELECT * FROM nodes WHERE id IN (${chunk.map(() => "?").join(",")})`).all(...chunk) as NodeRow[];
      out.push(...rows.map(toDTO));
    }
    return out;
  }

  /** Cluster-level summary (default Cortex view): counts per region and type. */
  summary() {
    const rows = this.db
      .prepare("SELECT region, type, COUNT(*) as c FROM nodes WHERE archived = 0 GROUP BY region, type")
      .all() as { region: RegionId; type: NodeType; c: number }[];
    const regions = Object.fromEntries(REGIONS.map((r) => [r, { total: 0, byType: {} as Record<string, number> }]));
    for (const r of rows) {
      regions[r.region].total += r.c;
      regions[r.region].byType[r.type] = r.c;
    }
    const totals = this.db.prepare("SELECT (SELECT COUNT(*) FROM nodes WHERE archived = 0) n, (SELECT COUNT(*) FROM edges) e").get() as {
      n: number;
      e: number;
    };
    return { regions, nodeCount: totals.n, edgeCount: totals.e };
  }

  /**
   * Progressive slice for rendering: the most recent / strongest `limit` nodes
   * (optionally in one region) and the edges among them.
   */
  slice(opts: { region?: RegionId; limit?: number; includeArchived?: boolean }) {
    const limit = Math.min(opts.limit ?? 400, 5000);
    const where: string[] = [];
    const args: unknown[] = [];
    if (!opts.includeArchived) where.push("archived = 0");
    if (opts.region) {
      where.push("region = ?");
      args.push(opts.region);
    }
    const rows = this.db
      .prepare(`SELECT * FROM nodes ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC LIMIT ?`)
      .all(...args, limit) as NodeRow[];
    const nodes = rows.map(toDTO);
    const ids = nodes.map((n) => n.id);
    const edges: GraphEdgeDTO[] = [];
    if (ids.length) {
      this.db.exec("CREATE TEMP TABLE IF NOT EXISTS slice_ids (id TEXT PRIMARY KEY)");
      this.db.exec("DELETE FROM slice_ids");
      const ins = this.db.prepare("INSERT OR IGNORE INTO slice_ids (id) VALUES (?)");
      this.db.transaction(() => ids.forEach((i) => ins.run(i)))();
      edges.push(
        ...(this.db
          .prepare(
            "SELECT id, src, dst, type, weight FROM edges WHERE src IN (SELECT id FROM slice_ids) AND dst IN (SELECT id FROM slice_ids)",
          )
          .all() as GraphEdgeDTO[]),
      );
    }
    return { nodes, edges };
  }

  /** Remove all content of a node (privacy deletion) while keeping structural integrity. */
  redactNode(id: string) {
    this.db.prepare("UPDATE nodes SET label = '[deleted]', data = NULL, status = 'deleted', archived = 1, updated_at = ? WHERE id = ?").run(now(), id);
  }
}

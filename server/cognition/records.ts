import type { DB } from "../db.js";
import { newId, now } from "../db.js";
import type { EventBus } from "../events/bus.js";
import type { CognitiveGraph } from "../graph/graph.js";

export interface Alternative {
  name: string;
  summary: string;
  pros?: string[];
  cons?: string[];
}

/** Decision Cortex: persistent structured decision records with graph branches. */
export class DecisionCortex {
  constructor(
    private db: DB,
    private graph: CognitiveGraph,
    private bus: EventBus,
  ) {}

  record(p: {
    objectiveId: string | null;
    objectiveNodeId?: string | null;
    question: string;
    alternatives: Alternative[];
    selected: string;
    rationale: string;
    criteria?: string[];
    assumptions?: string[];
    risks?: string[];
    evidenceNodeIds?: string[];
    authorization?: string;
  }) {
    if (p.alternatives.length < 1) throw new Error("a decision needs at least one alternative");
    if (!p.alternatives.some((a) => a.name === p.selected)) throw new Error(`selected "${p.selected}" is not one of the alternatives`);
    const id = newId("dec");
    this.db
      .prepare(
        `INSERT INTO decisions (id, objective_id, question, alternatives, selected, rationale, criteria, evidence, assumptions, risks, authorization, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        p.objectiveId,
        p.question,
        JSON.stringify(p.alternatives),
        p.selected,
        p.rationale,
        JSON.stringify(p.criteria ?? []),
        JSON.stringify(p.evidenceNodeIds ?? []),
        JSON.stringify(p.assumptions ?? []),
        JSON.stringify(p.risks ?? []),
        p.authorization ?? "within autonomy level",
        now(),
      );
    const decNode = this.graph.addNode({ type: "decision", label: p.question, status: "selected", ref: { table: "decisions", id } });
    if (p.objectiveNodeId) this.graph.connect(decNode, p.objectiveNodeId, "part_of");
    const solutionNodes: string[] = [];
    for (const alt of p.alternatives) {
      const sel = alt.name === p.selected;
      const sNode = this.graph.addNode({
        type: "solution",
        label: `${alt.name}: ${alt.summary}`,
        status: sel ? "selected" : "rejected",
        data: alt,
        ref: { table: "decisions", id: `${id}#${alt.name}` },
      });
      solutionNodes.push(sNode);
      this.graph.connect(decNode, sNode, "evaluates");
      this.graph.connect(decNode, sNode, sel ? "selects" : "rejects");
    }
    for (const ev of p.evidenceNodeIds ?? []) this.graph.connect(ev, decNode, "supports");
    this.bus.emit({
      type: "solution.proposed",
      region: "reasoning",
      from: "executive",
      objectiveId: p.objectiveId,
      nodeIds: solutionNodes,
      summary: `${p.alternatives.length} alternative(s) for: ${p.question}`,
      data: { decisionId: id },
    });
    this.bus.emit({
      type: "solution.evaluated",
      region: "decision",
      from: "reasoning",
      objectiveId: p.objectiveId,
      nodeIds: [decNode, ...solutionNodes, ...(p.evidenceNodeIds ?? [])],
      summary: `Evaluated alternatives against ${p.criteria?.length ?? 0} criteria`,
      data: { decisionId: id, criteria: p.criteria ?? [] },
    });
    this.bus.emit({
      type: "decision.selected",
      region: "decision",
      from: "reasoning",
      objectiveId: p.objectiveId,
      nodeIds: [decNode, solutionNodes[p.alternatives.findIndex((a) => a.name === p.selected)]],
      summary: `Selected "${p.selected}" — ${p.rationale.slice(0, 200)}`,
      data: { decisionId: id },
    });
    return { id, nodeId: decNode };
  }

  setOutcome(objectiveId: string, outcome: string) {
    this.db.prepare("UPDATE decisions SET outcome = ? WHERE objective_id = ? AND outcome IS NULL").run(outcome, objectiveId);
  }

  get(id: string) {
    const r = this.db.prepare("SELECT * FROM decisions WHERE id = ?").get(id) as Record<string, string> | undefined;
    if (!r) return null;
    const j = (s: string | null) => (s ? JSON.parse(s) : null);
    const objective = r.objective_id ? this.db.prepare("SELECT id, title, request, status, result FROM objectives WHERE id = ?").get(r.objective_id) : null;
    const nodeId = this.graph.findByRef("decisions", id);
    const evidence = (j(r.evidence) as string[]) ?? [];
    const actions = r.objective_id
      ? this.db.prepare("SELECT id, tool, status, started_at, finished_at FROM tool_invocations WHERE objective_id = ? ORDER BY started_at").all(r.objective_id)
      : [];
    const verifications = r.objective_id
      ? this.db.prepare("SELECT seq, type, summary, ts FROM events WHERE objective_id = ? AND type LIKE 'verification.%' ORDER BY seq").all(r.objective_id)
      : [];
    return {
      id: r.id,
      objective,
      question: r.question,
      alternatives: j(r.alternatives),
      selected: r.selected,
      rationale: r.rationale,
      criteria: j(r.criteria),
      evidence: this.graph.nodesByIds(evidence),
      assumptions: j(r.assumptions),
      risks: j(r.risks),
      authorization: r.authorization,
      outcome: r.outcome,
      revisedBy: r.revised_by,
      createdAt: r.created_at,
      nodeId,
      actions,
      verifications,
    };
  }

  list(limit = 100) {
    return this.db
      .prepare("SELECT id, objective_id, question, selected, outcome, created_at FROM decisions ORDER BY created_at DESC LIMIT ?")
      .all(limit);
  }
}

/** Strategic Planning Cortex (Phase 1: explicit task plans with dependencies and status). */
export class PlanningCortex {
  constructor(
    private graph: CognitiveGraph,
    private bus: EventBus,
  ) {}

  create(p: { objectiveId: string; objectiveNodeId: string; goal: string; steps: { title: string; dependsOn?: number[]; successCriteria?: string }[] }) {
    const planNode = this.graph.addNode({ type: "plan", label: p.goal, status: "active", data: { steps: p.steps }, ref: { table: "objectives", id: `${p.objectiveId}#plan` } });
    this.graph.connect(planNode, p.objectiveNodeId, "part_of");
    const taskNodes = p.steps.map((s, i) => {
      const t = this.graph.addNode({ type: "task", label: s.title, status: "pending", data: s, ref: { table: "objectives", id: `${p.objectiveId}#task${i}` } });
      this.graph.connect(t, planNode, "part_of");
      return t;
    });
    p.steps.forEach((s, i) => s.dependsOn?.forEach((d) => taskNodes[d] && this.graph.connect(taskNodes[i], taskNodes[d], "depends_on")));
    this.bus.emit({
      type: "plan.created",
      region: "planning",
      from: "executive",
      objectiveId: p.objectiveId,
      nodeIds: [planNode, ...taskNodes],
      summary: `Plan with ${p.steps.length} step(s): ${p.goal.slice(0, 120)}`,
      data: { steps: p.steps.map((s) => s.title) },
    });
    return { planNode, taskNodes };
  }

  updateStep(objectiveId: string, taskNodeId: string, status: "in_progress" | "done" | "failed" | "skipped", note?: string) {
    const node = this.graph.getNode(taskNodeId);
    if (!node || node.type !== "task") throw new Error("unknown task node");
    this.graph.updateNode(taskNodeId, { status });
    this.bus.emit({
      type: status === "in_progress" ? "task.started" : "plan.updated",
      region: "planning",
      objectiveId,
      nodeIds: [taskNodeId],
      summary: `${node.label}: ${status}${note ? ` — ${note.slice(0, 120)}` : ""}`,
    });
  }
}

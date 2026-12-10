/**
 * Shared cognitive vocabulary used by the runtime, the API, the 3D Cortex and the CLI.
 * Versioned: bump EVENT_SCHEMA_VERSION whenever the event payload contract changes.
 */
import { z } from "zod";

export const EVENT_SCHEMA_VERSION = 1;

export const REGIONS = [
  "executive",
  "intent",
  "memory",
  "reasoning",
  "decision",
  "planning",
  "execution",
  "verification",
  "learning",
  "proactive",
] as const;
export type RegionId = (typeof REGIONS)[number];
export const RegionIdSchema = z.enum(REGIONS);

export const REGION_INFO: Record<RegionId, { name: string; color: string; summary: string }> = {
  executive: { name: "Executive Cortex", color: "#e8f4ff", summary: "Triage, routing, goal management, stop/continue decisions." },
  intent: { name: "Intent Intelligence", color: "#7fd8ff", summary: "Interprets explicit and implicit intent, missing info, assumptions." },
  memory: { name: "Memory Cortex", color: "#4f8bff", summary: "Persistent working/episodic/semantic/procedural/user/project/failure memory." },
  reasoning: { name: "Reasoning Cortex", color: "#9d7bff", summary: "Model-backed analysis, inference and solution generation." },
  decision: { name: "Decision Cortex", color: "#ffcf6b", summary: "Structured decision records: alternatives, selection, rationale, risks." },
  planning: { name: "Planning Cortex", color: "#6bffcf", summary: "Objectives, subgoals, task plans and checkpoints." },
  execution: { name: "Execution Cortex", color: "#3dffa0", summary: "Permission-gated tool execution in the authorized workspace." },
  verification: { name: "Verification Cortex", color: "#ff9d5c", summary: "Deterministic checks of tool outcomes and objective results." },
  learning: { name: "Learning Cortex", color: "#ff6bd5", summary: "Lessons, failure memory and the skill library (imported procedures)." },
  proactive: { name: "Proactive Intelligence", color: "#b8ff6b", summary: "Goal manager and scheduler (opt-in; Phase 4)." },
};

export const NODE_TYPES = [
  "objective",
  "intention",
  "fact",
  "concept",
  "memory",
  "experience",
  "hypothesis",
  "solution",
  "decision",
  "plan",
  "task",
  "tool_invocation",
  "execution_result",
  "verification",
  "failure",
  "lesson",
  "skill",
  "message",
  "attachment",
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export const EDGE_TYPES = [
  "supports",
  "contradicts",
  "depends_on",
  "derived_from",
  "retrieves",
  "evaluates",
  "selects",
  "rejects",
  "executes",
  "verifies",
  "learns_from",
  "improves",
  "supersedes",
  "part_of",
] as const;
export type EdgeType = (typeof EDGE_TYPES)[number];

export const EVENT_TYPES = [
  "runtime.status",
  "intention.received",
  "intention.interpreted",
  "objective.created",
  "objective.completed",
  "objective.failed",
  "objective.cancelled",
  "objective.interrupted",
  "objective.resumed",
  "memory.retrieved",
  "memory.created",
  "memory.updated",
  "memory.contradiction",
  "memory.deleted",
  "knowledge.connected",
  "hypothesis.generated",
  "solution.proposed",
  "solution.evaluated",
  "decision.selected",
  "decision.revised",
  "plan.created",
  "plan.updated",
  "task.started",
  "reasoning.started",
  "reasoning.completed",
  "tool.invoked",
  "tool.completed",
  "tool.failed",
  "tool.denied",
  "verification.passed",
  "verification.failed",
  "lesson.learned",
  "skill.created",
  "skill.validated",
  "skill.used",
  "attachment.received",
  "permission.requested",
  "permission.granted",
  "permission.denied",
  "response.delivered",
  "cortex.directive",
  "control.emergency_stop",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const CognitiveEventSchema = z.object({
  id: z.string(),
  seq: z.number().int().nonnegative(),
  v: z.literal(EVENT_SCHEMA_VERSION),
  type: z.enum(EVENT_TYPES),
  ts: z.string(),
  region: RegionIdSchema,
  /** Source region for pathway animation (signal travels source → region). */
  from: RegionIdSchema.optional(),
  objectiveId: z.string().nullable(),
  nodeIds: z.array(z.string()),
  summary: z.string().max(500),
  data: z.record(z.string(), z.unknown()).optional(),
});
export type CognitiveEvent = z.infer<typeof CognitiveEventSchema>;

export type RuntimeState = "idle" | "interpreting" | "reasoning" | "executing" | "awaiting_approval" | "paused";

export interface GraphNodeDTO {
  id: string;
  type: NodeType;
  region: RegionId;
  label: string;
  status: string | null;
  createdAt: string;
  weight: number;
  archived: boolean;
}
export interface GraphEdgeDTO {
  id: string;
  src: string;
  dst: string;
  type: EdgeType;
  weight: number;
}

export type CortexDirective =
  | { action: "focus_region"; region: RegionId }
  | { action: "highlight_nodes"; nodeIds: string[]; reason: string }
  | { action: "open_decision"; decisionId: string }
  | { action: "open_view"; view: string }
  | { action: "reset_view" };

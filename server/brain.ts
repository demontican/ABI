import { openDb, getSetting, type DB } from "./db.js";
import { EventBus } from "./events/bus.js";
import { CognitiveGraph } from "./graph/graph.js";
import { MemoryCortex } from "./memory/memory.js";
import { PermissionPolicy, type AutonomyLevel } from "./permissions/policy.js";
import { ToolRegistry } from "./tools/registry.js";
import { ExecutiveCortex } from "./cognition/executive.js";
import type { ModelAdapter } from "./models/types.js";
import { AnthropicAdapter } from "./models/anthropic.js";
import type { AbiConfig } from "./config.js";

/** The persistent brain: one instance shared by the web UI and the terminal interface. */
export interface Brain {
  db: DB;
  bus: EventBus;
  graph: CognitiveGraph;
  memory: MemoryCortex;
  policy: PermissionPolicy;
  tools: ToolRegistry;
  executive: ExecutiveCortex;
  model: ModelAdapter;
  cfg: AbiConfig;
  close(): void;
}

export function createBrain(cfg: AbiConfig, model?: ModelAdapter): Brain {
  const db = openDb(cfg.dbFile);
  const bus = new EventBus(db);
  const graph = new CognitiveGraph(db);
  const memory = new MemoryCortex(db, graph, bus);
  const policy = new PermissionPolicy({
    workspaceRoot: cfg.workspace,
    autonomy: getSetting<AutonomyLevel>(db, "autonomy", cfg.autonomy),
    allowShell: cfg.allowShell,
    networkAllowlist: cfg.networkAllowlist,
  });
  policy.paused = getSetting<boolean>(db, "paused", false);
  const tools = new ToolRegistry();
  const adapter = model ?? new AnthropicAdapter({ serverFallbacks: cfg.serverFallbacks });
  const executive = new ExecutiveCortex(db, bus, graph, memory, policy, tools, adapter, {
    workspace: cfg.workspace,
    deepModel: cfg.deepModel,
    fastModel: cfg.fastModel,
    maxIterations: cfg.maxIterations,
    objectiveBudgetUsd: cfg.objectiveBudgetUsd,
    networkAllowlist: cfg.networkAllowlist,
  });
  // Bundled / user-installed skills (./skills/<name>/SKILL.md) are imported on start; unchanged ones are skipped.
  for (const r of executive.skills.syncRoot(cfg.skillsDir)) if (r.status === "error") console.warn(`[abi] skill ${r.name} not imported: ${r.error}`);
  return { db, bus, graph, memory, policy, tools, executive, model: adapter, cfg, close: () => db.close() };
}

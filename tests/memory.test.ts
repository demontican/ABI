import { describe, it, expect } from "vitest";
import { makeBrain, tempDir } from "./helpers.js";
import { ScriptedAdapter, text } from "../server/models/scripted.js";

const model = () => new ScriptedAdapter(() => text("ok"));

describe("Memory Cortex", () => {
  it("persists across restarts (Test 3, storage layer)", () => {
    const dir = tempDir();
    const a = makeBrain(model(), { dir });
    a.brain.memory.remember({ kind: "user", content: "User prefers answers in Korean", subjectKey: "preferred_language", source: "test" });
    a.brain.close();
    const b = makeBrain(model(), { dir });
    const got = b.brain.memory.retrieve("what language should I answer in Korean");
    expect(got.some((m) => m.content.includes("Korean"))).toBe(true);
    b.brain.close();
  });

  it("deduplicates and reinforces instead of creating redundant nodes", () => {
    const { brain } = makeBrain(model());
    const r1 = brain.memory.remember({ kind: "semantic", content: "Vite is a frontend build tool", source: "t" });
    const r2 = brain.memory.remember({ kind: "semantic", content: "  vite is a FRONTEND build tool ", source: "t" });
    expect(r2.created).toBe(false);
    expect(r2.record.id).toBe(r1.record.id);
    expect(brain.graph.summary().regions.memory.total).toBe(1);
  });

  it("detects contradictions by subject and supersedes the older record", () => {
    const { brain } = makeBrain(model());
    const a = brain.memory.remember({ kind: "user", content: "Prefers Python", subjectKey: "preferred_language", source: "t" });
    const b = brain.memory.remember({ kind: "user", content: "Prefers TypeScript", subjectKey: "preferred_language", source: "t" });
    expect(b.superseded?.id).toBe(a.record.id);
    expect(brain.memory.get(a.record.id)!.status).toBe("superseded");
    const types = brain.bus.recent(20).map((e) => e.type);
    expect(types).toContain("memory.contradiction");
    const nb = brain.graph.neighborhood(b.record.nodeId!);
    expect(nb.edges.some((e) => e.type === "supersedes")).toBe(true);
  });

  it("refuses to store secrets", () => {
    const { brain } = makeBrain(model());
    expect(() => brain.memory.remember({ kind: "semantic", content: "my key is sk-ant-api03-abcdefghijklmnop", source: "t" })).toThrow(/secret/);
  });

  it("hard-deletes content from memory, FTS, graph and event history", () => {
    const { brain } = makeBrain(model());
    const r = brain.memory.remember({ kind: "user", content: "Private hobby: falconry", source: "t" });
    brain.memory.delete(r.record.id);
    expect(brain.memory.retrieve("falconry", { emit: false }).length).toBe(0);
    expect(brain.graph.getNode(r.record.nodeId!)!.label).toBe("[deleted]");
    const leaked = brain.db.prepare("SELECT COUNT(*) c FROM events WHERE summary LIKE '%falconry%' OR data LIKE '%falconry%'").get() as { c: number };
    expect(leaked.c).toBe(0);
  });

  it("expires working memory", () => {
    const { brain } = makeBrain(model());
    const r = brain.memory.remember({ kind: "working", content: "temp hypothesis", source: "t", ttlDays: -1 });
    expect(brain.memory.expire()).toBe(1);
    expect(brain.memory.get(r.record.id)!.status).toBe("archived");
  });
});

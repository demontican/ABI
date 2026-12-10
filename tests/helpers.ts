import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBrain } from "../server/brain.js";
import { readConfig } from "../server/config.js";
import type { ModelAdapter } from "../server/models/types.js";

export function tempDir(prefix = "abi-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function makeBrain(model: ModelAdapter, opts: { dir?: string; autonomy?: string } = {}) {
  const dir = opts.dir ?? tempDir();
  const cfg = readConfig({ ABI_DATA_DIR: path.join(dir, "data"), ABI_WORKSPACE: path.join(dir, "ws"), ABI_AUTONOMY: opts.autonomy ?? "3" } as NodeJS.ProcessEnv);
  return { brain: createBrain(cfg, model), dir, cfg };
}

/** Structured intent stub that classifies by a marker in the prompt. */
export function intentStub(mode: "task" | "question" | "conversation", extra: Record<string, unknown> = {}) {
  return () => ({
    explicit_request: "x",
    likely_goal: "x",
    mode,
    complexity: "moderate",
    title: "Test objective",
    missing_information: [],
    discoverable_information: [],
    assumptions: [],
    must_ask_user: false,
    clarifying_question: "",
    constraints: [],
    preferences_to_remember: [],
    memory_query: "test",
    skill: "",
    ...extra,
  });
}

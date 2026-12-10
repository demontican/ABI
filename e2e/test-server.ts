/**
 * E2E TEST SERVER ONLY. Starts the real ABI runtime (real tools, permissions, events,
 * DB, API, UI) with the deterministic ScriptedAdapter in place of Claude, in a temp
 * directory. Never used by `npm start`/`npm run dev`.
 */
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { createBrain } from "../server/brain.js";
import { readConfig } from "../server/config.js";
import { buildServer } from "../server/api/server.js";
import { ScriptedAdapter, text, toolCall } from "../server/models/scripted.js";
import type { GenerateRequest } from "../server/models/types.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abi-e2e-"));
const cfg = readConfig({ ABI_DATA_DIR: path.join(dir, "data"), ABI_WORKSPACE: path.join(dir, "ws"), ABI_PORT: process.env.ABI_PORT ?? "4399" } as NodeJS.ProcessEnv);

const steps = [
  toolCall("create_plan", { goal: "Build a simple website", steps: [{ title: "Decide approach" }, { title: "Write index.html", depends_on: [0] }, { title: "Verify", depends_on: [1] }] }),
  toolCall("record_decision", {
    question: "Which approach for a simple website?",
    alternatives: [
      { name: "static-html", summary: "Single static HTML+CSS file", pros: ["no dependencies"] },
      { name: "react-vite", summary: "React app with Vite", cons: ["heavy for the need"] },
      { name: "markdown-ssg", summary: "Markdown + static generator", cons: ["needs a toolchain"] },
    ],
    selected: "static-html",
    rationale: "Smallest solution meeting the request; trivially verifiable",
    criteria: ["simplicity", "verifiability"],
  }),
  toolCall("update_plan_step", { index: 1, status: "in_progress" }),
  toolCall("run_command", { command: "cat site/index.html" }),
  toolCall("write_file", { path: "site/index.html", content: "<!doctype html><title>Hi</title><h1>Hello from ABI</h1>" }),
  toolCall("run_command", { command: "grep -q 'Hello from ABI' site/index.html" }),
  toolCall("update_plan_step", { index: 2, status: "done" }),
  text(
    [
      "**site/index.html**을 만들고 내용을 검증했습니다. (E2E scripted run)",
      "",
      "### 검증",
      "- `grep` 종료 코드가 $0$ 이었습니다.",
      "- 확인한 식: $k = \\frac{a^2+b^2}{ab+1}$",
      "",
      "$$",
      "x^2 - kB\\,x + (B^2 - k) = 0 \\tag{1}",
      "$$",
      "",
      "```svg",
      '<svg viewBox="0 0 480 200"><rect x="20" y="40" width="180" height="120" fill="none" stroke="#222" stroke-width="2"/><text x="40" y="105" font-size="18" fill="#222">index.html</text><script>alert(1)</script><path d="M210 100 H 300" stroke="#222" stroke-width="2"/></svg>',
      "```",
      "*그림: 생성한 파일*",
      "",
      "```mermaid",
      "flowchart LR",
      "  A[계획] --> B[파일 작성] --> C[검증]",
      "```",
    ].join("\n"),
  ),
];
let i = 0;
const model = new ScriptedAdapter(
  async (_req: GenerateRequest) => {
    await new Promise((r) => setTimeout(r, Number(process.env.E2E_STEP_DELAY ?? 250)));
    return steps[Math.min(i++, steps.length - 1)];
  },
  () => ({
    explicit_request: "Build me a simple website",
    likely_goal: "A minimal working website in the workspace",
    mode: "task",
    complexity: "moderate",
    title: "Simple website",
    missing_information: ["design preferences"],
    discoverable_information: [],
    assumptions: ["Static HTML is acceptable"],
    must_ask_user: false,
    clarifying_question: "",
    constraints: [],
    preferences_to_remember: [],
    memory_query: "website",
    skill: "",
  }),
);
const brain = createBrain(cfg, model);
brain.memory.remember({ kind: "user", content: "User prefers minimal websites without frameworks", subjectKey: "site_style", source: "e2e-seed" });
const seed = Number(process.env.E2E_SEED_NODES ?? 0);
if (seed) {
  // PERF TEST ONLY: synthetic records to measure rendering cost; labelled as such.
  const types = ["memory", "fact", "task", "tool_invocation", "decision", "lesson", "verification"] as const;
  const ids: string[] = [];
  brain.db.transaction(() => {
    for (let k = 0; k < seed; k++) {
      const id = brain.graph.addNode({ type: types[k % types.length], label: `[perf-test synthetic ${k}]` });
      if (ids.length) brain.graph.connect(id, ids[Math.floor(Math.random() * ids.length)], "supports");
      ids.push(id);
    }
  })();
}
const app = await buildServer(brain, { staticDir: path.resolve("dist") });
await app.listen({ host: "127.0.0.1", port: cfg.port });
console.log(`e2e server on ${cfg.port} (${dir})`);

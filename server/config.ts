import fs from "node:fs";
import path from "node:path";
import type { AutonomyLevel } from "./permissions/policy.js";

/** Parse one .env value: quotes, inline comments (" # ..."), and escapes inside double quotes. */
export function parseEnvValue(raw: string): string {
  const v = raw.trim();
  const q = v[0];
  if (q === '"' || q === "'") {
    const end = v.indexOf(q, 1);
    if (end > 0) {
      const inner = v.slice(1, end);
      return q === '"' ? inner.replace(/\\n/g, "\n").replace(/\\"/g, '"') : inner;
    }
  }
  // Unquoted: a '#' preceded by whitespace starts a comment (keeps values like abc#def intact).
  return v.replace(/(^|\s+)#.*$/, "").trim();
}

/** Minimal .env loader (no dependency). Existing environment variables win. */
export function loadDotEnv(file = path.resolve(".env")) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (line.trim().startsWith("#")) continue;
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = parseEnvValue(m[2]);
  }
}

export interface AbiConfig {
  host: string;
  port: number;
  dataDir: string;
  dbFile: string;
  workspace: string;
  skillsDir: string;
  autonomy: AutonomyLevel;
  allowShell: boolean;
  deepModel: string;
  fastModel: string;
  serverFallbacks: boolean;
  maxIterations: number;
  objectiveBudgetUsd: number;
  networkAllowlist: string[];
}

export function readConfig(env = process.env): AbiConfig {
  const dataDir = path.resolve(env.ABI_DATA_DIR ?? "data");
  const autonomy = Number(env.ABI_AUTONOMY ?? 3);
  return {
    host: env.ABI_HOST ?? "127.0.0.1",
    port: Number(env.ABI_PORT ?? 4317),
    dataDir,
    dbFile: path.join(dataDir, "abi.db"),
    workspace: path.resolve(env.ABI_WORKSPACE ?? "workspace"),
    skillsDir: path.resolve(env.ABI_SKILLS_DIR ?? "skills"),
    autonomy: ([1, 2, 3, 4].includes(autonomy) ? autonomy : 3) as AutonomyLevel,
    allowShell: (env.ABI_ALLOW_SHELL ?? "true") !== "false",
    deepModel: env.ABI_MODEL_DEEP ?? "claude-opus-5-5",
    fastModel: env.ABI_MODEL_FAST ?? "claude-haiku-5-5",
    serverFallbacks: (env.ABI_SERVER_FALLBACKS ?? "true") !== "false",
    maxIterations: Number(env.ABI_MAX_ITERATIONS ?? 30),
    objectiveBudgetUsd: Number(env.ABI_OBJECTIVE_BUDGET_USD ?? 3),
    networkAllowlist: (env.ABI_NETWORK_ALLOWLIST ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  };
}

import path from "node:path";
import { loadDotEnv, readConfig } from "./config.js";
import { createBrain } from "./brain.js";
import { buildServer } from "./api/server.js";

loadDotEnv();
const cfg = readConfig();
if (cfg.host !== "127.0.0.1" && cfg.host !== "localhost" && process.env.ABI_ALLOW_REMOTE !== "true") {
  console.error(`Refusing to bind to ${cfg.host}. ABI binds to localhost by default; set ABI_ALLOW_REMOTE=true to override (not recommended).`);
  process.exit(1);
}

const brain = createBrain(cfg);
const recovered = brain.executive.recoverAfterRestart();
const app = await buildServer(brain, { staticDir: path.resolve("dist") });
await app.listen({ host: cfg.host, port: cfg.port });

const status = await brain.model.status();
console.log(`\n  ABI cognitive runtime listening on http://${cfg.host}:${cfg.port}`);
console.log(`  workspace: ${cfg.workspace}   autonomy: L${brain.policy.cfg.autonomy}   paused: ${brain.policy.paused}`);
console.log(`  models: deep=${cfg.deepModel} fast=${cfg.fastModel}  (${status.detail})`);
if (recovered.interrupted || recovered.unknownOutcomeTools) console.log(`  recovery: ${recovered.interrupted} interrupted objective(s), ${recovered.unknownOutcomeTools} tool call(s) with unknown outcome (not re-executed)`);

let closing = false;
const shutdown = async (sig: string) => {
  if (closing) return;
  closing = true;
  console.log(`\n  ${sig}: graceful shutdown…`);
  await app.close();
  brain.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

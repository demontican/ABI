// Runs the ABI backend (tsx watch) and the Vite dev server together. Ctrl+C stops both.
import { spawn } from "node:child_process";
const isWin = process.platform === "win32";
const npx = isWin ? "npx.cmd" : "npx";
const procs = [
  spawn(npx, ["tsx", "watch", "server/main.ts"], { stdio: "inherit", shell: isWin }),
  spawn(npx, ["vite", "--config", "web/vite.config.ts"], { stdio: "inherit", shell: isWin }),
];
const stop = () => { for (const p of procs) p.kill("SIGINT"); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const p of procs) p.on("exit", (c) => c && stop());
console.log("\n  ABI dev: UI http://127.0.0.1:5173  ·  API http://127.0.0.1:4317\n");

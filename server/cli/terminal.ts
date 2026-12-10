/**
 * ABI terminal interface. Talks to the SAME running brain as the web UI (HTTP + WebSocket),
 * so memory, objectives and events are shared. Start the server first (`npm run server`).
 */
import readline from "node:readline";

const base = process.env.ABI_URL ?? `http://127.0.0.1:${process.env.ABI_PORT ?? 4317}`;
const c = { dim: "\x1b[2m", cyan: "\x1b[36m", green: "\x1b[32m", red: "\x1b[31m", yellow: "\x1b[33m", reset: "\x1b[0m", bold: "\x1b[1m" };

async function api(path: string, method = "GET", body?: unknown) {
  const res = await fetch(base + path, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? res.statusText);
  return data as any;
}

let showEvents = true;
function connectEvents() {
  const ws = new WebSocket(base.replace(/^http/, "ws") + "/ws");
  ws.onmessage = (m) => {
    if (!showEvents) return;
    const e = JSON.parse(String(m.data));
    if (e.type === "runtime.status") return;
    const col = /failed|denied|stop/.test(e.type) ? c.red : /passed|completed|learned|granted/.test(e.type) ? c.green : /permission/.test(e.type) ? c.yellow : c.dim;
    process.stdout.write(`\r${col}  ⟡ ${e.region.padEnd(12)} ${e.type.padEnd(22)} ${e.summary.slice(0, 110)}${c.reset}\n`);
    rl.prompt(true);
  };
  ws.onclose = () => setTimeout(connectEvents, 2000);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: `${c.cyan}abi›${c.reset} ` });

const HELP = `Commands:
  /status            runtime status          /approvals        pending approvals
  /approve <id>      approve an action        /deny <id>        deny an action
  /objectives        list objectives          /cancel <id>      cancel objective   /resume <id>  resume interrupted
  /memory [query]    search memory            /forget <id>      delete a memory
  /stop              EMERGENCY STOP           /go               resume runtime
  /events on|off     toggle live event stream /quit
Anything else is sent to ABI as natural language.`;

async function handle(line: string) {
  const [cmd, ...rest] = line.trim().split(/\s+/);
  const arg = rest.join(" ");
  try {
    switch (cmd) {
      case "":
        return;
      case "/help":
        return console.log(HELP);
      case "/quit":
      case "/exit":
        process.exit(0);
      case "/status": {
        const s = await api("/api/status");
        return console.log(`${c.bold}${s.state.toUpperCase()}${c.reset} · L${s.autonomy} · paused=${s.paused} · ${s.models.deep}/${s.models.fast} (${s.models.status.detail}) · ${s.graph.nodeCount} nodes · $${s.usage.cost.toFixed(4)} · ${s.pendingApprovals} pending approvals`);
      }
      case "/approvals": {
        const a = await api("/api/approvals");
        return console.log(a.length ? a.map((x: any) => `  ${x.id}  ${x.tool}  (${x.reason})\n    ${x.input.slice(0, 200)}`).join("\n") : "  none");
      }
      case "/approve":
      case "/deny": {
        const r = await api(`/api/approvals/${arg}`, "POST", { approve: cmd === "/approve" });
        return console.log(`\n${c.bold}ABI:${c.reset} ${r.text}\n`);
      }
      case "/objectives": {
        const o = await api("/api/objectives");
        return console.log(o.slice(0, 20).map((x: any) => `  ${x.id}  [${x.status}]  ${x.title}`).join("\n") || "  none");
      }
      case "/cancel":
        await api(`/api/objectives/${arg}/cancel`, "POST");
        return console.log("  cancelled");
      case "/resume": {
        const r = await api(`/api/objectives/${arg}/resume`, "POST");
        return console.log(`\n${c.bold}ABI:${c.reset} ${r.text}\n`);
      }
      case "/memory": {
        const m = await api(`/api/memory${arg ? `?q=${encodeURIComponent(arg)}` : ""}`);
        return console.log(m.records.map((x: any) => `  ${x.id}  [${x.kind}] ${x.content.slice(0, 120)}`).join("\n") || "  none");
      }
      case "/forget":
        await api(`/api/memory/${arg}`, "DELETE");
        return console.log("  deleted");
      case "/stop":
        await api("/api/control/stop", "POST");
        return console.log(`${c.red}  EMERGENCY STOP engaged${c.reset}`);
      case "/go":
        await api("/api/control/resume", "POST");
        return console.log("  runtime resumed");
      case "/events":
        showEvents = arg !== "off";
        return console.log(`  events ${showEvents ? "on" : "off"}`);
      default: {
        const r = await api("/api/messages", "POST", { text: line });
        console.log(`\n${c.bold}ABI:${c.reset} ${r.text}\n`);
      }
    }
  } catch (e) {
    console.log(`${c.red}  error: ${(e as Error).message}${c.reset}`);
  }
}

const lines: string[] = [];
let busy = Promise.resolve();
rl.on("line", (line) => {
  lines.push(line);
  busy = busy.then(() => handle(line)).then(() => rl.prompt());
});
rl.on("close", () => void busy.then(() => process.exit(0)));
const ready = (async () => {
  try {
    const s = await api("/api/status");
    console.log(`${c.cyan}${c.bold}ABI${c.reset} terminal — connected to ${base} (${s.state}). /help for commands.\n`);
  } catch {
    console.error(`Cannot reach ABI at ${base}. Start it with: npm run server`);
    process.exit(1);
  }
  connectEvents();
  rl.prompt();
})();
busy = ready;

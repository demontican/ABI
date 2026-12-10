/**
 * Test 11 (backend half): graph/event scalability. Measures write throughput, slice/summary
 * query latency and event-bus emit latency at increasing graph sizes. Uses a temp DB.
 * Run: npm run bench:cortex
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../server/db.js";
import { CognitiveGraph } from "../server/graph/graph.js";
import { EventBus } from "../server/events/bus.js";
import { NODE_TYPES } from "../shared/cognition.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abi-bench-"));
const db = openDb(path.join(dir, "bench.db"));
const graph = new CognitiveGraph(db);
const bus = new EventBus(db);
const t = () => performance.now();
const rows: string[] = ["| nodes | edges | insert ms/1k nodes | slice(800) ms | summary ms | event emit µs (avg of 1000) |", "|---:|---:|---:|---:|---:|---:|"];
let ids: string[] = [];
for (const target of [1_000, 10_000, 50_000, 100_000]) {
  const add = target - ids.length;
  const t0 = t();
  db.transaction(() => {
    for (let i = 0; i < add; i++) {
      const id = graph.addNode({ type: NODE_TYPES[i % NODE_TYPES.length], label: `bench node ${ids.length}` });
      if (ids.length > 3) graph.connect(id, ids[Math.floor(Math.random() * ids.length)], "supports");
      ids.push(id);
    }
  })();
  const insertPer1k = ((t() - t0) / add) * 1000;
  const s0 = t();
  graph.slice({ limit: 800 });
  const slice = t() - s0;
  const m0 = t();
  graph.summary();
  const summ = t() - m0;
  const e0 = t();
  for (let i = 0; i < 1000; i++) bus.emit({ type: "memory.retrieved", region: "memory", nodeIds: [ids[i]], summary: "bench" });
  const emit = ((t() - e0) / 1000) * 1000;
  const edges = (db.prepare("SELECT COUNT(*) c FROM edges").get() as { c: number }).c;
  rows.push(`| ${target.toLocaleString()} | ${edges.toLocaleString()} | ${insertPer1k.toFixed(1)} | ${slice.toFixed(1)} | ${summ.toFixed(1)} | ${emit.toFixed(0)} |`);
}
console.log(rows.join("\n"));
db.close();
fs.rmSync(dir, { recursive: true, force: true });

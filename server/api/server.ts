import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import fastifyStatic from "@fastify/static";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Brain } from "../brain.js";
import { setSetting } from "../db.js";
import { REGIONS, REGION_INFO, type RegionId } from "../../shared/cognition.js";
import { MEMORY_KINDS } from "../memory/memory.js";
import { AttachmentError, MAX_UPLOAD_BYTES } from "../attachments/store.js";

const LOCAL_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export async function buildServer(brain: Brain, opts: { staticDir?: string; logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1_000_000 });
  await app.register(websocket);

  // DNS-rebinding & cross-site protection: only local Host, and same-origin (or no) Origin.
  app.addHook("onRequest", async (req, reply) => {
    const host = req.headers.host ?? "";
    if (!LOCAL_HOSTS.test(host)) return reply.code(403).send({ error: "forbidden host" });
    const origin = req.headers.origin;
    if (origin) {
      try {
        if (!LOCAL_HOSTS.test(new URL(origin).host)) return reply.code(403).send({ error: "forbidden origin" });
      } catch {
        return reply.code(403).send({ error: "bad origin" });
      }
    }
  });

  const { executive, db, bus, graph, memory, policy, tools, model } = brain;

  app.get("/api/status", async () => {
    const usage = db.prepare("SELECT COALESCE(SUM(input_tokens),0) input, COALESCE(SUM(output_tokens),0) output, COALESCE(SUM(cost_usd),0) cost, COUNT(*) calls FROM usage_log").get();
    const pending = db.prepare("SELECT COUNT(*) c FROM approvals WHERE status = 'pending'").get() as { c: number };
    return {
      name: "ABI",
      state: executive.runtimeState,
      paused: policy.paused,
      autonomy: policy.cfg.autonomy,
      models: { deep: executive.cfg.deepModel, fast: executive.cfg.fastModel, provider: model.provider, status: await model.status() },
      workspace: executive.cfg.workspace,
      usage,
      pendingApprovals: pending.c,
      graph: graph.summary(),
    };
  });

  app.post("/api/messages", async (req) => {
    const body = z
      .object({ text: z.string().max(20000).default(""), conversationId: z.string().max(64).optional(), attachments: z.array(z.string().max(64)).max(10).optional() })
      .refine((b) => b.text.trim().length > 0 || (b.attachments?.length ?? 0) > 0, "message needs text or an attachment")
      .parse(req.body);
    return executive.handleMessage(body.text, body.conversationId ?? "default", body.attachments ?? []);
  });
  app.get("/api/messages", async (req) => {
    const q = z.object({ conversationId: z.string().optional(), limit: z.coerce.number().optional() }).parse(req.query);
    const rows = db.prepare("SELECT * FROM (SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?) ORDER BY created_at ASC").all(q.conversationId ?? "default", q.limit ?? 100) as { id: string }[];
    const files = executive.attachments.forMessages(rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, attachments: (files[r.id] ?? []).map(({ id, name, kind, mime, bytes }) => ({ id, name, kind, mime, bytes })) }));
  });

  // ── attachments: raw upload (bytes are type-checked server-side), then referenced by id in a message ──
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: MAX_UPLOAD_BYTES + 1024 }, (_req, body, done) => done(null, body));
  app.post("/api/uploads", { bodyLimit: MAX_UPLOAD_BYTES + 1024 }, async (req, reply) => {
    const q = z.object({ name: z.string().min(1).max(255) }).parse(req.query);
    if (!Buffer.isBuffer(req.body)) return reply.code(415).send({ error: "send the file as application/octet-stream" });
    try {
      const a = executive.attachments.save({ name: q.name, data: req.body });
      return { id: a.id, name: a.name, kind: a.kind, mime: a.mime, bytes: a.bytes, sha256: a.sha256 };
    } catch (e) {
      if (e instanceof AttachmentError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });
  app.get("/api/attachments/:id/content", async (req, reply) => {
    const { id } = z.object({ id: z.string().max(64) }).parse(req.params);
    const a = executive.attachments.get(id);
    if (!a) return reply.code(404).send({ error: "not found" });
    reply.header("X-Content-Type-Options", "nosniff").header("Content-Security-Policy", "default-src 'none'; sandbox").header("Cache-Control", "private, max-age=3600");
    if (a.kind !== "image") reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(a.name)}`);
    return reply.type(a.kind === "text" ? "text/plain; charset=utf-8" : a.mime).send(fs.readFileSync(executive.attachments.absPath(a)));
  });

  // ── skills ──
  app.get("/api/skills", async () =>
    executive.skills.list().map(({ body, ...s }) => ({ ...s, enabled: !!s.enabled, bodyPreview: body.slice(0, 600), bodyBytes: Buffer.byteLength(body) })),
  );
  app.get("/api/skills/:name", async (req, reply) => {
    const { name } = z.object({ name: z.string().max(64) }).parse(req.params);
    const s = executive.skills.get(name);
    return s ? { ...s, enabled: !!s.enabled } : reply.code(404).send({ error: "not found" });
  });
  app.post("/api/skills/:name", async (req) => {
    const { name } = z.object({ name: z.string().max(64) }).parse(req.params);
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    executive.skills.setEnabled(name, enabled);
    return { name, enabled };
  });

  app.get("/api/events", async (req) => {
    const q = z.object({ after: z.coerce.number().optional(), objectiveId: z.string().optional(), limit: z.coerce.number().optional() }).parse(req.query);
    if (q.after === undefined && !q.objectiveId) return bus.recent(q.limit ?? 200);
    return bus.list({ afterSeq: q.after, objectiveId: q.objectiveId, limit: q.limit });
  });

  app.get("/api/graph/summary", async () => graph.summary());
  app.get("/api/graph", async (req) => {
    const q = z.object({ region: z.enum(REGIONS).optional(), limit: z.coerce.number().optional() }).parse(req.query);
    return graph.slice({ region: q.region, limit: q.limit });
  });
  app.get("/api/graph/node/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const node = graph.getNode(id);
    if (!node) return reply.code(404).send({ error: "not found" });
    const record = resolveRecord(brain, node.ref);
    const events = db.prepare("SELECT seq, type, ts, summary FROM events WHERE node_ids LIKE ? ORDER BY seq DESC LIMIT 30").all(`%${id}%`);
    return { node, record, ...graph.neighborhood(id), events };
  });

  app.get("/api/regions/:id", async (req, reply) => {
    const { id } = req.params as { id: RegionId };
    if (!REGIONS.includes(id)) return reply.code(404).send({ error: "unknown region" });
    const recent = db.prepare("SELECT seq, type, ts, summary, objective_id FROM events WHERE region = ? ORDER BY seq DESC LIMIT 25").all(id);
    const counts = graph.summary().regions[id];
    const nodes = graph.slice({ region: id, limit: 30 }).nodes;
    const activeObjectives = db.prepare("SELECT id, title, status FROM objectives WHERE status IN ('running','awaiting_approval','interrupted') ORDER BY updated_at DESC").all();
    return { id, ...REGION_INFO[id], counts, recentEvents: recent, recentNodes: nodes, activeObjectives };
  });

  app.get("/api/objectives", async () => db.prepare("SELECT id, title, status, complexity, iterations, cost_usd, created_at, updated_at, completed_at FROM objectives ORDER BY created_at DESC LIMIT 200").all());
  app.get("/api/objectives/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const o = db.prepare("SELECT id, title, request, interpretation, status, complexity, result, iterations, input_tokens, output_tokens, cost_usd, created_at, completed_at FROM objectives WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!o) return reply.code(404).send({ error: "not found" });
    const invocations = db.prepare("SELECT id, tool, status, risk, decision, input, substr(output,1,2000) output, error, started_at, finished_at FROM tool_invocations WHERE objective_id = ? ORDER BY started_at").all(id);
    const decisions = db.prepare("SELECT id, question, selected FROM decisions WHERE objective_id = ?").all(id);
    return { ...o, interpretation: o.interpretation ? JSON.parse(o.interpretation as string) : null, invocations, decisions, nodeId: graph.findByRef("objectives", id) };
  });
  app.post("/api/objectives/:id/cancel", async (req) => {
    executive.cancelObjective((req.params as { id: string }).id);
    return { ok: true };
  });
  app.post("/api/objectives/:id/resume", async (req) => executive.resumeObjective((req.params as { id: string }).id));

  app.get("/api/approvals", async () => db.prepare("SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at").all());
  app.post("/api/approvals/:id", async (req) => {
    const b = z.object({ approve: z.boolean() }).parse(req.body);
    return executive.resolveApproval((req.params as { id: string }).id, b.approve);
  });

  app.get("/api/decisions", async () => executive.decisions.list());
  app.get("/api/decisions/:id", async (req, reply) => executive.decisions.get((req.params as { id: string }).id) ?? reply.code(404).send({ error: "not found" }));

  app.get("/api/memory", async (req) => {
    const q = z.object({ q: z.string().optional(), kind: z.enum(MEMORY_KINDS).optional(), status: z.string().optional() }).parse(req.query);
    return { records: memory.list({ q: q.q, kind: q.kind, status: q.status }), stats: memory.stats() };
  });
  app.post("/api/memory", async (req) => {
    const b = z.object({ kind: z.enum(MEMORY_KINDS), content: z.string().min(1).max(4000), subjectKey: z.string().max(100).optional() }).parse(req.body);
    return memory.remember({ ...b, source: "user-direct" });
  });
  app.post("/api/memory/:id/correct", async (req) => memory.correct((req.params as { id: string }).id, z.object({ content: z.string().min(1) }).parse(req.body).content, "user-correction"));
  app.delete("/api/memory/:id", async (req) => ({ ok: memory.delete((req.params as { id: string }).id) }));

  app.get("/api/tools", async () => ({ tools: tools.describe(), autonomy: policy.cfg.autonomy, allowShell: policy.cfg.allowShell, networkAllowlist: policy.cfg.networkAllowlist }));
  app.get("/api/executions", async () => db.prepare("SELECT id, objective_id, tool, status, risk, decision, substr(input,1,300) input, error, started_at, finished_at FROM tool_invocations ORDER BY started_at DESC LIMIT 200").all());

  app.post("/api/control/stop", async () => {
    executive.emergencyStop();
    setSetting(db, "paused", true);
    return { ok: true, paused: true };
  });
  app.post("/api/control/resume", async () => {
    executive.resumeRuntime();
    setSetting(db, "paused", false);
    return { ok: true, paused: false };
  });
  app.post("/api/control/autonomy", async (req) => {
    const { level } = z.object({ level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]) }).parse(req.body);
    policy.cfg.autonomy = level;
    setSetting(db, "autonomy", level);
    return { ok: true, autonomy: level };
  });

  app.get("/ws", { websocket: true }, (socket) => {
    const unsub = bus.subscribe((e) => {
      if (socket.readyState === 1) socket.send(JSON.stringify(e));
    });
    socket.on("close", unsub);
  });

  app.setErrorHandler((err, _req, reply) => {
    const status = err instanceof z.ZodError ? 400 : (err as { statusCode?: number }).statusCode ?? 500;
    reply.code(status).send({ error: err instanceof z.ZodError ? "invalid request" : (err as Error).message });
  });

  if (opts.staticDir && fs.existsSync(path.join(opts.staticDir, "index.html"))) {
    await app.register(fastifyStatic, { root: opts.staticDir });
    app.setNotFoundHandler((req, reply) => (req.url.startsWith("/api") ? reply.code(404).send({ error: "not found" }) : reply.sendFile("index.html")));
  }
  return app;
}

function resolveRecord(brain: Brain, ref: { table: string; id: string | null } | null) {
  if (!ref?.id) return null;
  const baseId = ref.id.split("#")[0];
  switch (ref.table) {
    case "memories": {
      const m = brain.memory.get(baseId);
      return m && m.status !== "deleted" ? { table: "memories", ...m } : { table: "memories", deleted: true };
    }
    case "decisions":
      return { table: "decisions", ...brain.executive.decisions.get(baseId) };
    case "objectives":
      return { table: "objectives", ...(brain.db.prepare("SELECT id, title, status, request, result FROM objectives WHERE id = ?").get(baseId) as object) };
    case "tool_invocations":
      return { table: "tool_invocations", ...(brain.db.prepare("SELECT id, tool, status, decision, input, substr(output,1,3000) output, error, started_at, finished_at FROM tool_invocations WHERE id = ?").get(baseId) as object) };
    case "skills": {
      const s = brain.executive.skills.get(baseId);
      return s ? { table: "skills", ...s, body: s.body.slice(0, 3000) } : null;
    }
    case "attachments": {
      const a = brain.executive.attachments.get(baseId);
      return a ? { table: "attachments", ...a } : null;
    }
    case "messages":
      return { table: "messages", ...(brain.db.prepare("SELECT id, role, content, created_at FROM messages WHERE id = ?").get(baseId) as object) };
    default:
      return { table: ref.table, id: ref.id };
  }
}

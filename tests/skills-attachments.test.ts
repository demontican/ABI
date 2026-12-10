import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { makeBrain, intentStub, tempDir } from "./helpers.js";
import { ScriptedAdapter, text, toolCall } from "../server/models/scripted.js";
import { parseSkillMd } from "../server/skills/library.js";
import { safeFileName, sniff } from "../server/attachments/store.js";
import { buildServer } from "../server/api/server.js";

// 1x1 transparent PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

describe("Skill library", () => {
  it("parses SKILL.md frontmatter and rejects malformed skills", () => {
    const s = parseSkillMd('---\nname: "demo-skill"\ndescription: "Use when the user asks for a demo of things."\n---\n\n# Demo\nDo it.');
    expect(s.name).toBe("demo-skill");
    expect(s.body).toContain("# Demo");
    expect(() => parseSkillMd("# no frontmatter")).toThrow();
    expect(() => parseSkillMd('---\nname: "Bad Name"\ndescription: "long enough description"\n---\nbody')).toThrow();
    expect(() => parseSkillMd('---\nname: "ok"\ndescription: "long enough description"\n---\n')).toThrow();
  });

  it("imports the bundled socratic-tutor skill with provenance, idempotently", () => {
    const { brain } = makeBrain(new ScriptedAdapter(() => text("x")));
    const s = brain.executive.skills.get("socratic-tutor");
    expect(s).toBeTruthy();
    expect(s!.source).toContain("janestreet/agent_skills");
    expect(s!.license).toMatch(/^MIT/);
    expect(s!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(brain.graph.getNode(s!.node_id!)?.type).toBe("skill");
    expect(brain.executive.skills.syncRoot(path.resolve("skills")).every((r) => r.status === "unchanged")).toBe(true);
  });

  it("activates a skill chosen by Intent Intelligence, keeps it across turns, and never adds tools", async () => {
    const model = new ScriptedAdapter(() => text("첫 질문입니다: 재귀란 무엇일까요?"), intentStub("question", { skill: "socratic-tutor" }));
    const { brain } = makeBrain(model);
    await brain.executive.handleMessage("teach me recursion");
    expect(model.calls[0].system).toContain('<active_skill name="socratic-tutor"');
    expect(model.calls[0].tools).toBeUndefined();
    const ev = brain.bus.list({ limit: 500 }).find((e) => e.type === "skill.used");
    expect(ev?.data).toMatchObject({ skill: "socratic-tutor" });

    brain.executive.skills.setEnabled("socratic-tutor", false);
    await brain.executive.handleMessage("next question please");
    expect(model.calls[1].system).not.toContain("active_skill");
  });

  it("ignores skill names that are not installed", async () => {
    const model = new ScriptedAdapter(() => text("ok"), intentStub("question", { skill: "made-up-skill" }));
    const { brain } = makeBrain(model);
    await brain.executive.handleMessage("hello there friend");
    expect(model.calls[0].system).not.toContain("active_skill");
  });
});

describe("Attachments", () => {
  it("identifies files by their bytes, not their names", () => {
    expect(sniff(PNG)?.mime).toBe("image/png");
    expect(sniff(Buffer.from("%PDF-1.7\n..."))?.kind).toBe("pdf");
    expect(sniff(Buffer.from("const x = 1;\n"))?.kind).toBe("text");
    expect(sniff(Buffer.from([0x4d, 0x5a, 0x00, 0x01]))).toBeNull(); // binary (exe header)
    expect(safeFileName("../../etc/passwd")).toBe("passwd");
    expect(safeFileName("C:\\Users\\me\\사진 1.png")).toBe("사진 1.png");
  });

  it("stores uploads in the workspace and sends images to the model as vision input", async () => {
    const model = new ScriptedAdapter(() => text("투명한 1픽셀 이미지입니다."), intentStub("question"));
    const { brain, cfg } = makeBrain(model);
    const a = brain.executive.attachments.save({ name: "dot.png", data: PNG });
    expect(fs.existsSync(path.join(cfg.workspace, a.path))).toBe(true);
    const reply = await brain.executive.handleMessage("이 그림은 뭐야?", "default", [a.id]);
    expect(reply.status).toBe("answered");
    const last = model.calls[0].messages.at(-1)!;
    expect(Array.isArray(last.content)).toBe(true);
    const blocks = last.content as { type: string; source?: { media_type?: string } }[];
    expect(blocks[0]).toMatchObject({ type: "image", source: { media_type: "image/png" } });
    expect(blocks.at(-1)?.type).toBe("text");
    // a sent attachment cannot be re-used by another message
    await expect(brain.executive.handleMessage("again", "default", [a.id])).rejects.toThrow(/already sent/);
  });

  it("passes text files and PDFs into task objectives (resolved at call time, not stored in checkpoints)", async () => {
    const model = new ScriptedAdapter((_req, i) => (i === 0 ? toolCall("calculate", { expression: "1+1" }) : text("읽었습니다.")), intentStub("task"));
    const { brain } = makeBrain(model);
    const t = brain.executive.attachments.save({ name: "notes.md", data: Buffer.from("# Notes\nhello") });
    await brain.executive.handleMessage("요약해서 파일로 만들어줘", "default", [t.id]);
    const first = model.calls[0].messages[0].content as { type: string; source?: { type: string; data: string } }[];
    expect(first[0]).toMatchObject({ type: "document", source: { type: "text", data: "# Notes\nhello" } });
    const cp = brain.db.prepare("SELECT checkpoint FROM objectives ORDER BY created_at DESC LIMIT 1").get() as { checkpoint: string } | undefined;
    if (cp?.checkpoint) expect(cp.checkpoint).not.toContain("# Notes");
  });

  it("upload API enforces type and size, and messages list their attachments", async () => {
    const model = new ScriptedAdapter(() => text("ok"), intentStub("question"));
    const { brain } = makeBrain(model, { dir: tempDir() });
    const app = await buildServer(brain);
    const bad = await app.inject({ method: "POST", url: "/api/uploads?name=x.exe", headers: { host: "127.0.0.1", "content-type": "application/octet-stream" }, payload: Buffer.from([0x4d, 0x5a, 0, 1, 2]) });
    expect(bad.statusCode).toBe(400);
    const big = await app.inject({ method: "POST", url: "/api/uploads?name=big.png", headers: { host: "127.0.0.1", "content-type": "application/octet-stream" }, payload: Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]) });
    expect(big.statusCode).toBe(400);
    const ok = await app.inject({ method: "POST", url: "/api/uploads?name=dot.png", headers: { host: "127.0.0.1", "content-type": "application/octet-stream" }, payload: PNG });
    expect(ok.statusCode).toBe(200);
    const att = ok.json() as { id: string; kind: string };
    expect(att.kind).toBe("image");
    const sent = await app.inject({ method: "POST", url: "/api/messages", headers: { host: "127.0.0.1" }, payload: { text: "", attachments: [att.id] } });
    expect(sent.statusCode).toBe(200);
    const msgs = (await app.inject({ method: "GET", url: "/api/messages", headers: { host: "127.0.0.1" } })).json() as { role: string; attachments: { id: string }[] }[];
    expect(msgs.find((m) => m.role === "user")?.attachments[0].id).toBe(att.id);
    const img = await app.inject({ method: "GET", url: `/api/attachments/${att.id}/content`, headers: { host: "127.0.0.1" } });
    expect(img.headers["content-type"]).toBe("image/png");
    expect(img.headers["x-content-type-options"]).toBe("nosniff");
    const cross = await app.inject({ method: "POST", url: "/api/uploads?name=dot.png", headers: { host: "127.0.0.1", origin: "https://evil.example", "content-type": "application/octet-stream" }, payload: PNG });
    expect(cross.statusCode).toBe(403);
    await app.close();
  });
});

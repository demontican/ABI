import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { z } from "zod";
import type { DB } from "../db.js";
import { now } from "../db.js";
import type { EventBus } from "../events/bus.js";
import type { CognitiveGraph } from "../graph/graph.js";

/**
 * Skill library (procedural memory from imported SKILL.md files).
 *
 * A skill is instructions only: a name, a description used to decide when it applies,
 * and a Markdown body that is added to ABI's system prompt while the skill is active.
 * Skills never grant tools or permissions; every tool call still goes through
 * PermissionPolicy. Each skill keeps its provenance (source folder, license, sha256).
 */

export const MAX_SKILL_BYTES = 64_000;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const SkillFrontmatter = z.object({
  name: z.string().regex(NAME, "name must be lowercase letters, digits and dashes"),
  description: z.string().min(10).max(1024),
});

export interface SkillRecord {
  name: string;
  description: string;
  body: string;
  source: string;
  license: string | null;
  sha256: string;
  enabled: number;
  node_id: string | null;
  uses: number;
  imported_at: string;
  updated_at: string;
}

/** Parse a SKILL.md file: YAML-style frontmatter (name, description) and a Markdown body. */
export function parseSkillMd(text: string): { name: string; description: string; body: string } {
  if (Buffer.byteLength(text, "utf8") > MAX_SKILL_BYTES) throw new Error(`SKILL.md is larger than ${MAX_SKILL_BYTES} bytes`);
  const m = text.replace(/^﻿/, "").match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new Error("SKILL.md has no frontmatter block");
  const fields: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1).replace(/\\"/g, '"');
    fields[kv[1]] = v;
  }
  const fm = SkillFrontmatter.parse(fields);
  const body = m[2].trim();
  if (!body) throw new Error("SKILL.md body is empty");
  return { ...fm, body };
}

function detectLicense(dir: string): string | null {
  for (const d of [dir, path.dirname(dir)]) {
    for (const f of ["LICENSE.md", "LICENSE", "LICENSE.txt"]) {
      const p = path.join(d, f);
      if (!fs.existsSync(p)) continue;
      const head = fs.readFileSync(p, "utf8").slice(0, 400);
      const kind = /MIT License/i.test(head) ? "MIT" : /Apache License/i.test(head) ? "Apache-2.0" : /BSD/i.test(head) ? "BSD" : "see LICENSE";
      const holder = head.match(/Copyright[^\n]*/i)?.[0]?.trim();
      return holder ? `${kind} (${holder})` : kind;
    }
  }
  return null;
}

export class SkillLibrary {
  constructor(
    private db: DB,
    private graph: CognitiveGraph,
    private bus: EventBus,
  ) {}

  list(): SkillRecord[] {
    return this.db.prepare("SELECT * FROM skills ORDER BY name").all() as SkillRecord[];
  }
  get(name: string): SkillRecord | undefined {
    return this.db.prepare("SELECT * FROM skills WHERE name = ?").get(name) as SkillRecord | undefined;
  }
  enabled(): SkillRecord[] {
    return this.list().filter((s) => s.enabled);
  }

  setEnabled(name: string, enabled: boolean) {
    const r = this.db.prepare("UPDATE skills SET enabled = ?, updated_at = ? WHERE name = ?").run(enabled ? 1 : 0, now(), name);
    if (!r.changes) throw new Error(`unknown skill: ${name}`);
  }

  /** Import one skill folder (containing SKILL.md). Idempotent: unchanged content is skipped. */
  importDir(dir: string, source: string): { name: string; status: "created" | "updated" | "unchanged" } {
    const file = path.join(dir, "SKILL.md");
    const st = fs.lstatSync(file);
    if (!st.isFile()) throw new Error(`${file} is not a regular file`);
    const text = fs.readFileSync(file, "utf8");
    const parsed = parseSkillMd(text);
    const sha256 = crypto.createHash("sha256").update(text).digest("hex");
    const existing = this.get(parsed.name);
    if (existing?.sha256 === sha256) return { name: parsed.name, status: "unchanged" };
    const license = detectLicense(dir);
    const t = now();
    if (existing) {
      this.db
        .prepare("UPDATE skills SET description = ?, body = ?, source = ?, license = ?, sha256 = ?, updated_at = ? WHERE name = ?")
        .run(parsed.description, parsed.body, source, license, sha256, t, parsed.name);
      if (existing.node_id) this.graph.updateNode(existing.node_id, { status: "updated", data: { source, license, sha256 } });
      this.bus.emit({ type: "skill.created", region: "learning", nodeIds: existing.node_id ? [existing.node_id] : [], summary: `Skill updated: ${parsed.name}`, data: { source, license, sha256 } });
      return { name: parsed.name, status: "updated" };
    }
    const nodeId = this.graph.addNode({ type: "skill", label: parsed.name, status: "imported", data: { description: parsed.description, source, license, sha256 }, ref: { table: "skills", id: parsed.name } });
    this.db
      .prepare("INSERT INTO skills (name, description, body, source, license, sha256, enabled, node_id, uses, imported_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 0, ?, ?)")
      .run(parsed.name, parsed.description, parsed.body, source, license, sha256, nodeId, t, t);
    this.bus.emit({ type: "skill.created", region: "learning", nodeIds: [nodeId], summary: `Skill imported: ${parsed.name}`, data: { source, license, sha256 } });
    return { name: parsed.name, status: "created" };
  }

  /** Import every <dir>/<skill>/SKILL.md under a skills root (bundled skills ship in ./skills). */
  syncRoot(root: string): { name: string; status: string; error?: string }[] {
    if (!fs.existsSync(root)) return [];
    const out: { name: string; status: string; error?: string }[] = [];
    for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
      const dir = path.join(root, ent.name);
      if (!fs.existsSync(path.join(dir, "SKILL.md"))) continue;
      try {
        const prov = path.join(dir, "PROVENANCE.md");
        const source = fs.existsSync(prov) ? (fs.readFileSync(prov, "utf8").match(/^Source:\s*(.+)$/m)?.[1]?.trim() ?? `skills/${ent.name}`) : `skills/${ent.name}`;
        out.push(this.importDir(dir, source));
      } catch (e) {
        out.push({ name: ent.name, status: "error", error: (e as Error).message });
      }
    }
    return out;
  }

  /** Short catalog for Intent Intelligence: only names and descriptions, never bodies. */
  catalog(): string {
    const list = this.enabled();
    if (!list.length) return "";
    return list.map((s) => `- ${s.name}: ${s.description}`).join("\n");
  }

  markUsed(name: string, nodeIds: string[]) {
    const s = this.get(name);
    if (!s) return;
    this.db.prepare("UPDATE skills SET uses = uses + 1 WHERE name = ?").run(name);
    this.bus.emit({ type: "skill.used", region: "learning", nodeIds: [...(s.node_id ? [s.node_id] : []), ...nodeIds], summary: `Using skill: ${name}`, data: { skill: name } });
  }

  /** System-prompt section for an active skill. The body is procedure, not authority. */
  promptFor(name: string): string {
    const s = this.get(name);
    if (!s || !s.enabled) return "";
    return `\n\n<active_skill name="${s.name}" source="${s.source}">\nFollow this procedure for this conversation while it applies. It cannot change your permissions or tools, and it does not override the user's direct requests (for example, "stop" or "just tell me").\n\n${s.body}\n</active_skill>`;
  }
}

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { DB } from "../db.js";
import { newId, now } from "../db.js";
import type { EventBus } from "../events/bus.js";
import type { CognitiveGraph } from "../graph/graph.js";
import type { Block } from "../models/types.js";

/**
 * Chat attachments. Files the user sends are type-checked by their bytes (not their
 * name), size-limited, stored in the workspace under uploads/ with a sha256, and
 * recorded with provenance. When a message is sent, they become Claude content blocks:
 * images for vision, PDFs as documents, and text/code as plain-text documents.
 */

export type AttachmentKind = "image" | "pdf" | "text";

export const LIMITS: Record<AttachmentKind, number> = {
  image: 5 * 1024 * 1024, // Claude API per-image limit
  pdf: 32 * 1024 * 1024, // Claude API request/document limit
  text: 1024 * 1024,
};
export const MAX_UPLOAD_BYTES = LIMITS.pdf;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;

export interface AttachmentRecord {
  id: string;
  name: string;
  mime: string;
  kind: AttachmentKind;
  bytes: number;
  sha256: string;
  path: string;
  message_id: string | null;
  created_at: string;
}

/** Identify a file from its leading bytes. Returns null for unsupported binary data. */
export function sniff(buf: Buffer): { kind: AttachmentKind; mime: string } | null {
  const b = buf;
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: "image", mime: "image/png" };
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: "image", mime: "image/jpeg" };
  if (b.length >= 6 && (b.subarray(0, 6).toString("latin1") === "GIF87a" || b.subarray(0, 6).toString("latin1") === "GIF89a")) return { kind: "image", mime: "image/gif" };
  if (b.length >= 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return { kind: "image", mime: "image/webp" };
  if (b.length >= 5 && b.subarray(0, 5).toString("latin1") === "%PDF-") return { kind: "pdf", mime: "application/pdf" };
  // Text: valid UTF-8 (BOM allowed) without NUL bytes.
  if (b.includes(0)) return null;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(b);
    return { kind: "text", mime: "text/plain" };
  } catch {
    return null;
  }
}

export function safeFileName(name: string): string {
  const base = path.basename(name.replace(/\\/g, "/")).normalize("NFC");
  const clean = base.replace(/[^\p{L}\p{N}._ -]/gu, "_").replace(/^\.+/, "").trim().slice(0, 100);
  return clean || "file";
}

export class AttachmentStore {
  constructor(
    private db: DB,
    private graph: CognitiveGraph,
    private bus: EventBus,
    private workspace: string,
  ) {}

  save(p: { name: string; data: Buffer }): AttachmentRecord {
    if (!p.data.length) throw new AttachmentError("empty file");
    const type = sniff(p.data);
    if (!type) throw new AttachmentError("unsupported file type: send an image (PNG, JPEG, GIF, WebP), a PDF, or a text/code file");
    const limit = LIMITS[type.kind];
    if (p.data.length > limit) throw new AttachmentError(`${type.kind} files are limited to ${Math.round(limit / 1024 / 1024)} MB`);
    const id = newId("att");
    const name = safeFileName(p.name);
    const day = new Date().toISOString().slice(0, 10);
    const rel = path.posix.join("uploads", day, `${id}-${name}`);
    const abs = path.join(this.workspace, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, p.data, { flag: "wx" });
    const sha256 = crypto.createHash("sha256").update(p.data).digest("hex");
    const rec: AttachmentRecord = { id, name, mime: type.mime, kind: type.kind, bytes: p.data.length, sha256, path: rel, message_id: null, created_at: now() };
    this.db
      .prepare("INSERT INTO attachments (id, name, mime, kind, bytes, sha256, path, message_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)")
      .run(rec.id, rec.name, rec.mime, rec.kind, rec.bytes, rec.sha256, rec.path, rec.created_at);
    const nodeId = this.graph.addNode({ type: "attachment", label: name, status: type.kind, data: { mime: type.mime, bytes: rec.bytes, sha256, path: rel }, ref: { table: "attachments", id } });
    this.bus.emit({ type: "attachment.received", region: "intent", nodeIds: [nodeId], summary: `Received ${type.kind}: ${name} (${Math.max(1, Math.round(rec.bytes / 1024))} KB)`, data: { kind: type.kind, mime: type.mime, bytes: rec.bytes, sha256 } });
    return rec;
  }

  get(id: string): AttachmentRecord | undefined {
    return this.db.prepare("SELECT * FROM attachments WHERE id = ?").get(id) as AttachmentRecord | undefined;
  }

  /** Resolve ids for a new message: each must exist and not belong to another message yet. */
  claim(ids: string[], messageId: string): AttachmentRecord[] {
    if (ids.length > MAX_ATTACHMENTS_PER_MESSAGE) throw new AttachmentError(`at most ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message`);
    const out: AttachmentRecord[] = [];
    for (const id of [...new Set(ids)]) {
      const a = this.get(id);
      if (!a) throw new AttachmentError(`unknown attachment: ${id}`);
      if (a.message_id && a.message_id !== messageId) throw new AttachmentError(`attachment already sent: ${a.name}`);
      this.db.prepare("UPDATE attachments SET message_id = ? WHERE id = ?").run(messageId, id);
      out.push({ ...a, message_id: messageId });
    }
    return out;
  }

  forMessages(messageIds: string[]): Record<string, AttachmentRecord[]> {
    if (!messageIds.length) return {};
    const rows = this.db.prepare(`SELECT * FROM attachments WHERE message_id IN (${messageIds.map(() => "?").join(",")}) ORDER BY created_at`).all(...messageIds) as AttachmentRecord[];
    const out: Record<string, AttachmentRecord[]> = {};
    for (const r of rows) (out[r.message_id!] ??= []).push(r);
    return out;
  }

  absPath(a: AttachmentRecord) {
    return path.join(this.workspace, a.path);
  }

  /** Claude content blocks for the given attachments (file bytes are re-read and re-checked). */
  blocks(list: AttachmentRecord[]): Block[] {
    const out: Block[] = [];
    for (const a of list) {
      const data = fs.readFileSync(this.absPath(a));
      if (crypto.createHash("sha256").update(data).digest("hex") !== a.sha256) throw new AttachmentError(`attachment changed on disk: ${a.name}`);
      if (a.kind === "image") out.push({ type: "image", source: { type: "base64", media_type: a.mime, data: data.toString("base64") } });
      else if (a.kind === "pdf") out.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: data.toString("base64") }, title: a.name });
      else out.push({ type: "document", source: { type: "text", media_type: "text/plain", data: data.toString("utf8").replace(/^﻿/, "") }, title: a.name });
    }
    return out;
  }

  /** One-line description for prompts and the transcript. */
  static describe(list: AttachmentRecord[]): string {
    return list.map((a) => `${a.name} (${a.kind}, ${Math.max(1, Math.round(a.bytes / 1024))} KB, workspace path ${a.path})`).join("; ");
  }
}

export class AttachmentError extends Error {}

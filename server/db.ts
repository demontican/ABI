import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export type DB = Database.Database;

/**
 * Ordered, append-only migrations. Never edit an applied migration; add a new one.
 */
const MIGRATIONS: string[] = [
  /* 1: core schema */ `
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    v INTEGER NOT NULL,
    type TEXT NOT NULL,
    ts TEXT NOT NULL,
    region TEXT NOT NULL,
    from_region TEXT,
    objective_id TEXT,
    node_ids TEXT NOT NULL,
    summary TEXT NOT NULL,
    data TEXT
  );
  CREATE INDEX idx_events_obj ON events(objective_id);
  CREATE INDEX idx_events_type ON events(type);

  CREATE TABLE nodes (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    region TEXT NOT NULL,
    label TEXT NOT NULL,
    status TEXT,
    data TEXT,
    ref_table TEXT,
    ref_id TEXT,
    weight REAL NOT NULL DEFAULT 1,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_nodes_region ON nodes(region, archived);
  CREATE INDEX idx_nodes_type ON nodes(type);

  CREATE TABLE edges (
    id TEXT PRIMARY KEY,
    src TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    dst TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    weight REAL NOT NULL DEFAULT 1,
    evidence TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(src, dst, type)
  );
  CREATE INDEX idx_edges_src ON edges(src);
  CREATE INDEX idx_edges_dst ON edges(dst);

  CREATE TABLE memories (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    subject_key TEXT,
    content_hash TEXT NOT NULL,
    source TEXT NOT NULL,
    provenance TEXT,
    confidence TEXT,
    privacy TEXT NOT NULL DEFAULT 'normal',
    relevance REAL NOT NULL DEFAULT 1,
    use_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    superseded_by TEXT,
    objective_id TEXT,
    expires_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_used_at TEXT
  );
  CREATE INDEX idx_mem_kind ON memories(kind, status);
  CREATE INDEX idx_mem_subject ON memories(subject_key, status);
  CREATE INDEX idx_mem_hash ON memories(content_hash);
  CREATE VIRTUAL TABLE memories_fts USING fts5(content, memory_id UNINDEXED, tokenize = 'unicode61');

  CREATE TABLE objectives (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    request TEXT NOT NULL,
    interpretation TEXT,
    status TEXT NOT NULL,
    complexity TEXT,
    checkpoint TEXT,
    result TEXT,
    iterations INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  );

  CREATE TABLE tool_invocations (
    id TEXT PRIMARY KEY,
    objective_id TEXT,
    tool TEXT NOT NULL,
    input TEXT NOT NULL,
    status TEXT NOT NULL,
    risk TEXT NOT NULL,
    decision TEXT NOT NULL,
    output TEXT,
    error TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT
  );

  CREATE TABLE approvals (
    id TEXT PRIMARY KEY,
    objective_id TEXT,
    invocation_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    input TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    resolved_at TEXT
  );

  CREATE TABLE decisions (
    id TEXT PRIMARY KEY,
    objective_id TEXT,
    question TEXT NOT NULL,
    alternatives TEXT NOT NULL,
    selected TEXT NOT NULL,
    rationale TEXT NOT NULL,
    criteria TEXT,
    evidence TEXT,
    assumptions TEXT,
    risks TEXT,
    authorization TEXT,
    outcome TEXT,
    revised_by TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    objective_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_messages_conv ON messages(conversation_id, created_at);

  CREATE TABLE usage_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    objective_id TEXT,
    model TEXT NOT NULL,
    purpose TEXT NOT NULL,
    input_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    cost_usd REAL NOT NULL,
    latency_ms INTEGER NOT NULL,
    ts TEXT NOT NULL
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  /* 2: indexes from Test 11 profiling (slice ordering, cluster summary) */ `
  CREATE INDEX idx_nodes_created ON nodes(archived, created_at);
  CREATE INDEX idx_nodes_summary ON nodes(archived, region, type);
  CREATE INDEX idx_nodes_ref ON nodes(ref_table, ref_id);
  `,
  /* 3: skill library (imported SKILL.md procedures) and chat attachments */ `
  CREATE TABLE skills (
    name TEXT PRIMARY KEY,
    description TEXT NOT NULL,
    body TEXT NOT NULL,
    source TEXT NOT NULL,
    license TEXT,
    sha256 TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    node_id TEXT,
    uses INTEGER NOT NULL DEFAULT 0,
    imported_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE attachments (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    kind TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    path TEXT NOT NULL,
    message_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_attachments_message ON attachments(message_id);
  `,
];

export function openDb(file: string): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("synchronous = NORMAL");
  migrate(db);
  return db;
}

function migrate(db: DB) {
  db.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)");
  const row = db.prepare("SELECT version FROM schema_version").get() as { version: number } | undefined;
  let current = row?.version ?? 0;
  if (!row) db.prepare("INSERT INTO schema_version (version) VALUES (0)").run();
  for (let i = current; i < MIGRATIONS.length; i++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[i]);
      db.prepare("UPDATE schema_version SET version = ?").run(i + 1);
    })();
    current = i + 1;
  }
}

export const now = () => new Date().toISOString();

let counter = 0;
/** Sortable, collision-resistant id: <prefix>_<time36><counter36><rand>. */
export function newId(prefix: string): string {
  counter = (counter + 1) % 1296;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36).padStart(2, "0")}${rand}`;
}

export function getSetting<T>(db: DB, key: string, fallback: T): T {
  const r = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return r ? (JSON.parse(r.value) as T) : fallback;
}
export function setSetting(db: DB, key: string, value: unknown) {
  db.prepare("INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    key,
    JSON.stringify(value),
  );
}

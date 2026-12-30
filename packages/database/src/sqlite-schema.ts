const created = "TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))"
export const applicationSchema = `
CREATE TABLE boards(id TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL, tiles TEXT NOT NULL DEFAULT '[]');
CREATE TABLE threads(id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, updated_at ${created}, automation_id TEXT UNIQUE, deleted_at TEXT);
CREATE TABLE automations(
  id TEXT PRIMARY KEY NOT NULL, chat_id TEXT NOT NULL REFERENCES threads(id), revision INTEGER NOT NULL,
  enabled INTEGER NOT NULL, next_run_at TEXT, baseline TEXT, cursor TEXT NOT NULL DEFAULT '[]', created_at ${created}
);
CREATE TABLE automation_revisions(
  automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL, spec TEXT NOT NULL, created_at ${created}, PRIMARY KEY(automation_id,revision)
);
CREATE TABLE runs(
  id TEXT PRIMARY KEY NOT NULL, chat_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL UNIQUE, input TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
  automation_id TEXT, revision INTEGER, trial INTEGER NOT NULL DEFAULT 0, available_at ${created},
  lease TEXT, expires_at TEXT, attempt INTEGER NOT NULL DEFAULT 0, created_at ${created}, finished_at TEXT,
  blocks TEXT NOT NULL DEFAULT '[]', disclosure_snapshot TEXT, sequence INTEGER NOT NULL DEFAULT 0,
  model TEXT, usage TEXT, error TEXT, decision TEXT
);
CREATE INDEX thread_history ON runs(chat_id,created_at,id);
CREATE INDEX automation_history ON runs(automation_id,created_at);
CREATE INDEX pending_runs ON runs(available_at,id) WHERE status='queued';
CREATE UNIQUE INDEX thread_running ON runs(chat_id) WHERE status='running';
CREATE TABLE run_events(
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, sequence INTEGER NOT NULL,
  payload TEXT NOT NULL, created_at ${created}, PRIMARY KEY(run_id,sequence)
);
CREATE TABLE preferences(id TEXT PRIMARY KEY NOT NULL,config TEXT NOT NULL);
CREATE TABLE watchlist(code TEXT PRIMARY KEY NOT NULL,name TEXT NOT NULL,note TEXT NOT NULL);
CREATE TABLE notifications(
  run_id TEXT PRIMARY KEY NOT NULL REFERENCES runs(id) ON DELETE CASCADE, title TEXT NOT NULL,
  created_at ${created}, read_at TEXT
);

CREATE TABLE documents (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  source TEXT NOT NULL,
  code TEXT CHECK (code GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]'),
  published_at TEXT,
  scope TEXT NOT NULL CHECK (scope IN ('personal', 'chat', 'automation')),
  scope_id TEXT,
  format TEXT NOT NULL CHECK (format IN ('pdf', 'text')),
  series_key TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  sha256 TEXT NOT NULL,
  pages INTEGER NOT NULL CHECK (pages > 0),
  allow_embedding INTEGER NOT NULL DEFAULT 0 CHECK (allow_embedding IN (0, 1)),
  embedding_model TEXT,
  created_at ${created},
  UNIQUE (series_key, revision),
  CHECK ((scope = 'personal') = (scope_id IS NULL)),
  CHECK (allow_embedding OR embedding_model IS NULL)
);
CREATE INDEX documents_visibility_idx ON documents (scope, scope_id, code, published_at DESC);
CREATE TABLE document_chunks (
  rowid INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  page INTEGER NOT NULL CHECK (page > 0),
  ordinal INTEGER NOT NULL CHECK (ordinal > 0),
  body TEXT NOT NULL,
  keywords TEXT NOT NULL,
  embedding BLOB,
  UNIQUE (document_id, page, ordinal)
);
CREATE VIRTUAL TABLE document_chunks_fts USING fts5(keywords, content='document_chunks');
CREATE TRIGGER document_chunks_insert AFTER INSERT ON document_chunks BEGIN
  INSERT INTO document_chunks_fts(rowid, keywords) VALUES (new.rowid, new.keywords);
END;
CREATE TRIGGER document_chunks_delete AFTER DELETE ON document_chunks BEGIN
  INSERT INTO document_chunks_fts(document_chunks_fts, rowid, keywords) VALUES ('delete', old.rowid, old.keywords);
END;
CREATE TABLE memories (
  id TEXT PRIMARY KEY NOT NULL,
  content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 2000),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at ${created},
  updated_at ${created}
);`

export const marketSchema = `
CREATE TABLE entries (
  namespace TEXT NOT NULL, code TEXT NOT NULL, day TEXT NOT NULL, version TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL, fetched_at ${created},
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  PRIMARY KEY (namespace,code,day,version)
);
CREATE INDEX market_cache_eviction
  ON entries (fetched_at,namespace,code,day,version);`

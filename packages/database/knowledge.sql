CREATE TABLE IF NOT EXISTS app.documents (
  id text PRIMARY KEY,
  title text NOT NULL,
  source text NOT NULL,
  code text CHECK (code ~ '^[0-9]{6}$'),
  published_at date,
  scope text NOT NULL CHECK (scope IN ('personal', 'chat', 'automation')),
  scope_id text,
  format text NOT NULL CHECK (format IN ('pdf', 'text')),
  series_key text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  sha256 text NOT NULL,
  pages integer NOT NULL CHECK (pages > 0),
  allow_embedding boolean NOT NULL DEFAULT false,
  embedding_model text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (series_key, revision),
  CHECK ((scope = 'personal') = (scope_id IS NULL)),
  CHECK (allow_embedding OR embedding_model IS NULL)
);

CREATE INDEX IF NOT EXISTS documents_visibility_idx
  ON app.documents (scope, scope_id, code, published_at DESC);

CREATE TABLE IF NOT EXISTS app.document_chunks (
  id text PRIMARY KEY,
  document_id text NOT NULL REFERENCES app.documents (id) ON DELETE CASCADE,
  page integer NOT NULL CHECK (page > 0),
  ordinal integer NOT NULL CHECK (ordinal > 0),
  body text NOT NULL,
  keywords tsvector NOT NULL,
  embedding vector,
  UNIQUE (document_id, page, ordinal)
);

CREATE INDEX IF NOT EXISTS document_chunks_keywords_idx
  ON app.document_chunks USING gin (keywords);

CREATE TABLE IF NOT EXISTS app.memories (
  id text PRIMARY KEY,
  content text NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 2000),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

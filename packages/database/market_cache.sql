CREATE SCHEMA IF NOT EXISTS market_cache;

CREATE TABLE IF NOT EXISTS market_cache.entries (
    namespace text NOT NULL,
    code text NOT NULL,
    day date NOT NULL,
    version text NOT NULL DEFAULT '',
    payload jsonb NOT NULL,
    fetched_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    size_bytes integer NOT NULL CHECK (size_bytes > 0),
    PRIMARY KEY (namespace, code, day, version)
);

CREATE INDEX IF NOT EXISTS market_cache_eviction
    ON market_cache.entries (fetched_at, namespace, code, day, version);

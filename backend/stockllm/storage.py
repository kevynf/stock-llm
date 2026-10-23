from __future__ import annotations

import json
import os
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator


SQLITE_CONNECT_TIMEOUT_SECONDS = 10.0
SQLITE_BUSY_TIMEOUT_MS = 10_000

_temporary_data_lock = threading.RLock()
_write_locks: dict[str, threading.Lock] = {}
_write_locks_guard = threading.Lock()

_wal_ready: set[str] = set()
_wal_guard = threading.Lock()


def data_dir() -> Path:
    configured = os.getenv("STOCKLLM_DATA_DIR")
    if configured:
        path = Path(configured)
    elif os.getenv("STOCKLLM_PACKAGED") == "1":
        local_app_data = os.getenv("LOCALAPPDATA")
        path = Path(local_app_data) / "StockLLM" if local_app_data else Path.home() / ".stockllm"
    else:
        path = Path(__file__).resolve().parents[2] / "user_data"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _path_lock(path: Path) -> threading.Lock:
    """Return a per-target lock so unrelated cache files never block each other."""
    key = str(path.resolve()) if path.is_absolute() else str(path)
    with _write_locks_guard:
        lock = _write_locks.get(key)
        if lock is None:
            lock = threading.Lock()
            _write_locks[key] = lock
        return lock


@contextmanager
def cache_write_lock() -> Iterator[None]:
    """Serialize temporary-cache writes across local threads and processes."""
    with _temporary_data_lock:
        lock_path = data_dir() / ".temporary-data.lock"
        with lock_path.open("a+b") as handle:
            if os.name == "nt":
                import msvcrt

                handle.seek(0)
                if handle.read(1) == b"":
                    handle.write(b"\0")
                    handle.flush()
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
                try:
                    yield
                finally:
                    handle.seek(0)
                    msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
                try:
                    yield
                finally:
                    fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


@contextmanager
def atomic_cache_write(path: Path, *, process_lock: bool = True) -> Iterator[Path]:
    """Yield a temporary cache path and replace the target only after a full write.

    Writers of different targets never serialize on each other: the in-process
    lock is per destination path. The cross-process lock is only taken when
    requested, because a single global file lock turns every concurrent cache
    write into a serial section.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(
        f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp"
    )
    with _path_lock(path):
        guard = cache_write_lock() if process_lock else _null_context()
        with guard:
            try:
                yield temporary
                _replace_with_retry(temporary, path)
            finally:
                temporary.unlink(missing_ok=True)


@contextmanager
def _null_context() -> Iterator[None]:
    yield


def _replace_with_retry(source: Path, target: Path, attempts: int = 5) -> None:
    """Replace a file, tolerating transient sharing violations on Windows."""
    last_error: OSError | None = None
    for attempt in range(attempts):
        try:
            source.replace(target)
            return
        except OSError as exc:
            last_error = exc
            if attempt == attempts - 1:
                break
            import time

            time.sleep(0.02 * (attempt + 1))
    assert last_error is not None
    raise last_error


def read_json_cache(path: Path) -> dict | None:
    """Return a valid JSON object from a cache, treating corruption as a miss."""
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError):
        return None
    return payload if isinstance(payload, dict) else None


def _close_thread_connections() -> None:
    """Kept for API compatibility; connections are no longer cached per thread."""
    return None


class SQLiteStore:
    SCHEMA_VERSION = 2

    def __init__(self, path: Path | None = None) -> None:
        self.path = path or data_dir() / "stockllm.db"
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._initialize()

    def _configure(self, connection: sqlite3.Connection) -> None:
        """Apply connection pragmas, switching to WAL only once per database file.

        ``journal_mode=WAL`` and the page cache are persistent-ish settings whose
        pragma round trip costs several milliseconds under WAL, so they are only
        issued when a connection is created for a newly seen database file.
        """
        connection.execute(f"PRAGMA busy_timeout={SQLITE_BUSY_TIMEOUT_MS}")
        connection.execute("PRAGMA foreign_keys=ON")
        key = str(self.path)
        with _wal_guard:
            needs_setup = key not in _wal_ready
        if needs_setup:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("PRAGMA synchronous=FULL")
            connection.execute("PRAGMA cache_size=-64000")
            connection.execute("PRAGMA temp_store=MEMORY")
            with _wal_guard:
                _wal_ready.add(key)

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.path, timeout=SQLITE_CONNECT_TIMEOUT_SECONDS)
        connection.row_factory = sqlite3.Row
        try:
            self._configure(connection)
            yield connection
        except BaseException:
            connection.rollback()
            raise
        else:
            connection.commit()
        finally:
            connection.close()

    def _initialize(self) -> None:
        with self.connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS selection_runs (
                    id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    payload TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS run_events (
                    run_id TEXT NOT NULL,
                    sequence INTEGER NOT NULL,
                    event_type TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    PRIMARY KEY (run_id, sequence)
                );
                CREATE TABLE IF NOT EXISTS chats (
                    id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    run_id TEXT,
                    stock_code TEXT
                );
                CREATE TABLE IF NOT EXISTS chat_messages (
                    id TEXT PRIMARY KEY,
                    chat_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    tool_traces TEXT NOT NULL,
                    FOREIGN KEY(chat_id) REFERENCES chats(id)
                );
                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS schema_meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS watchlist (
                    code TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    note TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_run_events_run_sequence
                    ON run_events(run_id, sequence);
                CREATE INDEX IF NOT EXISTS idx_chat_messages_chat_created
                    ON chat_messages(chat_id, created_at);
                """
            )
            version_row = connection.execute(
                "SELECT value FROM schema_meta WHERE key='version'"
            ).fetchone()
            version = int(version_row["value"]) if version_row else 0
            if version > self.SCHEMA_VERSION:
                raise RuntimeError(
                    f"Database schema version {version} is newer than supported version {self.SCHEMA_VERSION}"
                )
            if version < self.SCHEMA_VERSION:
                self._migrate(connection, version)

    def _migrate(self, connection: sqlite3.Connection, version: int) -> None:
        """Apply additive migrations in one transaction before recording the version."""
        if version < 1:
            connection.execute(
                "INSERT OR IGNORE INTO schema_meta(key, value) VALUES ('version', '1')"
            )
            version = 1
        if version < 2:
            # A summary column kept in the wide payload table still forces SQLite
            # to read the full row pages, so summaries live in their own narrow
            # table where a list query touches only a few hundred pages.
            connection.execute(
                "CREATE TABLE IF NOT EXISTS selection_run_summaries ("
                "run_id TEXT PRIMARY KEY, "
                "created_at TEXT NOT NULL, "
                "status TEXT, "
                "summary TEXT NOT NULL)"
            )
            self._backfill_summaries(connection)
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_run_summaries_created "
                "ON selection_run_summaries(created_at DESC)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_selection_runs_created "
                "ON selection_runs(created_at DESC)"
            )
            connection.execute("CREATE INDEX IF NOT EXISTS idx_chats_run ON chats(run_id)")
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_chats_stock ON chats(stock_code)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_chats_created ON chats(created_at DESC)"
            )
        connection.execute(
            "INSERT INTO schema_meta(key, value) VALUES ('version', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (str(self.SCHEMA_VERSION),),
        )

    @staticmethod
    def _backfill_summaries(connection: sqlite3.Connection) -> None:
        """Derive the lightweight list projection for rows written before v2."""
        rows = connection.execute(
            "SELECT r.id AS id, r.created_at AS created_at, r.payload AS payload "
            "FROM selection_runs r "
            "LEFT JOIN selection_run_summaries s ON s.run_id = r.id "
            "WHERE s.run_id IS NULL"
        ).fetchall()
        updates: list[tuple[str, str, str | None, str]] = []
        for row in rows:
            try:
                payload = json.loads(row["payload"])
            except (TypeError, ValueError):
                continue
            if not isinstance(payload, dict):
                continue
            status = payload.get("status")
            updates.append((
                row["id"],
                row["created_at"],
                status if isinstance(status, str) else None,
                json.dumps(build_run_summary(payload), ensure_ascii=False),
            ))
        if updates:
            connection.executemany(
                "INSERT OR REPLACE INTO selection_run_summaries"
                "(run_id, created_at, status, summary) VALUES (?, ?, ?, ?)",
                updates,
            )


SUMMARY_FIELDS = (
    "id",
    "created_at",
    "status",
    "candidate_count",
    "excluded_count",
    "provider",
    "request",
    "ai_selection",
    "error",
)


def build_run_summary(payload: dict) -> dict:
    """Project a stored run onto the fields the history list renders.

    The summary keeps every field of the public ``SelectionRun`` contract except
    the candidate detail list, which is the only part that grows with pool size.
    """
    summary = {key: payload.get(key) for key in SUMMARY_FIELDS if key in payload}
    summary["candidates"] = []
    return summary

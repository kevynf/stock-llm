from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
from collections.abc import Iterable, Iterator, Sequence
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from ..storage import data_dir

SCHEMA_VERSION = 1
DEFAULT_BUDGET_BYTES = 512 * 1024 * 1024


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(value: datetime | None = None) -> str:
    return (value or _now()).isoformat()


SCHEMA = """
CREATE TABLE IF NOT EXISTS daily_bar (
    code TEXT NOT NULL,
    date TEXT NOT NULL,
    open REAL,
    high REAL,
    low REAL,
    close REAL NOT NULL,
    volume REAL,
    amount REAL,
    pct_chg REAL,
    turn REAL,
    pe_ttm REAL,
    pb_mrq REAL,
    ps_ttm REAL,
    pcf_ncf_ttm REAL,
    is_st TEXT,
    trade_status TEXT,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (code, date)
);

CREATE TABLE IF NOT EXISTS bar_sync (
    code TEXT PRIMARY KEY,
    covered_from TEXT NOT NULL,
    covered_to TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS financial_period (
    code TEXT NOT NULL,
    stat_date TEXT NOT NULL,
    pub_date TEXT,
    year INTEGER NOT NULL,
    quarter INTEGER NOT NULL,
    roe_avg REAL,
    yoy_ni REAL,
    mb_revenue REAL,
    liability_to_asset REAL,
    cfo_to_np REAL,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (code, stat_date)
);

CREATE TABLE IF NOT EXISTS financial_sync (
    code TEXT PRIMARY KEY,
    covered_to TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS instrument_industry (
    code TEXT PRIMARY KEY,
    industry TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trade_calendar (
    date TEXT PRIMARY KEY,
    is_trading_day INTEGER NOT NULL,
    fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS content_item (
    url TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    content_level TEXT NOT NULL,
    published_at TEXT NOT NULL,
    publisher TEXT NOT NULL,
    channel TEXT NOT NULL,
    source TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS external_document (
    url_hash TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    resolved_url TEXT NOT NULL,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    document_type TEXT NOT NULL,
    truncated INTEGER NOT NULL,
    fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS negative_cache (
    key TEXT PRIMARY KEY,
    reason TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cache_meta (
    namespace TEXT PRIMARY KEY,
    bytes INTEGER NOT NULL DEFAULT 0,
    entries INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_daily_bar_date ON daily_bar(date);
CREATE INDEX IF NOT EXISTS idx_financial_pub ON financial_period(code, pub_date);
CREATE INDEX IF NOT EXISTS idx_content_code ON content_item(code, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_content_fetched ON content_item(fetched_at);
CREATE INDEX IF NOT EXISTS idx_external_fetched ON external_document(fetched_at);
"""

_VERSION_KEY = "cache_schema_version"


class CacheStore:
    """SQLite-backed structured cache, physically separate from user data."""

    def __init__(self, path: Path | None = None) -> None:
        self.path = path or data_dir() / "stockllm-cache.db"
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._guard = threading.Lock()
        self._initialized = False
        self.initialize()

    # -- connection -----------------------------------------------------

    def _configure(self, connection: sqlite3.Connection) -> None:
        connection.execute("PRAGMA busy_timeout=10000")
        connection.execute("PRAGMA foreign_keys=ON")
        # The cache is disposable; NORMAL keeps writes fast without risking
        # corruption of user data (which lives in a different database).
        connection.execute("PRAGMA synchronous=NORMAL")
        connection.execute("PRAGMA cache_size=-32000")

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.path, timeout=10.0)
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

    def initialize(self) -> None:
        with self._guard:
            if self._initialized:
                return
            with self.connect() as connection:
                connection.execute("PRAGMA journal_mode=WAL")
                connection.executescript(SCHEMA)
                row = connection.execute(
                    "SELECT bytes FROM cache_meta WHERE namespace=?",
                    (_VERSION_KEY,),
                ).fetchone()
                version = int(row["bytes"]) if row else 0
                if version > SCHEMA_VERSION:
                    raise RuntimeError(
                        f"Cache schema version {version} is newer than supported {SCHEMA_VERSION}"
                    )
                connection.execute(
                    "INSERT INTO cache_meta(namespace, bytes, entries, updated_at) "
                    "VALUES (?, ?, 0, ?) ON CONFLICT(namespace) DO UPDATE SET bytes=excluded.bytes",
                    (_VERSION_KEY, SCHEMA_VERSION, _iso()),
                )
            self._initialized = True

    def reset(self) -> None:
        """Drop every cached row. Used by the storage-clear action and tests."""
        with self.connect() as connection:
            for table in (
                "daily_bar",
                "bar_sync",
                "financial_period",
                "financial_sync",
                "instrument_industry",
                "trade_calendar",
                "content_item",
                "external_document",
                "negative_cache",
                "cache_meta",
            ):
                connection.execute(f"DELETE FROM {table}")
        self._initialized = False
        self.initialize()

    # -- freshness ------------------------------------------------------

    def is_fresh(self, namespace: str, ttl_seconds: int | None) -> bool:
        """Report whether a namespace was populated within its TTL."""
        if ttl_seconds is None:
            with self.connect() as connection:
                row = connection.execute(
                    "SELECT entries FROM cache_meta WHERE namespace=?", (namespace,)
                ).fetchone()
            return bool(row and row["entries"])
        with self.connect() as connection:
            row = connection.execute(
                "SELECT updated_at FROM cache_meta WHERE namespace=?", (namespace,)
            ).fetchone()
        if not row or not row["updated_at"]:
            return False
        try:
            updated = datetime.fromisoformat(row["updated_at"])
        except ValueError:
            return False
        return _now() - updated <= timedelta(seconds=ttl_seconds)

    def touch(self, namespace: str) -> None:
        with self.connect() as connection:
            connection.execute(
                "INSERT INTO cache_meta(namespace, bytes, entries, updated_at) VALUES (?, 0, 0, ?) "
                "ON CONFLICT(namespace) DO UPDATE SET updated_at=excluded.updated_at",
                (namespace, _iso()),
            )

    def invalidate(self, namespace: str) -> None:
        with self.connect() as connection:
            connection.execute("DELETE FROM cache_meta WHERE namespace=?", (namespace,))

    # -- daily bars -----------------------------------------------------

    def bars_covered(self, code: str) -> tuple[date, date] | None:
        with self.connect() as connection:
            row = connection.execute(
                "SELECT covered_from, covered_to FROM bar_sync WHERE code=?", (code,)
            ).fetchone()
        if not row:
            return None
        try:
            return date.fromisoformat(row["covered_from"]), date.fromisoformat(row["covered_to"])
        except ValueError:
            return None

    def bars_fetched_at(self, code: str) -> datetime | None:
        """Return when this instrument's bars were last refreshed."""
        with self.connect() as connection:
            row = connection.execute(
                "SELECT fetched_at FROM bar_sync WHERE code=?", (code,)
            ).fetchone()
        if not row or not row["fetched_at"]:
            return None
        try:
            return datetime.fromisoformat(row["fetched_at"])
        except ValueError:
            return None

    def save_bars(self, code: str, rows: Sequence[dict], covered_from: date, covered_to: date) -> None:
        if not rows:
            return
        stamp = _iso()
        payload = [
            (
                code,
                str(row.get("date") or row.get("day") or ""),
                _float(row.get("open")),
                _float(row.get("high")),
                _float(row.get("low")),
                _float(row.get("close")) or 0.0,
                _float(row.get("volume")),
                _float(row.get("amount")),
                _float(row.get("pctChg") if "pctChg" in row else row.get("pct_chg")),
                _float(row.get("turn")),
                _float(row.get("peTTM") if "peTTM" in row else row.get("pe_ttm")),
                _float(row.get("pbMRQ") if "pbMRQ" in row else row.get("pb_mrq")),
                _float(row.get("psTTM") if "psTTM" in row else row.get("ps_ttm")),
                _float(row.get("pcfNcfTTM") if "pcfNcfTTM" in row else row.get("pcf_ncf_ttm")),
                _text(row.get("isST") if "isST" in row else row.get("is_st")),
                _text(row.get("tradestatus") if "tradestatus" in row else row.get("trade_status")),
                stamp,
            )
            for row in rows
        ]
        with self.connect() as connection:
            connection.executemany(
                "INSERT INTO daily_bar(code, date, open, high, low, close, volume, amount, "
                "pct_chg, turn, pe_ttm, pb_mrq, ps_ttm, pcf_ncf_ttm, is_st, trade_status, fetched_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(code, date) DO UPDATE SET open=excluded.open, high=excluded.high, "
                "low=excluded.low, close=excluded.close, volume=excluded.volume, "
                "amount=excluded.amount, pct_chg=excluded.pct_chg, turn=excluded.turn, "
                "pe_ttm=excluded.pe_ttm, pb_mrq=excluded.pb_mrq, ps_ttm=excluded.ps_ttm, "
                "pcf_ncf_ttm=excluded.pcf_ncf_ttm, is_st=excluded.is_st, "
                "trade_status=excluded.trade_status, fetched_at=excluded.fetched_at",
                payload,
            )
            existing = connection.execute(
                "SELECT covered_from, covered_to FROM bar_sync WHERE code=?", (code,)
            ).fetchone()
            merged_from = covered_from
            if existing:
                try:
                    merged_from = min(merged_from, date.fromisoformat(existing["covered_from"]))
                except ValueError:
                    pass
            merged_to = covered_to
            if existing:
                try:
                    merged_to = max(merged_to, date.fromisoformat(existing["covered_to"]))
                except ValueError:
                    pass
            connection.execute(
                "INSERT INTO bar_sync(code, covered_from, covered_to, fetched_at) VALUES (?, ?, ?, ?) "
                "ON CONFLICT(code) DO UPDATE SET covered_from=excluded.covered_from, "
                "covered_to=excluded.covered_to, fetched_at=excluded.fetched_at",
                (code, merged_from.isoformat(), merged_to.isoformat(), stamp),
            )
            self._bump(connection, "daily_bar", len(payload))

    def load_bars(self, code: str, start: date, end: date) -> list[dict]:
        with self.connect() as connection:
            rows = connection.execute(
                "SELECT date, open, high, low, close, volume, amount, pct_chg, turn, "
                "pe_ttm, pb_mrq, ps_ttm, pcf_ncf_ttm, is_st, trade_status "
                "FROM daily_bar WHERE code=? AND date BETWEEN ? AND ? ORDER BY date",
                (code, start.isoformat(), end.isoformat()),
            ).fetchall()
        return [dict(row) for row in rows]

    # -- financials -----------------------------------------------------

    def financial_checked_at(self, code: str) -> datetime | None:
        with self.connect() as connection:
            row = connection.execute(
                "SELECT fetched_at FROM financial_sync WHERE code=?", (code,)
            ).fetchone()
        if not row:
            return None
        try:
            return datetime.fromisoformat(row["fetched_at"])
        except ValueError:
            return None

    def save_financials(self, code: str, periods: Iterable[dict], covered_to: date) -> None:
        stamp = _iso()
        payload = [
            (
                code,
                str(item["stat_date"]),
                _text(item.get("pub_date")),
                int(item["year"]),
                int(item["quarter"]),
                _float(item.get("roe_avg")),
                _float(item.get("yoy_ni")),
                _float(item.get("mb_revenue")),
                _float(item.get("liability_to_asset")),
                _float(item.get("cfo_to_np")),
                stamp,
            )
            for item in periods
        ]
        with self.connect() as connection:
            if payload:
                connection.executemany(
                    "INSERT INTO financial_period(code, stat_date, pub_date, year, quarter, "
                    "roe_avg, yoy_ni, mb_revenue, liability_to_asset, cfo_to_np, fetched_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                    "ON CONFLICT(code, stat_date) DO UPDATE SET pub_date=excluded.pub_date, "
                    "roe_avg=excluded.roe_avg, yoy_ni=excluded.yoy_ni, "
                    "mb_revenue=excluded.mb_revenue, "
                    "liability_to_asset=excluded.liability_to_asset, "
                    "cfo_to_np=excluded.cfo_to_np, fetched_at=excluded.fetched_at",
                    payload,
                )
                self._bump(connection, "financial", len(payload))
            connection.execute(
                "INSERT INTO financial_sync(code, covered_to, fetched_at) VALUES (?, ?, ?) "
                "ON CONFLICT(code) DO UPDATE SET covered_to=excluded.covered_to, "
                "fetched_at=excluded.fetched_at",
                (code, covered_to.isoformat(), stamp),
            )

    def load_financials(self, code: str, as_of: date) -> list[dict]:
        """Return periods already published on ``as_of``, newest report first."""
        with self.connect() as connection:
            rows = connection.execute(
                "SELECT stat_date, pub_date, year, quarter, roe_avg, yoy_ni, mb_revenue, "
                "liability_to_asset, cfo_to_np FROM financial_period "
                "WHERE code=? AND (pub_date IS NULL OR pub_date <= ?) "
                "ORDER BY stat_date DESC",
                (code, as_of.isoformat()),
            ).fetchall()
        return [dict(row) for row in rows]

    # -- industry -------------------------------------------------------

    def load_industry(self, code: str, ttl_seconds: int | None) -> str | None:
        with self.connect() as connection:
            row = connection.execute(
                "SELECT industry, fetched_at FROM instrument_industry WHERE code=?", (code,)
            ).fetchone()
        if not row:
            return None
        if ttl_seconds is not None:
            try:
                fetched = datetime.fromisoformat(row["fetched_at"])
            except ValueError:
                return None
            if _now() - fetched > timedelta(seconds=ttl_seconds):
                return None
        return str(row["industry"])

    def save_industry(self, code: str, industry: str) -> None:
        with self.connect() as connection:
            connection.execute(
                "INSERT INTO instrument_industry(code, industry, fetched_at) VALUES (?, ?, ?) "
                "ON CONFLICT(code) DO UPDATE SET industry=excluded.industry, "
                "fetched_at=excluded.fetched_at",
                (code, industry, _iso()),
            )
            self._bump(connection, "industry", 1)

    # -- trade calendar -------------------------------------------------

    def trading_day(self, day: date) -> bool | None:
        with self.connect() as connection:
            row = connection.execute(
                "SELECT is_trading_day FROM trade_calendar WHERE date=?", (day.isoformat(),)
            ).fetchone()
        return bool(row["is_trading_day"]) if row else None

    def save_trading_days(self, days: dict[date, bool]) -> None:
        if not days:
            return
        stamp = _iso()
        with self.connect() as connection:
            connection.executemany(
                "INSERT INTO trade_calendar(date, is_trading_day, fetched_at) VALUES (?, ?, ?) "
                "ON CONFLICT(date) DO UPDATE SET is_trading_day=excluded.is_trading_day",
                [(day.isoformat(), int(flag), stamp) for day, flag in days.items()],
            )
            self._bump(connection, "trade_calendar", len(days))

    # -- content --------------------------------------------------------

    def load_content(self, code: str, as_of: date) -> tuple[list[dict], datetime | None]:
        with self.connect() as connection:
            rows = connection.execute(
                "SELECT url, kind, title, summary, content_level, published_at, publisher, "
                "channel, source, fetched_at FROM content_item "
                "WHERE code=? AND published_at <= ? ORDER BY published_at DESC LIMIT 40",
                (code, as_of.isoformat()),
            ).fetchall()
        if not rows:
            return [], None
        items = [dict(row) for row in rows]
        newest = max(
            (item["fetched_at"] for item in items),
            key=lambda value: value or "",
            default=None,
        )
        try:
            fetched_at = datetime.fromisoformat(newest) if newest else None
        except ValueError:
            fetched_at = None
        return items, fetched_at

    def save_content(self, code: str, items: Iterable[dict]) -> None:
        stamp = _iso()
        payload = [
            (
                item["url"],
                code,
                item["kind"],
                item["title"],
                item.get("summary", ""),
                item.get("content_level", "title"),
                item["published_at"],
                item.get("publisher", "未注明"),
                item.get("channel", ""),
                item.get("source", "AKShare"),
                item.get("fetched_at") or stamp,
            )
            for item in items
            if item.get("url")
        ]
        if not payload:
            return
        with self.connect() as connection:
            connection.executemany(
                "INSERT INTO content_item(url, code, kind, title, summary, content_level, "
                "published_at, publisher, channel, source, fetched_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(url) DO UPDATE SET summary=excluded.summary, "
                "fetched_at=excluded.fetched_at",
                payload,
            )
            self._bump(connection, "content", len(payload))

    # -- external documents ---------------------------------------------

    def load_document(self, url_hash: str, ttl_seconds: int | None) -> dict | None:
        with self.connect() as connection:
            row = connection.execute(
                "SELECT url, resolved_url, title, text, document_type, truncated, fetched_at "
                "FROM external_document WHERE url_hash=?",
                (url_hash,),
            ).fetchone()
        if not row:
            return None
        if ttl_seconds is not None:
            try:
                fetched = datetime.fromisoformat(row["fetched_at"])
            except ValueError:
                return None
            if _now() - fetched > timedelta(seconds=ttl_seconds):
                return None
        payload = dict(row)
        payload["truncated"] = bool(payload["truncated"])
        return payload

    def save_document(self, url_hash: str, payload: dict) -> None:
        with self.connect() as connection:
            connection.execute(
                "INSERT INTO external_document(url_hash, url, resolved_url, title, text, "
                "document_type, truncated, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(url_hash) DO UPDATE SET title=excluded.title, text=excluded.text, "
                "resolved_url=excluded.resolved_url, fetched_at=excluded.fetched_at",
                (
                    url_hash,
                    payload["source_url"],
                    payload["resolved_url"],
                    payload["title"],
                    payload["text"],
                    payload["document_type"],
                    int(bool(payload.get("truncated"))),
                    payload["fetched_at"],
                ),
            )
            self._bump(connection, "external_document", 1)

    # -- negative cache -------------------------------------------------

    def negative(self, key: str) -> str | None:
        with self.connect() as connection:
            row = connection.execute(
                "SELECT reason FROM negative_cache WHERE key=? AND expires_at > ?",
                (key, _iso()),
            ).fetchone()
        return str(row["reason"]) if row else None

    def save_negative(self, key: str, reason: str, ttl_seconds: int = 60) -> None:
        with self.connect() as connection:
            connection.execute(
                "INSERT INTO negative_cache(key, reason, expires_at) VALUES (?, ?, ?) "
                "ON CONFLICT(key) DO UPDATE SET reason=excluded.reason, "
                "expires_at=excluded.expires_at",
                (key, reason, _iso(_now() + timedelta(seconds=ttl_seconds))),
            )

    def clear_negative(self, key: str) -> None:
        with self.connect() as connection:
            connection.execute("DELETE FROM negative_cache WHERE key=?", (key,))

    # -- budget ---------------------------------------------------------

    def prune(self, budget_bytes: int | None = None) -> dict:
        """Evict the oldest cache rows until the database fits the budget."""
        limit = budget_bytes or int(
            os.getenv("STOCKLLM_CACHE_BUDGET_MB", str(DEFAULT_BUDGET_BYTES // (1024 * 1024)))
        ) * 1024 * 1024
        size = self._estimated_bytes()
        evicted = {"bytes_freed": 0, "documents": 0, "contents": 0, "bars": 0}
        if size <= limit:
            return evicted
        with self.connect() as connection:
            # Large objects first: external documents dominate the footprint.
            rows = connection.execute(
                "SELECT url_hash, length(text) AS size, fetched_at FROM external_document "
                "ORDER BY fetched_at ASC"
            ).fetchall()
            freed = 0
            removed = 0
            for row in rows:
                if size - freed <= limit:
                    break
                connection.execute("DELETE FROM external_document WHERE url_hash=?", (row["url_hash"],))
                freed += int(row["size"] or 0)
                removed += 1
            evicted["documents"] = removed
            evicted["bytes_freed"] += freed
            size -= freed
            if size > limit:
                # Then drop bars older than two years; point-in-time history
                # beyond that is rarely studied and cheap to refetch.
                cutoff = (_now() - timedelta(days=730)).date().isoformat()
                cursor = connection.execute("DELETE FROM daily_bar WHERE date < ?", (cutoff,))
                evicted["bars"] = cursor.rowcount or 0
                connection.execute("DELETE FROM bar_sync WHERE covered_to < ?", (cutoff,))
            connection.execute(
                "DELETE FROM negative_cache WHERE expires_at <= ?", (_iso(),)
            )
            self._refresh_meta(connection)
        evicted["bytes_after"] = self._disk_bytes()
        return evicted

    def _disk_bytes(self) -> int:
        """Include the WAL sidecar so stats reflect the real footprint."""
        total = 0
        for suffix in ("", "-wal"):
            candidate = self.path.with_name(self.path.name + suffix)
            if candidate.exists():
                total += candidate.stat().st_size
        return total

    def _estimated_bytes(self) -> int:
        """Estimate logical payload size, which is what pruning actually frees.

        Under WAL the main file lags behind unless a checkpoint runs, so file
        size alone would never trigger eviction in a short-lived session.
        """
        with self.connect() as connection:
            def measure(sql: str) -> int:
                row = connection.execute(sql).fetchone()
                return int(row[0] or 0) if row else 0

            documents = measure("SELECT COALESCE(SUM(length(text) + length(title) + length(url)), 0) FROM external_document")
            content = measure("SELECT COALESCE(SUM(length(title) + length(summary) + length(url)), 0) FROM content_item")
            bars = measure("SELECT COUNT(*) FROM daily_bar") * 120
            financials = measure("SELECT COUNT(*) FROM financial_period") * 120
        return max(self._disk_bytes(), documents + content + bars + financials)

    def statistics(self) -> dict:
        with self.connect() as connection:
            def count(table: str) -> int:
                row = connection.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()
                return int(row["n"]) if row else 0

            return {
                "path": str(self.path),
                "bytes": self._estimated_bytes(),
                "daily_bars": count("daily_bar"),
                "instruments": count("bar_sync"),
                "financial_periods": count("financial_period"),
                "industries": count("instrument_industry"),
                "calendar_days": count("trade_calendar"),
                "content_items": count("content_item"),
                "documents": count("external_document"),
                "negative_entries": count("negative_cache"),
            }

    def _bump(self, connection: sqlite3.Connection, namespace: str, entries: int) -> None:
        connection.execute(
            "INSERT INTO cache_meta(namespace, bytes, entries, updated_at) VALUES (?, 0, ?, ?) "
            "ON CONFLICT(namespace) DO UPDATE SET entries=entries+excluded.entries, "
            "updated_at=excluded.updated_at",
            (namespace, entries, _iso()),
        )

    @staticmethod
    def _refresh_meta(connection: sqlite3.Connection) -> None:
        connection.execute(
            "UPDATE cache_meta SET entries=("
            "SELECT COUNT(*) FROM daily_bar), updated_at=? WHERE namespace='daily_bar'",
            (_iso(),),
        )


def _float(value: object) -> float | None:
    try:
        result = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return result if result == result and result not in (float("inf"), float("-inf")) else None


def _text(value: object) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


_store: CacheStore | None = None
_store_guard = threading.Lock()


def cache_store() -> CacheStore:
    """Return the process-wide cache store, creating it on first use."""
    global _store
    with _store_guard:
        if _store is None:
            _store = CacheStore()
        return _store


def reset_cache_store(path: Path | None = None) -> CacheStore:
    """Replace the process-wide store. Intended for tests and data resets."""
    global _store
    with _store_guard:
        _store = CacheStore(path)
        return _store


def dump_json(payload: dict) -> str:
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))

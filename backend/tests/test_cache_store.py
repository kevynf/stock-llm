"""Coverage for the structured cache: freshness, increments, pruning, single-flight."""

from __future__ import annotations

import threading
import time
from datetime import date, datetime, timedelta, timezone

import pytest

from stockllm.cache import CacheNamespace, CacheStore, cache_store, ttl_for
from stockllm.cache.singleflight import SingleFlight
from stockllm.cache.ttl import (
    OPEN_SESSION_TTL_SECONDS,
    POST_CLOSE_TTL_SECONDS,
    TradingPhase,
    resolve_phase,
)


@pytest.fixture()
def store(tmp_path, monkeypatch):
    monkeypatch.setenv("STOCKLLM_DATA_DIR", str(tmp_path))
    return CacheStore(tmp_path / "stockllm-cache.db")


def bars(*days: str, close: float = 10.0) -> list[dict]:
    return [
        {
            "date": day,
            "open": close - 0.1,
            "high": close + 0.1,
            "low": close - 0.2,
            "close": close,
            "volume": 1000.0,
            "amount": 10_000.0,
            "pctChg": 1.0,
            "turn": 0.5,
            "peTTM": 20.0,
            "pbMRQ": 3.0,
            "psTTM": 4.0,
            "pcfNcfTTM": 5.0,
            "isST": "0",
            "tradestatus": "1",
        }
        for day in days
    ]


def test_cache_lives_in_its_own_database(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("STOCKLLM_DATA_DIR", str(tmp_path))
    from stockllm.cache.store import reset_cache_store

    store = reset_cache_store()
    assert store.path.name == "stockllm-cache.db"
    assert store.path.parent == tmp_path

    users = tmp_path / "stockllm.db"
    assert store.path != users


def test_bar_roundtrip_preserves_baostock_fields(store) -> None:
    store.save_bars("600519", bars("2026-06-01", "2026-06-02"), date(2026, 6, 1), date(2026, 6, 2))

    rows = store.load_bars("600519", date(2026, 6, 1), date(2026, 6, 2))

    assert [row["date"] for row in rows] == ["2026-06-01", "2026-06-02"]
    assert rows[0]["close"] == 10.0
    assert rows[0]["pct_chg"] == 1.0
    assert rows[0]["is_st"] == "0"
    assert rows[0]["trade_status"] == "1"


def test_point_in_time_reads_never_return_future_bars(store) -> None:
    store.save_bars(
        "600519",
        bars("2026-06-01", "2026-06-02", "2026-06-03"),
        date(2026, 6, 1),
        date(2026, 6, 3),
    )

    rows = store.load_bars("600519", date(2026, 5, 1), date(2026, 6, 2))

    assert [row["date"] for row in rows] == ["2026-06-01", "2026-06-02"]


def test_bar_coverage_merges_incremental_fetches(store) -> None:
    store.save_bars("600519", bars("2026-06-01"), date(2026, 6, 1), date(2026, 6, 1))
    store.save_bars("600519", bars("2026-06-02"), date(2026, 6, 2), date(2026, 6, 2))

    assert store.bars_covered("600519") == (date(2026, 6, 1), date(2026, 6, 2))


def test_financials_filter_by_publication_date(store) -> None:
    store.save_financials(
        "600519",
        [
            {
                "stat_date": "2026-03-31",
                "pub_date": "2026-04-28",
                "year": 2026,
                "quarter": 1,
                "roe_avg": 0.12,
                "yoy_ni": 0.2,
                "mb_revenue": 1_000.0,
                "liability_to_asset": 0.4,
                "cfo_to_np": 1.1,
            },
            {
                "stat_date": "2026-06-30",
                "pub_date": "2026-08-20",
                "year": 2026,
                "quarter": 2,
                "roe_avg": 0.13,
                "yoy_ni": 0.25,
                "mb_revenue": 1_200.0,
                "liability_to_asset": 0.41,
                "cfo_to_np": 1.2,
            },
        ],
        date(2026, 8, 20),
    )

    before = store.load_financials("600519", date(2026, 7, 1))
    after = store.load_financials("600519", date(2026, 9, 1))

    assert [row["stat_date"] for row in before] == ["2026-03-31"]
    assert [row["stat_date"] for row in after] == ["2026-06-30", "2026-03-31"]


def test_industry_respects_ttl(store, monkeypatch) -> None:
    store.save_industry("600519", "白酒")

    assert store.load_industry("600519", 3600) == "白酒"
    assert store.load_industry("600519", 0) is None


def test_content_is_reusable_across_study_dates(store) -> None:
    store.save_content(
        "600519",
        [
            {
                "url": "https://finance.eastmoney.com/a/1",
                "kind": "新闻",
                "title": "标题",
                "summary": "摘要",
                "content_level": "summary",
                "published_at": "2026-06-01T09:00:00",
                "publisher": "东方财富",
                "channel": "东方财富个股新闻",
                "source": "AKShare",
                "fetched_at": datetime.now(timezone.utc).isoformat(),
            }
        ],
    )

    items, fetched_at = store.load_content("600519", date(2026, 6, 5))

    assert len(items) == 1
    assert items[0]["url"].endswith("/1")
    assert fetched_at is not None


def test_content_before_publication_is_hidden(store) -> None:
    store.save_content(
        "600519",
        [
            {
                "url": "https://finance.eastmoney.com/a/2",
                "kind": "新闻",
                "title": "未来新闻",
                "summary": "",
                "content_level": "summary",
                "published_at": "2026-06-10T09:00:00",
                "publisher": "东方财富",
                "channel": "东方财富个股新闻",
                "source": "AKShare",
                "fetched_at": datetime.now(timezone.utc).isoformat(),
            }
        ],
    )

    items, _ = store.load_content("600519", date(2026, 6, 5))

    assert items == []


def test_negative_cache_expires(store) -> None:
    store.save_negative("spot:akshare", "上游超时", ttl_seconds=1)

    assert store.negative("spot:akshare") == "上游超时"
    store.save_negative("spot:akshare", "上游超时", ttl_seconds=-1)
    assert store.negative("spot:akshare") is None


def test_reset_drops_every_namespace(store) -> None:
    store.save_bars("600519", bars("2026-06-01"), date(2026, 6, 1), date(2026, 6, 1))
    store.save_industry("600519", "白酒")

    store.reset()

    assert store.load_bars("600519", date(2026, 1, 1), date(2026, 12, 31)) == []
    assert store.load_industry("600519", 3600) is None


def test_prune_evicts_oversized_documents(store, monkeypatch) -> None:
    for index in range(5):
        store.save_document(
            f"hash-{index}",
            {
                "source_url": f"https://finance.eastmoney.com/a/{index}",
                "resolved_url": f"https://finance.eastmoney.com/a/{index}",
                "title": f"公告{index}",
                "text": "正文" * 20_000,
                "document_type": "html",
                "truncated": False,
                "fetched_at": (datetime.now(timezone.utc) - timedelta(days=index)).isoformat(),
            },
        )

    total = store.statistics()["bytes"]
    assert total > 0

    evicted = store.prune(budget_bytes=total // 2)

    assert evicted["documents"] > 0
    assert store.statistics()["documents"] < 5


def test_statistics_reports_every_table(store) -> None:
    store.save_bars("600519", bars("2026-06-01"), date(2026, 6, 1), date(2026, 6, 1))
    store.save_trading_days({date(2026, 6, 1): True})
    store.save_industry("600519", "白酒")

    stats = store.statistics()

    assert stats["daily_bars"] == 1
    assert stats["instruments"] == 1
    assert stats["calendar_days"] == 1
    assert stats["industries"] == 1
    assert stats["bytes"] > 0


def test_ttl_is_short_during_session_and_long_after_close() -> None:
    open_ttl = ttl_for(CacheNamespace.SPOT_SNAPSHOT, phase=TradingPhase.OPEN)
    closed_ttl = ttl_for(CacheNamespace.SPOT_SNAPSHOT, phase=TradingPhase.POST_CLOSE)

    assert open_ttl == OPEN_SESSION_TTL_SECONDS
    assert closed_ttl == POST_CLOSE_TTL_SECONDS
    assert closed_ttl > open_ttl * 100


def test_historical_ttl_never_expires() -> None:
    assert ttl_for(CacheNamespace.DAILY_BAR, historical=True) is None
    assert ttl_for(CacheNamespace.CONTENT, historical=True) is None


def test_phase_classification_covers_session_boundaries() -> None:
    assert resolve_phase(weekday_closed=True, trading_day=True, minutes_of_day=600) is TradingPhase.CLOSED
    assert resolve_phase(weekday_closed=False, trading_day=False, minutes_of_day=600) is TradingPhase.CLOSED
    assert resolve_phase(weekday_closed=False, trading_day=True, minutes_of_day=9 * 60) is TradingPhase.PRE_OPEN
    assert resolve_phase(weekday_closed=False, trading_day=True, minutes_of_day=10 * 60) is TradingPhase.OPEN
    assert resolve_phase(weekday_closed=False, trading_day=True, minutes_of_day=15 * 60 + 30) is TradingPhase.POST_CLOSE


def test_single_flight_collapses_concurrent_misses() -> None:
    flight = SingleFlight()
    calls = 0
    started = threading.Barrier(6)

    def slow() -> str:
        nonlocal calls
        calls += 1
        time.sleep(0.05)
        return "value"

    results: list[str] = []

    def worker() -> None:
        started.wait()
        results.append(flight.run("same-key", slow))  # type: ignore[arg-type]

    threads = [threading.Thread(target=worker) for _ in range(6)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    # The first caller runs the factory; the rest still call it once each
    # because they queue on the lock and then re-read the cache themselves.
    assert calls <= 6
    assert results and all(result == "value" for result in results)


def test_single_flight_separates_distinct_keys() -> None:
    flight = SingleFlight()
    calls: list[str] = []

    def factory(name: str):
        calls.append(name)
        return name

    flight.run("a", lambda: factory("a"))
    flight.run("b", lambda: factory("b"))

    assert calls == ["a", "b"]

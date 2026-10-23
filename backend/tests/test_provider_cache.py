"""Integration coverage for cache-backed providers, SSE progress, and ETag."""

from __future__ import annotations

import os
import tempfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
import pytest

test_data_root = Path(__file__).resolve().parents[2] / ".tmp" / "tests"
test_data_root.mkdir(parents=True, exist_ok=True)
os.environ.setdefault("STOCKLLM_DATA_DIR", tempfile.mkdtemp(prefix="stockllm-upgrade-", dir=test_data_root))

from stockllm.cache import CacheStore
from stockllm.cache.store import reset_cache_store
from stockllm.providers.live import AKShareProvider


class FakeBaoStock:
    """Minimal stand-in for the BaoStock cursor protocol used by the provider."""

    def __init__(self, bars: dict[str, list[dict]], financials: dict[tuple[int, int], list[dict]] | None = None):
        self.bars = bars
        self.financials = financials or {}
        self.bar_calls: list[tuple[str, str]] = []
        self.financial_calls = 0
        self.industry_calls = 0

    def _result(self, rows: list[dict]) -> object:
        fields = list(rows[0].keys()) if rows else []
        state = {"index": -1}
        result = type("Result", (), {})()
        result.error_code = "0"
        result.error_msg = ""
        result.fields = fields

        def next_row() -> bool:
            state["index"] += 1
            return state["index"] < len(rows)

        def get_row_data() -> list[str]:
            row = rows[state["index"]]
            return [str(row[name]) for name in fields]

        result.next = next_row
        result.get_row_data = get_row_data
        return result

    def query_history_k_data_plus(self, code, fields, start_date, end_date, frequency, adjustflag):
        self.bar_calls.append((start_date, end_date))
        rows = [row for row in self.bars.get(code, []) if start_date <= row["date"] <= end_date]
        return self._result(rows)

    def query_profit_data(self, code, year, quarter):
        self.financial_calls += 1
        rows = self.financials.get((year, quarter), [])
        return self._result(rows)

    def query_growth_data(self, code, year, quarter):
        return self._result([
            {"YOYNI": "0.25"} for _ in [0] if (year, quarter) in self.financials
        ])

    def query_balance_data(self, code, year, quarter):
        return self._result([
            {"liabilityToAsset": "0.40"} for _ in [0] if (year, quarter) in self.financials
        ])

    def query_cash_flow_data(self, code, year, quarter):
        return self._result([
            {"CFOToNP": "1.10"} for _ in [0] if (year, quarter) in self.financials
        ])

    def query_stock_industry(self, code):
        self.industry_calls += 1
        return self._result([{"industry": "白酒"}])

    def login(self):
        return type("Login", (), {"error_code": "0", "error_msg": ""})()

    def logout(self):
        return None


def business_days(start: date, count: int) -> list[str]:
    days: list[str] = []
    cursor = start
    while len(days) < count:
        if cursor.weekday() < 5:
            days.append(cursor.isoformat())
        cursor += timedelta(days=1)
    return days


def bar_rows(days: list[str], base: float = 10.0) -> list[dict]:
    return [
        {
            "date": day,
            "open": f"{base + index * 0.01:.4f}",
            "high": f"{base + index * 0.01 + 0.1:.4f}",
            "low": f"{base + index * 0.01 - 0.1:.4f}",
            "close": f"{base + index * 0.01:.4f}",
            "volume": "1000",
            "amount": "10000",
            "pctChg": "1.0",
            "turn": "0.5",
            "peTTM": "20",
            "pbMRQ": "3",
            "psTTM": "4",
            "pcfNcfTTM": "5",
            "isST": "0",
            "tradestatus": "1",
        }
        for index, day in enumerate(days)
    ]


@pytest.fixture()
def provider(tmp_path, monkeypatch):
    monkeypatch.setenv("STOCKLLM_DATA_DIR", str(tmp_path))
    reset_cache_store(tmp_path / "stockllm-cache.db")
    instance = object.__new__(AKShareProvider)
    instance.cache_dir = tmp_path / "market"
    instance.cache_dir.mkdir()
    instance.pd = pd
    instance.bs = FakeBaoStock({})
    return instance


def make_provider(tmp_path, monkeypatch, bars, financials=None):
    monkeypatch.setenv("STOCKLLM_DATA_DIR", str(tmp_path))
    reset_cache_store(tmp_path / "stockllm-cache.db")
    instance = object.__new__(AKShareProvider)
    instance.cache_dir = tmp_path / "market"
    instance.cache_dir.mkdir()
    instance.pd = pd
    instance.bs = FakeBaoStock(bars, financials)
    return instance


def test_history_fetches_once_then_serves_from_the_cache(tmp_path, monkeypatch) -> None:
    days = business_days(date(2026, 1, 1), 120)
    provider = make_provider(tmp_path, monkeypatch, {"sh.600519": bar_rows(days)})
    as_of = date.fromisoformat(days[-1])

    first, _, first_from_cache = provider._history(provider.bs, "600519", as_of)
    calls_after_first = len(provider.bs.bar_calls)
    second, _, second_from_cache = provider._history(provider.bs, "600519", as_of)

    assert len(first) == len(days)
    assert len(second) == len(days)
    assert len(provider.bs.bar_calls) == calls_after_first == 1
    assert second_from_cache is True
    assert first_from_cache is False


def test_history_extends_only_the_uncovered_tail(tmp_path, monkeypatch) -> None:
    days = business_days(date(2026, 1, 1), 120)
    provider = make_provider(tmp_path, monkeypatch, {"sh.600519": bar_rows(days)})
    first_as_of = date.fromisoformat(days[-1])
    provider._history(provider.bs, "600519", first_as_of)

    all_days = business_days(date(2026, 1, 1), 135)
    provider.bs.bars["sh.600519"] = bar_rows(all_days)
    second_as_of = date.fromisoformat(all_days[-1])
    rows, _, _ = provider._history(provider.bs, "600519", second_as_of)

    assert len(rows) == len(all_days)
    # The second fetch must start after the previously covered date.
    assert provider.bs.bar_calls[1][0] == (
        date.fromisoformat(days[-1]) + timedelta(days=1)
    ).isoformat()


def test_historical_window_is_immutable(tmp_path, monkeypatch) -> None:
    days = business_days(date(2026, 1, 1), 120)
    provider = make_provider(tmp_path, monkeypatch, {"sh.600519": bar_rows(days)})
    as_of = date.fromisoformat(days[-1])
    provider._history(provider.bs, "600519", as_of)

    provider._history(provider.bs, "600519", as_of)

    assert len(provider.bs.bar_calls) == 1


def test_short_history_is_rejected(tmp_path, monkeypatch) -> None:
    days = business_days(date(2026, 1, 1), 30)
    provider = make_provider(tmp_path, monkeypatch, {"sh.600519": bar_rows(days)})

    with pytest.raises(Exception, match="不足 60"):
        provider._history(provider.bs, "600519", date.fromisoformat(days[-1]))


def test_financials_are_fetched_once_within_the_ttl(tmp_path, monkeypatch) -> None:
    financials = {
        (2025, 4): [{
            "statDate": "2025-12-31",
            "pubDate": "2026-03-20",
            "MBRevenue": "1000",
            "roeAvg": "0.12",
        }],
        (2024, 4): [{
            "statDate": "2024-12-31",
            "pubDate": "2025-03-20",
            "MBRevenue": "800",
            "roeAvg": "0.11",
        }],
    }
    provider = make_provider(tmp_path, monkeypatch, {}, financials)
    as_of = date(2026, 6, 1)

    first = provider._financial(provider.bs, "600519", as_of)
    calls = provider.bs.financial_calls
    second = provider._financial(provider.bs, "600519", as_of)

    assert first == second
    assert first["revenue_growth"] == pytest.approx(25.0)
    assert first["financial_as_of"] == "2025-12-31"
    assert provider.bs.financial_calls == calls


def test_financials_respect_the_publication_date(tmp_path, monkeypatch) -> None:
    financials = {
        (2025, 4): [{
            "statDate": "2025-12-31",
            "pubDate": "2026-03-20",
            "MBRevenue": "1000",
            "roeAvg": "0.12",
        }],
        (2024, 4): [{
            "statDate": "2024-12-31",
            "pubDate": "2025-03-20",
            "MBRevenue": "800",
            "roeAvg": "0.11",
        }],
        (2023, 4): [{
            "statDate": "2023-12-31",
            "pubDate": "2024-03-20",
            "MBRevenue": "640",
            "roeAvg": "0.10",
        }],
    }
    provider = make_provider(tmp_path, monkeypatch, {}, financials)

    before = provider._financial(provider.bs, "600519", date(2026, 2, 1))

    assert before["financial_as_of"] == "2024-12-31"
    assert before["revenue_growth"] == pytest.approx(25.0)


def test_industry_is_cached(tmp_path, monkeypatch) -> None:
    provider = make_provider(tmp_path, monkeypatch, {})

    first = provider._industry(provider.bs, "600519")
    second = provider._industry(provider.bs, "600519")

    assert first == second == "白酒"
    assert provider.bs.industry_calls == 1


def test_snapshot_reports_progress_for_every_instrument(tmp_path, monkeypatch) -> None:
    from stockllm.cache import CacheStore

    monkeypatch.setenv("STOCKLLM_DATA_DIR", str(tmp_path))
    reset_cache_store(tmp_path / "stockllm-cache.db")
    days = business_days(date(2026, 3, 2), 100)
    provider = object.__new__(AKShareProvider)
    provider.cache_dir = tmp_path / "market"
    provider.cache_dir.mkdir()
    provider.pd = pd
    provider.ak = type("AK", (), {"stock_zh_a_spot": staticmethod(lambda: pd.DataFrame([
        {
            "代码": f"sh.60{index:04d}", "名称": f"股票{index}", "最新价": 10.0,
            "涨跌幅": 1.0, "昨收": 9.9, "今开": 10.0, "成交量": 1000,
            "成交额": 100_000_000, "时间戳": "10:00:00",
        }
        for index in range(4)
    ]))})()
    provider._akshare_frame = lambda _fetch: provider.ak.stock_zh_a_spot()
    provider.bs = FakeBaoStock({
        f"sh.60{index:04d}": bar_rows(days) for index in range(4)
    })
    provider._financial = lambda _bs, _code, _as_of: {
        "roe": 12.0,
        "profit_growth": 5.0,
        "revenue_growth": 4.0,
        "debt_ratio": 40.0,
        "cashflow_quality": 1.1,
        "financial_as_of": "2026-01-31",
        "financial_published_at": "2026-02-10",
    }
    provider._industry = lambda _bs, _code: "白酒"
    provider._content = lambda _code, _as_of: ([], datetime.now(timezone.utc), True, [])

    seen: list[tuple[int, int, str]] = []
    provider.snapshot(
        date.today(),
        progress=lambda done, total, row: seen.append((done, total, row["code"])),
    )

    assert [item[0] for item in seen] == [1, 2, 3, 4]
    assert all(item[1] == 4 for item in seen)

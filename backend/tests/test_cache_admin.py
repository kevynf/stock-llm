"""Coverage for the cache observability endpoints and storage-clear coupling."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

import pytest

test_data_root = Path(__file__).resolve().parents[2] / ".tmp" / "tests"
test_data_root.mkdir(parents=True, exist_ok=True)
os.environ.setdefault("STOCKLLM_DATA_DIR", tempfile.mkdtemp(prefix="stockllm-cacheadmin-", dir=test_data_root))

from fastapi.testclient import TestClient

from stockllm.cache import cache_store
from stockllm.main import create_app, create_application_services


@pytest.fixture()
def client(tmp_path, monkeypatch) -> TestClient:
    monkeypatch.setenv("STOCKLLM_DATA_DIR", str(tmp_path))
    from stockllm.cache.store import reset_cache_store

    reset_cache_store(tmp_path / "stockllm-cache.db")
    app = create_app(create_application_services())
    with TestClient(app) as test_client:
        yield test_client


def test_cache_statistics_reports_every_table(client: TestClient) -> None:
    response = client.get("/api/v1/system/cache")

    assert response.status_code == 200
    payload = response.json()
    assert payload["path"].endswith("stockllm-cache.db")
    assert payload["budget_bytes"] > 0
    assert payload["over_budget"] is False
    for field in (
        "daily_bars",
        "instruments",
        "financial_periods",
        "industries",
        "calendar_days",
        "content_items",
        "documents",
        "negative_entries",
    ):
        assert payload[field] >= 0


def test_cache_prune_is_idempotent_when_under_budget(client: TestClient) -> None:
    response = client.post("/api/v1/system/cache/prune")

    assert response.status_code == 200
    payload = response.json()
    assert payload["bytes_freed"] == 0
    assert payload["documents"] == 0


def test_clearing_market_storage_resets_the_cache_database(client: TestClient, tmp_path) -> None:
    from datetime import date

    store = cache_store()
    store.save_bars(
        "600519",
        [{"date": "2026-06-01", "close": 10.0}],
        date(2026, 6, 1),
        date(2026, 6, 1),
    )
    assert store.statistics()["daily_bars"] == 1

    response = client.post("/api/v1/system/storage/clear", json={"scopes": ["market"]})

    assert response.status_code == 200
    assert cache_store().statistics()["daily_bars"] == 0


def test_clearing_logs_keeps_market_cache(client: TestClient) -> None:
    from datetime import date

    store = cache_store()
    store.save_bars(
        "600519",
        [{"date": "2026-06-01", "close": 10.0}],
        date(2026, 6, 1),
        date(2026, 6, 1),
    )

    client.post("/api/v1/system/storage/clear", json={"scopes": ["logs"]})

    assert cache_store().statistics()["daily_bars"] == 1

"""ETag revalidation for the expensive stock research payload."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

import pytest

test_data_root = Path(__file__).resolve().parents[2] / ".tmp" / "tests"
test_data_root.mkdir(parents=True, exist_ok=True)
os.environ.setdefault("STOCKLLM_DATA_DIR", tempfile.mkdtemp(prefix="stockllm-etag-", dir=test_data_root))
os.environ.setdefault("STOCKLLM_ENABLE_DEMO", "1")

from fastapi.testclient import TestClient

from stockllm.main import create_app, create_application_services


@pytest.fixture()
def client(tmp_path, monkeypatch) -> TestClient:
    monkeypatch.setenv("STOCKLLM_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("STOCKLLM_ENABLE_DEMO", "1")
    from stockllm.cache.store import reset_cache_store

    reset_cache_store(tmp_path / "stockllm-cache.db")
    app = create_app(create_application_services())
    with TestClient(app) as test_client:
        yield test_client


def test_research_response_carries_an_etag(client: TestClient) -> None:
    response = client.get("/api/v1/stocks/600519/research?data_mode=demo&as_of=2026-08-01")

    assert response.status_code == 200
    assert response.headers["etag"].startswith('"')
    assert response.headers["cache-control"] == "no-cache"


def test_matching_etag_returns_not_modified(client: TestClient) -> None:
    first = client.get("/api/v1/stocks/600519/research?data_mode=demo&as_of=2026-08-01")
    etag = first.headers["etag"]

    second = client.get(
        "/api/v1/stocks/600519/research?data_mode=demo&as_of=2026-08-01",
        headers={"If-None-Match": etag},
    )

    assert second.status_code == 304
    assert second.content == b""


def test_different_date_produces_a_different_etag(client: TestClient) -> None:
    first = client.get("/api/v1/stocks/600519/research?data_mode=demo&as_of=2026-08-01")
    second = client.get("/api/v1/stocks/600519/research?data_mode=demo&as_of=2026-08-02")

    assert first.headers["etag"] != second.headers["etag"]


def test_stale_etag_returns_full_payload(client: TestClient) -> None:
    response = client.get(
        "/api/v1/stocks/600519/research?data_mode=demo&as_of=2026-08-01",
        headers={"If-None-Match": '"stale-value"'},
    )

    assert response.status_code == 200
    assert response.json()["code"] == "600519"

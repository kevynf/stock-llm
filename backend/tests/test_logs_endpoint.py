"""The log list endpoint must ignore sidecar launcher entries.

``desktop.py`` and the Tauri shell both append JSON lines under the same logs
directory, but with a different schema (``stage`` instead of ``message``).
Reading them into the API response used to fail response validation with a 500.
"""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

import pytest

test_data_root = Path(__file__).resolve().parents[2] / ".tmp" / "tests"
test_data_root.mkdir(parents=True, exist_ok=True)

from fastapi.testclient import TestClient

from stockllm.main import create_app, create_application_services


@pytest.fixture()
def client(tmp_path, monkeypatch) -> TestClient:
    monkeypatch.setenv("STOCKLLM_DATA_DIR", str(tmp_path))
    from stockllm.cache.store import reset_cache_store

    reset_cache_store(tmp_path / "stockllm-cache.db")
    app = create_app(create_application_services())
    with TestClient(app) as test_client:
        yield test_client


def _write_logs(root: Path, filename: str, entries: list[dict]) -> None:
    directory = root / "logs"
    directory.mkdir(parents=True, exist_ok=True)
    (directory / filename).write_text(
        "\n".join(json.dumps(entry, ensure_ascii=False) for entry in entries) + "\n",
        encoding="utf-8",
    )


def test_logs_endpoint_skips_sidecar_launcher_entries(client: TestClient, tmp_path) -> None:
    _write_logs(tmp_path, "stockllm.jsonl", [
        {
            "timestamp": "2026-10-23T01:00:00+00:00",
            "level": "info",
            "component": "api",
            "event": "request",
            "message": "Request completed",
        },
    ])
    _write_logs(tmp_path, "desktop-launcher.log", [
        {
            "timestamp": "2026-10-23T01:00:01+00:00",
            "level": "info",
            "component": "sidecar",
            "event": "startup",
            "stage": "entry",
        },
        {
            "component": "desktop",
            "event": "launcher",
            "level": "error",
            "message": "Sidecar terminated",
            "timestamp_unix_ms": 1,
        },
    ])

    response = client.get("/api/v1/system/logs")

    assert response.status_code == 200
    entries = response.json()
    assert [entry["message"] for entry in entries] == ["Request completed"]
    assert all(entry["component"] == "api" for entry in entries)


def test_logs_endpoint_ignores_rotated_backups_from_other_schemas(client: TestClient, tmp_path) -> None:
    _write_logs(tmp_path, "sidecar-stderr.log", [])
    (tmp_path / "logs" / "sidecar-stderr.log").write_text(
        "Traceback (most recent call last):\n  broken\n", encoding="utf-8"
    )

    response = client.get("/api/v1/system/logs")

    assert response.status_code == 200

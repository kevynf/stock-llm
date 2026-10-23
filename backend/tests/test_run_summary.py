"""Regression coverage for the run-summary projection and status fast path."""

from __future__ import annotations

from datetime import date

from stockllm.db import Database
from stockllm.models.research import SelectionRunCreate
from stockllm.service import ResearchService


def make_payload(run_id: str, created_at: str, candidates: int = 3) -> dict:
    return {
        "id": run_id,
        "created_at": created_at,
        "request": {
            "risk_profile": "balanced",
            "horizon": "medium",
            "strategy": "trend",
            "as_of": "2026-08-01",
            "data_mode": "demo",
        },
        "status": "complete",
        "provider": {
            "source": "AKShare",
            "as_of": "2026-08-01",
            "fetched_at": created_at,
            "status": "live",
        },
        "candidate_count": candidates,
        "excluded_count": 1,
        "candidates": [
            {
                "code": f"60050{index}",
                "name": f"股票{index}",
                "sector": "行业",
                "price": 10.0,
                "change_pct": 1.0,
                "checks": [],
                "evidence": [],
                "passed": 1,
                "concerns": 0,
                "completeness": 1.0,
            }
            for index in range(candidates)
        ],
        "ai_selection": {
            "top_three": [
                {
                    "code": "600500",
                    "name": "股票0",
                    "reason": "理由",
                    "recommendation": "watch",
                    "evidence_ids": [],
                }
            ],
            "preferred_code": "600500",
            "confidence": "medium",
            "watch_conditions": [],
            "invalidation_signals": [],
            "data_gaps": [],
            "summary": "摘要",
            "status": "complete",
        },
        "error": None,
    }


def test_list_runs_returns_summaries_without_candidate_details(tmp_path) -> None:
    db = Database(tmp_path / "stockllm.db")
    payload = make_payload("run-1", "2026-08-01T00:00:00+00:00", candidates=5)
    db.save_run("run-1", payload["created_at"], payload)

    runs = db.list_runs()

    assert len(runs) == 1
    assert runs[0]["id"] == "run-1"
    assert runs[0]["candidate_count"] == 5
    assert runs[0]["candidates"] == []
    assert runs[0]["ai_selection"]["preferred_code"] == "600500"


def test_get_run_status_reads_only_the_summary_table(tmp_path) -> None:
    db = Database(tmp_path / "stockllm.db")
    payload = make_payload("run-1", "2026-08-01T00:00:00+00:00")
    db.save_run("run-1", payload["created_at"], payload)

    assert db.get_run_status("run-1") == "complete"
    assert db.get_run_status("missing") is None


def test_status_tracks_run_lifecycle_transitions(tmp_path) -> None:
    db = Database(tmp_path / "stockllm.db")
    service = ResearchService(db)
    run = service.start_run(SelectionRunCreate(data_mode="demo"))
    assert db.get_run_status(run.id) == "pending"

    service.fail_run(run.id, "失败原因")

    assert db.get_run_status(run.id) == "failed"
    assert db.list_runs()[0]["status"] == "failed"


def test_deleting_a_run_removes_its_summary(tmp_path) -> None:
    db = Database(tmp_path / "stockllm.db")
    payload = make_payload("run-1", "2026-08-01T00:00:00+00:00")
    db.save_run("run-1", payload["created_at"], payload)

    assert db.delete_run("run-1") is True

    assert db.list_runs() == []
    assert db.get_run_status("run-1") is None


def test_batch_delete_removes_summaries(tmp_path) -> None:
    db = Database(tmp_path / "stockllm.db")
    for index in range(3):
        payload = make_payload(f"run-{index}", f"2026-08-0{index + 1}T00:00:00+00:00")
        db.save_run(f"run-{index}", payload["created_at"], payload)

    deleted = db.delete_runs(["run-0", "run-2"])

    assert deleted == 2
    assert [run["id"] for run in db.list_runs()] == ["run-1"]


def test_legacy_rows_are_backfilled_into_the_summary_table(tmp_path) -> None:
    """A v1 database has payloads but no summaries; opening it must migrate."""
    path = tmp_path / "stockllm.db"
    db = Database(path)
    payload = make_payload("legacy", "2026-08-01T00:00:00+00:00")
    with db.connect() as connection:
        connection.execute(
            "INSERT INTO selection_runs(id, created_at, payload) VALUES (?, ?, ?)",
            ("legacy", payload["created_at"], __import__("json").dumps(payload, ensure_ascii=False)),
        )
        connection.execute("DELETE FROM selection_run_summaries")
        connection.execute("UPDATE schema_meta SET value='1' WHERE key='version'")

    reopened = Database(path)

    assert reopened.list_runs()[0]["id"] == "legacy"
    assert reopened.get_run_status("legacy") == "complete"


def test_run_request_round_trips_through_the_summary(tmp_path) -> None:
    db = Database(tmp_path / "stockllm.db")
    payload = make_payload("run-1", "2026-08-01T00:00:00+00:00")
    payload["request"]["as_of"] = date(2026, 8, 1).isoformat()
    db.save_run("run-1", payload["created_at"], payload)

    summary = db.list_runs()[0]

    assert summary["request"]["strategy"] == "trend"
    assert summary["request"]["as_of"] == "2026-08-01"
    assert summary["provider"]["source"] == "AKShare"

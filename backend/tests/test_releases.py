"""Release lookup: version comparison, caching, and graceful degradation.

The network is never touched here; the fetch function is replaced so the tests
stay deterministic and offline.
"""

from __future__ import annotations

import pytest

from stockllm import releases


@pytest.fixture(autouse=True)
def clear_cache():
    releases.reset_cache()
    yield
    releases.reset_cache()


def feed(*tags: str, draft: bool = False) -> list[dict]:
    return [
        {
            "tag_name": tag,
            "name": f"StockLLM {tag}",
            "published_at": "2026-10-23T00:00:00Z",
            "html_url": f"https://github.com/kevynf/stock-llm/releases/tag/{tag}",
            "body": f"changes for {tag}",
            "draft": draft,
        }
        for tag in tags
    ]


def test_version_comparison_handles_short_and_padded_versions() -> None:
    assert releases._is_newer("0.4.0", "0.3.0")
    assert releases._is_newer("1.0.0", "0.9.9")
    assert not releases._is_newer("0.3.0", "0.3.0")
    # 1.2 and 1.2.0 describe the same release.
    assert not releases._is_newer("1.2", "1.2.0")
    assert not releases._is_newer("0.2.9", "0.3.0")


def test_version_comparison_ignores_unparsable_tags() -> None:
    assert not releases._is_newer("nightly", "0.3.0")
    assert not releases._is_newer("0.4.0", "unknown")


def test_unparsable_tag_does_not_raise() -> None:
    assert releases._parse_version("v1.2.3") == (1, 2, 3)
    assert releases._parse_version("1.2.3-beta.1") is None
    assert releases._parse_version("") is None


def test_newer_release_is_reported(monkeypatch) -> None:
    monkeypatch.setattr(releases, "_fetch_releases", lambda: feed("v0.4.0", "v0.3.0"))

    result = releases.check_for_updates()

    assert result["status"] == "ok"
    assert result["update_available"] is True
    assert result["latest_version"] == "0.4.0"
    assert [item["version"] for item in result["releases"]] == ["0.4.0", "0.3.0"]


def test_same_version_is_not_an_update(monkeypatch) -> None:
    monkeypatch.setattr(releases, "_fetch_releases", lambda: feed("v0.3.0"))

    result = releases.check_for_updates()

    assert result["status"] == "ok"
    assert result["update_available"] is False


def test_drafts_are_ignored(monkeypatch) -> None:
    monkeypatch.setattr(releases, "_fetch_releases", lambda: feed("v9.9.9", draft=True))

    result = releases.check_for_updates()

    assert result["releases"] == []
    assert result["latest_version"] is None
    assert result["update_available"] is False


def test_feed_is_cached_between_calls(monkeypatch) -> None:
    calls = []

    def fetch() -> list[dict]:
        calls.append(1)
        return feed("v0.3.0")

    monkeypatch.setattr(releases, "_fetch_releases", fetch)
    releases.check_for_updates()
    releases.check_for_updates()

    assert len(calls) == 1


def test_refresh_bypasses_the_cache(monkeypatch) -> None:
    calls = []

    def fetch() -> list[dict]:
        calls.append(1)
        return feed("v0.3.0")

    monkeypatch.setattr(releases, "_fetch_releases", fetch)
    releases.check_for_updates()
    releases.check_for_updates(force=True)

    assert len(calls) == 2


def test_network_failure_reports_unavailable(monkeypatch) -> None:
    def boom() -> list[dict]:
        raise OSError("network unreachable")

    monkeypatch.setattr(releases, "_fetch_releases", boom)

    result = releases.check_for_updates()

    assert result["status"] == "unavailable"
    assert result["update_available"] is False
    assert result["releases"] == []
    assert result["message"]


def test_stale_cache_is_served_when_the_network_fails(monkeypatch) -> None:
    monkeypatch.setattr(releases, "_fetch_releases", lambda: feed("v0.4.0"))
    first = releases.check_for_updates()

    def boom() -> list[dict]:
        raise OSError("network unreachable")

    monkeypatch.setattr(releases, "_fetch_releases", boom)

    second = releases.check_for_updates(force=True)

    assert second == first


def test_remote_release_carries_a_link_not_the_body(monkeypatch) -> None:
    """Release pages are linked, not rendered: bodies are free-form Markdown."""
    monkeypatch.setattr(
        releases,
        "_fetch_releases",
        lambda: [{
            "tag_name": "v0.4.0",
            "name": "n",
            "published_at": "2026-11-01T00:00:00Z",
            "html_url": "https://github.com/kevynf/stock-llm/releases/tag/v0.4.0",
            "body": "**Full Changelog**: https://github.com/…",
            "draft": False,
        }],
    )

    result = releases.check_for_updates()

    release = result["releases"][0]
    assert "notes" not in release
    assert release["url"].endswith("/v0.4.0")

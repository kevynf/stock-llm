"""Look up published releases so the app can report newer versions.

The request goes through the backend rather than the webview: the desktop CSP
does not need to allow github.com, the answer can be cached, and a machine that
needs a proxy (common for GitHub in mainland China) still works because httpx
honours the system proxy.

A failed lookup is not an error. The UI keeps showing the changelog bundled at
build time; `status` simply reports that no newer release could be confirmed.
"""

from __future__ import annotations

import logging
import os
import re
import threading
import time
from datetime import datetime, timezone
from typing import Any

import httpx

from . import __version__
from .diagnostics import log_event

RELEASES_URL = "https://api.github.com/repos/kevynf/stock-llm/releases"
CACHE_TTL_SECONDS = 60 * 60
REQUEST_TIMEOUT_SECONDS = 8.0
MAX_RELEASES = 10

_cache_lock = threading.Lock()
_cache: dict[str, Any] = {"checked_at": 0.0, "payload": None}


def _parse_version(value: str) -> tuple[int, ...] | None:
    """Turn ``v1.2.3`` into a comparable tuple; ignore pre-release suffixes."""
    match = re.fullmatch(r"v?(\d+(?:\.\d+)*)", value.strip())
    if not match:
        return None
    return tuple(int(part) for part in match.group(1).split("."))


def _is_newer(candidate: str, current: str) -> bool:
    left = _parse_version(candidate)
    right = _parse_version(current)
    if left is None or right is None:
        return False
    # Compare element-wise with the shorter tuple padded by zeros, so 1.2 and
    # 1.2.0 are treated as equal rather than one being "missing" parts.
    width = max(len(left), len(right))
    padded_left = left + (0,) * (width - len(left))
    padded_right = right + (0,) * (width - len(right))
    return padded_left > padded_right


def _fetch_releases() -> list[dict[str, Any]]:
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": f"StockLLM/{__version__}",
    }
    token = os.getenv("STOCKLLM_GITHUB_TOKEN")
    if token:
        # Optional: raises the anonymous rate limit when a token is configured.
        headers["Authorization"] = f"Bearer {token}"
    with httpx.Client(timeout=REQUEST_TIMEOUT_SECONDS, follow_redirects=True, trust_env=True) as client:
        response = client.get(RELEASES_URL, headers=headers, params={"per_page": MAX_RELEASES})
        response.raise_for_status()
        payload = response.json()
    if not isinstance(payload, list):
        raise ValueError("unexpected release feed shape")
    return payload


def _summarize(payload: list[dict[str, Any]]) -> dict[str, Any]:
    releases = []
    for item in payload:
        if not isinstance(item, dict) or item.get("draft"):
            continue
        tag = str(item.get("tag_name") or "").strip()
        if not tag:
            continue
        # Release bodies are deliberately not returned: GitHub injects commit
        # links and free-form Markdown, while the app renders the structured
        # CHANGELOG.md bundled at build time. The panel links to the release
        # page instead of trying to render remote Markdown.
        release = {
            "version": tag.lstrip("v"),
            "name": str(item.get("name") or tag),
            "published_at": item.get("published_at"),
            "url": str(item.get("html_url") or ""),
        }
        releases.append(release)
    releases.sort(key=lambda item: _parse_version(item["version"]) or (), reverse=True)
    latest = releases[0]["version"] if releases else None
    return {
        "status": "ok",
        "current_version": __version__,
        "latest_version": latest,
        "update_available": bool(latest and _is_newer(latest, __version__)),
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "message": None,
        "releases": releases,
    }


def check_for_updates(force: bool = False) -> dict[str, Any]:
    """Return the release feed, using a one-hour cache unless ``force`` is set."""
    now = time.time()
    with _cache_lock:
        cached = _cache["payload"]
        fresh = cached is not None and now - float(_cache["checked_at"]) < CACHE_TTL_SECONDS
    if fresh and not force:
        return cached

    try:
        payload = _summarize(_fetch_releases())
        log_event(
            logging.INFO,
            "system",
            "release_check",
            "Release feed checked",
            latest_version=payload["latest_version"],
            update_available=payload["update_available"],
        )
    except Exception as exc:
        log_event(
            logging.WARNING,
            "system",
            "release_check_failed",
            "Release feed unavailable",
            error_type=type(exc).__name__,
        )
        if cached is not None:
            # Serve a stale answer rather than dropping to "unknown" when the
            # network hiccups; the timestamp already tells the user how old it is.
            return cached
        payload = {
            "status": "unavailable",
            "current_version": __version__,
            "latest_version": None,
            "update_available": False,
            "checked_at": datetime.now(timezone.utc).isoformat(),
            "message": "无法连接到 GitHub Releases，更新检查暂不可用。",
            "releases": [],
        }

    with _cache_lock:
        _cache["payload"] = payload
        _cache["checked_at"] = time.time()
    return payload


def reset_cache() -> None:
    """Drop the cached feed. Used by tests and by the storage-clear action."""
    with _cache_lock:
        _cache["payload"] = None
        _cache["checked_at"] = 0.0

from __future__ import annotations

from enum import StrEnum


class CacheNamespace(StrEnum):
    """Logical cache partitions, each with its own retention policy."""

    SPOT_SNAPSHOT = "spot_snapshot"
    DAILY_BAR = "daily_bar"
    FINANCIAL = "financial"
    INDUSTRY = "industry"
    TRADE_CALENDAR = "trade_calendar"
    CONTENT = "content"
    EXTERNAL_DOCUMENT = "external_document"


class TradingPhase(StrEnum):
    """Coarse market phases used to pick a snapshot TTL."""

    PRE_OPEN = "pre_open"
    OPEN = "open"
    POST_CLOSE = "post_close"
    CLOSED = "closed"


# A live spot snapshot is only worth re-fetching while prices can still move.
OPEN_SESSION_TTL_SECONDS = 60
# After the close, the closing print is final until the next session opens.
POST_CLOSE_TTL_SECONDS = 12 * 60 * 60


def resolve_phase(*, weekday_closed: bool, trading_day: bool, minutes_of_day: int) -> TradingPhase:
    """Classify a local exchange timestamp without touching the network."""
    if weekday_closed or not trading_day:
        return TradingPhase.CLOSED
    if minutes_of_day < 9 * 60 + 15:
        return TradingPhase.PRE_OPEN
    if minutes_of_day < 15 * 60 + 10:
        return TradingPhase.OPEN
    return TradingPhase.POST_CLOSE


def ttl_for(
    namespace: CacheNamespace,
    *,
    phase: TradingPhase = TradingPhase.OPEN,
    historical: bool = False,
) -> int | None:
    """Return a TTL in seconds, or ``None`` for data that never expires.

    Historical research uses point-in-time reads (``date <= as_of``), so the
    rows it depends on cannot be invalidated by newer data and are kept
    indefinitely. Only the ``as_of == today`` path has a moving horizon.
    """
    if historical:
        return None
    match namespace:
        case CacheNamespace.SPOT_SNAPSHOT:
            return (
                OPEN_SESSION_TTL_SECONDS
                if phase is TradingPhase.OPEN
                else POST_CLOSE_TTL_SECONDS
            )
        case CacheNamespace.DAILY_BAR:
            # Today's bar keeps changing until the close, then it is final.
            return OPEN_SESSION_TTL_SECONDS if phase is TradingPhase.OPEN else None
        case CacheNamespace.FINANCIAL:
            return 24 * 60 * 60
        case CacheNamespace.INDUSTRY:
            return 7 * 24 * 60 * 60
        case CacheNamespace.TRADE_CALENDAR:
            return 30 * 24 * 60 * 60
        case CacheNamespace.CONTENT:
            return 30 * 60
        case CacheNamespace.EXTERNAL_DOCUMENT:
            return 24 * 60 * 60
    raise ValueError(f"Unknown cache namespace: {namespace}")

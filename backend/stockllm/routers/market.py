from __future__ import annotations

import hashlib
import json
from datetime import date
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response

from ..market_service import MarketDataUnavailableError, MarketService
from ..models.market import ProviderCheck, StockResearch, StockSearchResult


def create_market_router(service: MarketService) -> APIRouter:
    router = APIRouter(prefix="/api/v1", tags=["market"])

    @router.get("/stocks/search", response_model=list[StockSearchResult])
    def search_stocks(
        q: str = Query(min_length=1, max_length=40),
        data_mode: Literal["demo", "live"] = "live",
    ) -> list[dict]:
        try:
            return service.search(q, data_mode)
        except MarketDataUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    @router.get("/stocks/{code}/research", response_model=StockResearch)
    def stock_research(
        code: str,
        request: Request,
        response: Response,
        as_of: date = Query(default_factory=date.today),
        data_mode: Literal["demo", "live"] = "live",
    ) -> dict | Response:
        try:
            result = service.research(code, as_of, data_mode)
        except MarketDataUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        if not result:
            raise HTTPException(status_code=404, detail="未找到该证券")
        # Research payloads are expensive to rebuild, so let the client
        # revalidate instead of refetching. The digest deliberately excludes
        # `fetched_at`: that timestamp changes on every call and would defeat
        # the comparison even when the underlying research data is identical.
        etag = '"' + hashlib.sha256(
            json.dumps(
                _etag_payload(result),
                ensure_ascii=False,
                default=str,
                sort_keys=True,
            ).encode("utf-8")
        ).hexdigest()[:32] + '"'
        if request.headers.get("if-none-match") == etag:
            return Response(status_code=304, headers={"ETag": etag})
        response.headers["ETag"] = etag
        response.headers["Cache-Control"] = "no-cache"
        return result

    @router.get("/providers/status", response_model=list[ProviderCheck])
    def provider_status() -> list[dict]:
        return service.provider_status()

    @router.post("/providers/status/check", response_model=list[ProviderCheck])
    def check_provider_status() -> list[dict]:
        return service.check_provider_status()

    return router


_VOLATILE_ETAG_KEYS = {"fetched_at", "market_fetched_at", "price_fetched_at", "content_fetched_at"}


def _etag_payload(value: object) -> object:
    """Strip timestamps that change per request but carry no study meaning."""
    if isinstance(value, dict):
        return {
            key: _etag_payload(item)
            for key, item in value.items()
            if key not in _VOLATILE_ETAG_KEYS
        }
    if isinstance(value, list):
        return [_etag_payload(item) for item in value]
    return value

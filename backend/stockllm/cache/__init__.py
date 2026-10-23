"""Structured cache for provider data.

The cache lives in its own SQLite database so that user data (research runs,
chats, watchlist settings) can never be damaged by cache pruning, corruption,
or a schema change. A cache miss is always recoverable: every read path treats
an unreadable row as absent and refetches from the provider.
"""

from .store import CacheStore, cache_store
from .ttl import CacheNamespace, ttl_for

__all__ = ["CacheNamespace", "CacheStore", "cache_store", "ttl_for"]

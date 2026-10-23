from __future__ import annotations

import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager


class SingleFlight:
    """Collapse concurrent misses for the same key into one provider call.

    Two research workers asking for the same stock's history at the same moment
    would otherwise both hit BaoStock, doubling the slowest part of a run.
    """

    def __init__(self) -> None:
        self._guard = threading.Lock()
        self._locks: dict[str, threading.Lock] = {}
        self._waiters: dict[str, int] = {}

    @contextmanager
    def guard(self, key: str) -> Iterator[None]:
        with self._guard:
            lock = self._locks.get(key)
            if lock is None:
                lock = threading.Lock()
                self._locks[key] = lock
            self._waiters[key] = self._waiters.get(key, 0) + 1
        try:
            with lock:
                yield
        finally:
            with self._guard:
                remaining = self._waiters.get(key, 1) - 1
                if remaining <= 0:
                    self._waiters.pop(key, None)
                    self._locks.pop(key, None)
                else:
                    self._waiters[key] = remaining

    def run(self, key: str, factory: Callable[[], object]) -> object:
        with self.guard(key):
            return factory()


_single_flight = SingleFlight()


def single_flight() -> SingleFlight:
    return _single_flight

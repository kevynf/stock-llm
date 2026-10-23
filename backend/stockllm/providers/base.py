from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Callable
from datetime import date

from ..models.common import SourceMeta

# Called once per instrument as a snapshot is assembled, so the client can
# render candidates progressively instead of waiting for the whole pool.
ProgressCallback = Callable[[int, int, dict], None]


class ProviderUnavailable(RuntimeError):
    pass


class ResearchProvider(ABC):
    @abstractmethod
    def snapshot(
        self,
        as_of: date,
        progress: ProgressCallback | None = None,
    ) -> tuple[list[dict], SourceMeta]:
        raise NotImplementedError

    @abstractmethod
    def search(self, query: str) -> list[dict]:
        raise NotImplementedError

    @abstractmethod
    def research(self, code: str, as_of: date) -> dict | None:
        raise NotImplementedError

    @abstractmethod
    def status(self) -> dict:
        raise NotImplementedError

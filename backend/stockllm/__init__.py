"""StockLLM backend package."""

from importlib.metadata import PackageNotFoundError, version as _distribution_version

try:
    # Version is resolved from the installed distribution metadata, which is
    # generated from pyproject.toml. Nothing in this package restates it.
    __version__ = _distribution_version("stockllm")
except PackageNotFoundError:  # pragma: no cover - only when running unpackaged
    __version__ = "0.0.0+unknown"

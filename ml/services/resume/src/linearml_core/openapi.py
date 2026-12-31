"""Disable interactive OpenAPI surfaces in production."""

from __future__ import annotations

from typing import Any

from linearml_core.auth import is_production


def docs_urls(environment: str) -> dict[str, Any]:
    """Return FastAPI ``docs_url`` / ``redoc_url`` / ``openapi_url`` kwargs.

    Production returns all ``None`` (docs off). Development keeps the defaults.
    """
    if is_production(environment):
        return {"docs_url": None, "redoc_url": None, "openapi_url": None}
    return {"docs_url": "/docs", "redoc_url": "/redoc", "openapi_url": "/openapi.json"}

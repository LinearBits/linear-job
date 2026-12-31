"""Canonical error envelope helpers for hub-kit services.

Hub/pad/erp/news prefer::

    {"error": {"code": "...", "message": "..."}}

Resume and voice keep their existing native envelopes for client compatibility
(``{"error":{"code","message"}}`` already matches; voice uses ``{"ok":false,"error"}``).
"""

from __future__ import annotations

from typing import Any


def error_body(code: str, message: str, **extra: Any) -> dict[str, Any]:
    """Return the standard ``error`` object payload (no HTTP wrapper)."""
    body: dict[str, Any] = {"error": {"code": code, "message": message}}
    if extra:
        body["error"].update(extra)
    return body


def error_detail(code: str, message: str, **extra: Any) -> dict[str, Any]:
    """Shape suitable for FastAPI ``HTTPException(detail=...)``."""
    detail: dict[str, Any] = {"code": code, "message": message}
    detail.update(extra)
    return detail

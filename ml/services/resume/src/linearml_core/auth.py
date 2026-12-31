"""Shared API-key auth helpers for hub services.

Bearer or ``X-API-Key``; bytes ``compare_digest`` so non-ASCII secrets never
500 the auth path. When ``api_key`` is empty, the dependency is a no-op
(development only — callers should fail-closed in production).
"""

from __future__ import annotations

import hmac
from collections.abc import Callable

from fastapi import Header, HTTPException, status

from linearml_core.errors import error_detail


def api_key_matches(provided: str, expected: str) -> bool:
    """Constant-time compare safe for non-ASCII / latin-1-decoded headers."""
    return hmac.compare_digest(
        provided.encode("utf-8", "surrogateescape"),
        expected.encode("utf-8", "surrogateescape"),
    )


_DEV_ENVIRONMENTS = frozenset({"dev", "development", "local", "test"})


def is_development(environment: str) -> bool:
    return environment.strip().casefold() in _DEV_ENVIRONMENTS


def is_production(environment: str) -> bool:
    """Fail closed: every environment outside explicit dev/local/test is treated as production."""
    return not is_development(environment)


def require_production_api_key(environment: str, api_key: str | None, *, env_name: str) -> None:
    """Raise at startup when a non-development environment has no shared secret configured."""
    if is_production(environment) and not (api_key or "").strip():
        raise RuntimeError(f"{env_name} is required in production")


def make_api_key_dependency(
    api_key: str | Callable[[], str | None] | None,
    *,
    detail: str = "invalid or missing API key",
) -> Callable[..., None]:
    """Build a FastAPI dependency that enforces ``api_key`` when set.

    ``api_key`` may be a string or a zero-arg callable (so tests can monkeypatch
    settings after the app is built).
    """

    def require_api_key(
        authorization: str | None = Header(default=None),
        x_api_key: str | None = Header(default=None),
    ) -> None:
        raw = api_key() if callable(api_key) else api_key
        expected = (raw or "").strip()
        if not expected:
            return
        token = ""
        if authorization and authorization.lower().startswith("bearer "):
            token = authorization[7:].strip()
        token = token or (x_api_key or "").strip()
        if not token or not api_key_matches(token, expected):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=error_detail("unauthorized", detail),
                headers={"WWW-Authenticate": "Bearer"},
            )

    return require_api_key

"""Shared FastAPI health routes and request error monitoring."""

import json
import logging
from collections.abc import Callable, Sequence
from typing import Any, TypedDict

from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import Response
from pydantic_settings import BaseSettings, SettingsConfigDict

from linearml_core.auth import is_production, require_production_api_key
from linearml_core.contracts import ServiceManifest, add_manifest_route
from linearml_core.logging import configure_json_logging
from linearml_core.metrics import add_metrics_route
from linearml_core.middleware import (
    DEFAULT_MAX_REQUEST_BYTES,
    BodySizeLimitMiddleware,
    RequestIdMiddleware,
)
from linearml_core.openapi import docs_urls

logger = logging.getLogger(__name__)

# Default wall-clock budget for a single predict call (seconds).
DEFAULT_PREDICT_TIMEOUT_S = 60.0

# Sentry is process-wide; a test suite or a multi-app process must not re-init.
_error_monitoring_started = False


class UvicornOptions(TypedDict, total=False):
    host: str
    port: int
    log_level: str
    log_config: None
    factory: bool
    limit_concurrency: int
    timeout_keep_alive: int
    timeout_graceful_shutdown: int


class _SentrySettings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore")

    sentry_dsn: str = ""
    sentry_environment: str = ""
    sentry_release: str = ""


def configure_error_monitoring(*, service: str, environment: str) -> bool:
    """Start Sentry from ``SENTRY_DSN``. Returns whether reporting is on.

    Inert three separate ways, so this can land before a DSN exists and before
    ``sentry-sdk`` is in the lock: no DSN, no package, or a failed init each
    leave the service running exactly as it did before.
    """
    global _error_monitoring_started
    if _error_monitoring_started:
        return True
    sentry_cfg = _SentrySettings()
    dsn = sentry_cfg.sentry_dsn.strip()
    if not dsn:
        return False
    try:
        import sentry_sdk
    except ImportError:
        logger.warning(
            "SENTRY_DSN is set but sentry-sdk is not installed; "
            "add sentry-sdk to packages/core/pyproject.toml to enable reporting"
        )
        return False
    try:
        sentry_sdk.init(
            dsn=dsn,
            environment=sentry_cfg.sentry_environment.strip() or environment,
            release=sentry_cfg.sentry_release.strip() or None,
            # Predict payloads are learner content and the API key travels in a
            # header, so neither request bodies nor PII may leave the process.
            send_default_pii=False,
            max_request_body_size="never",
            traces_sample_rate=0.0,
        )
        sentry_sdk.set_tag("service", service)
    except Exception:
        # Monitoring must never be the reason a serving app fails to start.
        logger.exception("sentry init failed; error reporting stays off")
        return False
    _error_monitoring_started = True
    return True


def reset_error_monitoring_for_tests() -> None:
    """Clears the once-per-process latch above."""
    global _error_monitoring_started
    _error_monitoring_started = False


def add_validation_error_handler(app: FastAPI) -> FastAPI:
    """Answer 422 for every invalid body, in FastAPI's default shape.

    The default handler echoes the rejected input as UTF-8, so a lone surrogate
    in a JSON string turned the 422 into a 500. ASCII escapes cannot fail.
    """

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, error: RequestValidationError) -> Response:
        return Response(
            json.dumps({"detail": jsonable_encoder(error.errors())}),
            status_code=422,
            media_type="application/json",
        )

    return app


def add_liveness_route(
    app: FastAPI,
    *,
    service: str,
    live: Callable[[], dict[str, Any]] | None = None,
) -> FastAPI:
    """Register ``GET /healthz`` — pure liveness, always 200 while up.

    ``live()``, if given, returns the full response body (no dependency
    checks — liveness must never itself depend on anything that can be down).
    Default body is ``{"ok": True, "service": service}``.
    """

    @app.get("/healthz", tags=["meta"])
    def healthz() -> dict[str, Any]:
        return live() if live is not None else {"ok": True, "service": service}

    return app


def add_readiness_route(
    app: FastAPI,
    *,
    service: str,
    ready: Callable[[], bool | dict[str, Any]] | None = None,
) -> FastAPI:
    """Register ``GET /readyz`` — 503 until the service is ready to serve.

    ``ready()`` may return a bool, or a dict containing a ``"ready"`` key plus
    whatever extra detail should be echoed back (e.g. ``{"ready": True,
    "trained": [...]}``). Exceptions from ``ready()`` count as not-ready
    rather than crashing the route, so a flaky dependency check degrades to a
    failed healthcheck instead of a 500.
    """

    @app.get("/readyz", tags=["meta"])
    def readyz() -> dict[str, Any]:
        if ready is None:
            return {"ready": True, "service": service}
        try:
            result = ready()
        except Exception as exc:  # readiness probes must never crash the route
            logger.warning("readiness check failed for %s", service, exc_info=True)
            raise HTTPException(
                status_code=503,
                detail={"service": service, "error": "service readiness check failed"},
            ) from exc
        body = result if isinstance(result, dict) else {"ready": bool(result)}
        ok = body.get("ready", bool(result))
        if not ok:
            raise HTTPException(status_code=503, detail=body)
        return body

    return app


def add_health_routes(
    app: FastAPI,
    *,
    service: str,
    live: Callable[[], dict[str, Any]] | None = None,
    ready: Callable[[], bool | dict[str, Any]] | None = None,
) -> FastAPI:
    """Register both ``/healthz`` and ``/readyz`` — see the two route helpers."""
    add_liveness_route(app, service=service, live=live)
    add_readiness_route(app, service=service, ready=ready)
    return app


def create_service_app(
    *,
    service: str,
    title: str,
    version: str,
    environment: str,
    api_key: str | Callable[[], str | None] | None = None,
    api_key_env_name: str | None = None,
    summary: str | None = None,
    description: str = "",
    lifespan: Any | None = None,
    configure_logging: bool = True,
    configure_monitoring: bool = True,
    max_request_bytes: int | None = DEFAULT_MAX_REQUEST_BYTES,
    extra_middlewares: Sequence[tuple[Any, dict[str, Any]]] = (),
    include_request_id: bool = True,
    include_validation_handler: bool = True,
    include_metrics: bool = True,
    metrics_dependencies: Sequence[Any] | None = None,
    live: Callable[[], dict[str, Any]] | None = None,
    ready: Callable[[], bool | dict[str, Any]] | None = None,
    include_liveness: bool = True,
    include_readiness: bool = True,
    manifest: ServiceManifest | None = None,
) -> FastAPI:
    """Construct a FastAPI service app with shared auth, logging, middleware, and probes."""
    if api_key_env_name:
        raw_key = api_key() if callable(api_key) else api_key
        require_production_api_key(environment, raw_key, env_name=api_key_env_name)
    if configure_logging and is_production(environment):
        configure_json_logging(service=service, env=environment)
    if configure_monitoring:
        configure_error_monitoring(service=service, environment=environment)

    fastapi_kwargs: dict[str, Any] = {
        "title": title,
        "version": version,
        "description": description,
        "lifespan": lifespan,
        **docs_urls(environment),
    }
    if summary is not None:
        fastapi_kwargs["summary"] = summary
    app = FastAPI(**fastapi_kwargs)

    # Starlette executes middleware last-added outermost: add body limits first,
    # then service-specific middlewares (e.g. security headers), then request ID
    # and metrics so 413 responses still carry request IDs and security headers.
    if max_request_bytes is not None:
        app.add_middleware(BodySizeLimitMiddleware, max_bytes=max_request_bytes)
    for middleware_cls, kwargs in extra_middlewares:
        app.add_middleware(middleware_cls, **kwargs)
    if include_request_id:
        app.add_middleware(RequestIdMiddleware)
    if include_metrics:
        add_metrics_route(app, service=service, dependencies=metrics_dependencies)
    if include_validation_handler:
        add_validation_error_handler(app)
    if include_liveness:
        add_liveness_route(app, service=service, live=live)
    if include_readiness:
        add_readiness_route(app, service=service, ready=ready)
    if manifest is not None:
        add_manifest_route(app, manifest)
    return app

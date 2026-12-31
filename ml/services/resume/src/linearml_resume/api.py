from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Mapping
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from linearml_core.auth import api_key_matches, is_development, is_production
from linearml_core.contracts import ServiceEndpoint, ServiceManifest
from linearml_core.serving import create_service_app
from pydantic import ValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.formparsers import MultiPartParser

from linearml_resume.api_middleware import (
    ServiceHTTPMiddleware,
    _close_registry,
    _error_response,
    _plain_mapping,
    _sanitize_health_mapping,
)
from linearml_resume.api_routes_llm import register_llm_config_routes
from linearml_resume.api_routes_resume import register_resume_action_routes
from linearml_resume.api_workers import WorkerCoordinator
from linearml_resume.config import Settings
from linearml_resume.errors import ServiceError
from linearml_resume.models import (
    FormatsResponse,
    HealthResponse,
    ParsersResponse,
)

logger = logging.getLogger(__name__)

__all__ = ["ServiceHTTPMiddleware", "create_app"]


def _build_default_parser_registry(resolved_settings: Settings) -> Any:
    from linearml_resume.parsers import default_parsers

    return default_parsers(default_phone_region=resolved_settings.default_phone_region)


def create_app(
    *,
    parser_registry: Any | None = None,
    extractor_registry: Any | None = None,
    settings: Settings | None = None,
) -> FastAPI:
    resolved_settings = settings or Settings.from_env()
    if is_development(resolved_settings.environment):
        if not resolved_settings.api_key:
            logger.warning(
                "RESUME_PARSER_API_KEY unset — /api/parse and /api/extract are "
                "UNAUTHENTICATED (dev only)"
            )
        if not resolved_settings.admin_api_key:
            logger.warning(
                "RESUME_PARSER_ADMIN_API_KEY unset — LLM config admin routes are "
                "UNAUTHENTICATED (dev only)"
            )
    else:
        if not resolved_settings.admin_api_key:
            raise RuntimeError("RESUME_PARSER_ADMIN_API_KEY is required outside development")
        if not resolved_settings.api_key:
            raise RuntimeError("RESUME_PARSER_API_KEY is required outside development")
    MultiPartParser.spool_max_size = max(
        MultiPartParser.spool_max_size,
        resolved_settings.max_upload_bytes + resolved_settings.multipart_envelope_bytes + 1,
    )
    if parser_registry is None:
        parser_registry = _build_default_parser_registry(resolved_settings)
    if extractor_registry is None:
        from linearml_resume.extractors import default_extractors

        extractor_registry = default_extractors()

    from linearml_resume.parsers.llm import LLMConfigStore, configured_llm_parsers

    llm_config_store = LLMConfigStore(
        resolved_settings.llm_config_path,
        allow_plaintext_keys=resolved_settings.allow_plaintext_llm_keys,
        environment=resolved_settings.environment,
    )

    workers = WorkerCoordinator(
        max_concurrent_parses=resolved_settings.max_concurrent_parses,
        parse_timeout_seconds=resolved_settings.parse_timeout_seconds,
    )

    def refresh_llm_parsers() -> None:
        replace_group = getattr(parser_registry, "replace_group", None)
        if callable(replace_group):
            try:
                replace_group(
                    "llm-",
                    configured_llm_parsers(
                        llm_config_store,
                        resolved_settings.llm_timeout_seconds,
                    ),
                    on_remove=workers.retire_parser,
                )
            except TypeError:
                replace_group(
                    "llm-",
                    configured_llm_parsers(
                        llm_config_store,
                        resolved_settings.llm_timeout_seconds,
                    ),
                )

    refresh_llm_parsers()

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        try:
            yield
        finally:
            await workers.drain()
            await _close_registry(parser_registry)

    def _extract_token(
        authorization: str | None,
        x_api_key: str | None,
    ) -> str:
        token = ""
        if authorization and authorization.lower().startswith("bearer "):
            token = authorization[7:].strip()
        return token or (x_api_key or "").strip()

    def require_api_key(
        authorization: str | None = Header(default=None),
        x_api_key: str | None = Header(default=None),
    ) -> None:
        api_key = resolved_settings.api_key
        if not api_key:
            return
        token = _extract_token(authorization, x_api_key)
        if not token or not api_key_matches(token, api_key):
            raise ServiceError("unauthorized", "invalid or missing API key", 401)

    def require_admin_api_key(
        authorization: str | None = Header(default=None),
        x_api_key: str | None = Header(default=None),
    ) -> None:
        api_key = resolved_settings.admin_api_key
        if not api_key:
            return
        token = _extract_token(authorization, x_api_key)
        if not token or not api_key_matches(token, api_key):
            raise ServiceError("unauthorized", "invalid or missing admin API key", 401)

    parse_auth = [Depends(require_api_key)]
    admin_auth = [Depends(require_admin_api_key)]
    metrics_deps = parse_auth if resolved_settings.api_key else None

    def _ready() -> dict[str, Any]:
        # Uniform readiness gate alongside pad/erp: ready once at least one
        # parser AND one extractor engine registered. Reuses the sync snapshot
        # (not the async worker-cached one) since this route handler is sync.
        # Production blocks only on spaCy blank-model fallback — Spark/lazy
        # engines reporting unavailable/not_started must not fail the deploy gate.
        snapshot = health_snapshot_sync()
        engines = snapshot.engines if isinstance(snapshot.engines, dict) else None
        fallback_active = _engines_using_fallback(engines)
        production = is_production(resolved_settings.environment)
        spacy_engine = engines.get("spacy-v1") if isinstance(engines, dict) else None
        spacy_blank = isinstance(spacy_engine, Mapping) and (
            spacy_engine.get("fallback") is True
            or spacy_engine.get("using_fallback") is True
            or spacy_engine.get("using_fallback_model") is True
        )
        ready = (
            snapshot.parsers >= 1 and snapshot.extractors >= 1 and not (production and spacy_blank)
        )
        return {
            "ready": ready,
            "parsers": snapshot.parsers,
            "extractors": snapshot.extractors,
            "degraded": snapshot.status == "degraded" or fallback_active,
            "fallback": fallback_active,
            "status": snapshot.status,
            "engines": snapshot.engines,
        }

    app = create_service_app(
        service="linearml-resume",
        title="Linear Resume Parser API",
        version="1.0.0",
        environment=resolved_settings.environment,
        lifespan=lifespan,
        max_request_bytes=None,
        extra_middlewares=((ServiceHTTPMiddleware, {"settings": resolved_settings}),),
        include_request_id=False,
        include_validation_handler=False,
        include_metrics=True,
        metrics_dependencies=metrics_deps,
        include_liveness=False,
        ready=_ready,
        manifest=ServiceManifest(
            service="linearml-resume",
            version="1.0.0",
            application="resume",
            description="Resume extraction and multi-engine parsing capabilities.",
            owner="LinearBits",
            capabilities=(
                "resume.extract",
                "resume.parse",
                "resume.parser-catalog",
                "resume.llm-config-management",
            ),
            endpoints=(
                ServiceEndpoint(name="manifest", method="GET", path="/manifest"),
                ServiceEndpoint(name="liveness", method="GET", path="/healthz"),
                ServiceEndpoint(name="readiness", method="GET", path="/readyz"),
                ServiceEndpoint(name="parsers", method="GET", path="/api/parsers"),
                ServiceEndpoint(name="formats", method="GET", path="/api/formats"),
                ServiceEndpoint(name="parse", method="POST", path="/api/parse"),
                ServiceEndpoint(name="extract", method="POST", path="/api/extract"),
                ServiceEndpoint(name="llm-configs", method="GET", path="/api/llm-configs"),
                ServiceEndpoint(
                    name="llm-config-upsert",
                    method="PUT",
                    path="/api/llm-configs/{slug}",
                ),
                ServiceEndpoint(
                    name="llm-config-delete",
                    method="DELETE",
                    path="/api/llm-configs/{slug}",
                ),
                ServiceEndpoint(
                    name="llm-config-test",
                    method="POST",
                    path="/api/llm-configs/{slug}/test",
                ),
            ),
        ),
    )
    app.state.settings = resolved_settings
    app.state.parser_registry = parser_registry
    app.state.extractor_registry = extractor_registry
    app.state.llm_config_store = llm_config_store

    @app.exception_handler(ServiceError)
    async def service_error_handler(_: Request, error: ServiceError) -> JSONResponse:
        return _error_response(error.status_code, error.code, error.message)

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(_: Request, __: RequestValidationError) -> JSONResponse:
        return _error_response(422, "invalid_request", "request validation failed")

    @app.exception_handler(StarletteHTTPException)
    async def http_error_handler(_: Request, error: StarletteHTTPException) -> JSONResponse:
        code = {
            404: "not_found",
            405: "method_not_allowed",
        }.get(error.status_code, "http_error")
        message = {
            404: "route not found",
            405: "method not allowed",
        }.get(error.status_code, "request failed")
        return _error_response(error.status_code, code, message)

    @app.exception_handler(Exception)
    async def unhandled_error_handler(request: Request, error: Exception) -> JSONResponse:
        logger.error(
            "unhandled API error",
            extra={
                "error_type": type(error).__name__,
                "path": request.url.path,
                "request_id": getattr(request.state, "request_id", ""),
            },
        )
        return _error_response(500, "internal_error", "internal server error")

    def parser_descriptors() -> list[dict[str, Any]]:
        return [_plain_mapping(value) for value in parser_registry.descriptors()]

    def extractor_descriptors() -> list[dict[str, Any]]:
        values: list[dict[str, Any]] = []
        for descriptor in extractor_registry.descriptors():
            value = _plain_mapping(descriptor)
            advertised_max = value.get("maxBytes", value.get("max_bytes"))
            if isinstance(advertised_max, int):
                value["maxBytes"] = min(advertised_max, resolved_settings.max_upload_bytes)
                value.pop("max_bytes", None)
            values.append(value)
        return values

    def engine_readiness_sync() -> dict[str, Any] | None:
        value: Any = None
        for attribute in ("engine_readiness", "readiness", "health", "engines"):
            candidate = getattr(parser_registry, attribute, None)
            if candidate is None:
                continue
            try:
                value = candidate() if callable(candidate) else candidate
            except Exception as error:
                logger.error(
                    "engine readiness check failed",
                    extra={"error_type": type(error).__name__},
                )
                return {"status": "unavailable"}
            break
        if not isinstance(value, Mapping):
            return None
        result = _sanitize_health_mapping(value)
        try:
            json.dumps(result)
        except (TypeError, ValueError):
            return {key: "registered" for key in result}
        return result

    def _engines_using_fallback(engines: dict[str, Any] | None) -> bool:
        if not isinstance(engines, dict):
            return False
        for value in engines.values():
            if not isinstance(value, Mapping):
                continue
            if value.get("status") in {"degraded", "error", "unavailable"}:
                return True
            if value.get("fallback") is True or value.get("baseFallback") is True:
                return True
            if value.get("using_fallback") is True or value.get("using_fallback_model") is True:
                return True
        return False

    def health_snapshot_sync() -> HealthResponse:
        engines = engine_readiness_sync()
        degraded = _engines_using_fallback(engines)
        return HealthResponse(
            status="degraded" if degraded else "ok",
            parsers=len(parser_descriptors()),
            extractors=len(extractor_descriptors()),
            engines=engines,
        )

    async def health_snapshot() -> HealthResponse:
        worker = workers.current_health_worker()
        if worker is None:
            worker = asyncio.create_task(asyncio.to_thread(health_snapshot_sync))
            workers.track_health_worker(worker)
        try:
            return await asyncio.wait_for(
                asyncio.shield(worker),
                timeout=resolved_settings.health_timeout_seconds,
            )
        except TimeoutError:
            return HealthResponse(
                status="degraded",
                parsers=0,
                extractors=0,
                engines={
                    "status": "unavailable",
                    "reason": "health snapshot timed out",
                },
            )
        except asyncio.CancelledError:
            raise
        except Exception as error:
            logger.error(
                "engine readiness worker failed",
                extra={"error_type": type(error).__name__},
            )
            return HealthResponse(
                status="degraded",
                parsers=0,
                extractors=0,
                engines={"status": "unavailable"},
            )

    @app.get("/healthz", response_model=HealthResponse, response_model_exclude_none=True)
    async def health() -> HealthResponse:
        return await health_snapshot()

    @app.get("/api/parsers", response_model=ParsersResponse, dependencies=parse_auth)
    async def list_parsers() -> ParsersResponse:
        try:
            return ParsersResponse.model_validate({"parsers": parser_descriptors()})
        except (TypeError, ValidationError) as error:
            logger.error(
                "invalid parser registry contract",
                extra={"error_type": type(error).__name__},
            )
            raise ServiceError(
                "parser_catalog_failed",
                "parser catalog is unavailable",
                500,
            ) from error

    register_llm_config_routes(
        app,
        llm_config_store=llm_config_store,
        settings=resolved_settings,
        workers=workers,
        admin_auth=admin_auth,
        refresh_llm_parsers=refresh_llm_parsers,
    )

    @app.get("/api/formats", response_model=FormatsResponse, dependencies=parse_auth)
    async def list_formats() -> FormatsResponse:
        try:
            return FormatsResponse.model_validate(
                {
                    "formats": extractor_descriptors(),
                    "maxUploadBytes": resolved_settings.max_upload_bytes,
                }
            )
        except (TypeError, ValidationError) as error:
            logger.error(
                "invalid extractor registry contract",
                extra={"error_type": type(error).__name__},
            )
            raise ServiceError(
                "format_catalog_failed",
                "file format catalog is unavailable",
                500,
            ) from error

    register_resume_action_routes(
        app,
        resolved_settings=resolved_settings,
        parser_registry=parser_registry,
        extractor_registry=extractor_registry,
        workers=workers,
        parse_auth=parse_auth,
        logger=logger,
    )

    return app

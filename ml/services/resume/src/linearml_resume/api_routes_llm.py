from __future__ import annotations

import asyncio
from collections.abc import Callable, Sequence
from typing import Any

from fastapi import FastAPI
from fastapi.responses import Response

from linearml_resume.api_workers import WorkerCoordinator
from linearml_resume.config import Settings
from linearml_resume.errors import ServiceError, parser_service_error
from linearml_resume.models import (
    LLMConfigResponse,
    LLMConfigsResponse,
    LLMConfigTestResponse,
    LLMConfigUpsert,
)


def register_llm_config_routes(
    app: FastAPI,
    *,
    llm_config_store: Any,
    settings: Settings,
    workers: WorkerCoordinator,
    admin_auth: Sequence[Any],
    refresh_llm_parsers: Callable[[], None],
) -> None:
    from linearml_resume.parsers.llm import (
        LLMConfig,
        LLMResumeParser,
        validate_base_url,
    )

    @app.get(
        "/api/llm-configs",
        response_model=LLMConfigsResponse,
        dependencies=admin_auth,
    )
    async def list_llm_configs() -> LLMConfigsResponse:
        configs = await asyncio.to_thread(llm_config_store.list)
        return LLMConfigsResponse.model_validate(
            {"configs": [config.sanitized() for config in configs]}
        )

    config_mutation_lock = asyncio.Lock()

    @app.put(
        "/api/llm-configs/{slug}",
        response_model=LLMConfigResponse,
        dependencies=admin_auth,
    )
    async def upsert_llm_config(slug: str, payload: LLMConfigUpsert) -> LLMConfigResponse:
        def _apply() -> LLMConfig:
            normalized_slug = slug.strip().lower()
            existing = llm_config_store.get(normalized_slug)
            base_url = validate_base_url(
                payload.base_url,
                payload.provider,
                environment=settings.environment,
            )
            destination_unchanged = bool(
                existing is not None
                and existing.provider == payload.provider
                and existing.base_url == base_url
            )
            if payload.api_key is None:
                credential = (
                    existing.api_key if destination_unchanged and existing is not None else None
                )
            else:
                credential = payload.api_key.get_secret_value()
            config = llm_config_store.upsert(
                LLMConfig(
                    slug=slug,
                    name=payload.name,
                    provider=payload.provider,
                    enabled=payload.enabled,
                    base_url=base_url,
                    model=payload.model,
                    api_key=credential,
                    options=payload.options,
                )
            )
            refresh_llm_parsers()
            return config

        try:
            async with config_mutation_lock:
                config = await asyncio.to_thread(_apply)
        except PermissionError as error:
            raise ServiceError("llm_plaintext_keys_disabled", str(error), 403) from error
        except ValueError as error:
            raise ServiceError("invalid_llm_config", str(error), 422) from error
        return LLMConfigResponse.model_validate({"config": config.sanitized()})

    @app.delete(
        "/api/llm-configs/{slug}",
        status_code=204,
        dependencies=admin_auth,
    )
    async def delete_llm_config(slug: str) -> Response:
        def _delete() -> bool:
            deleted = bool(llm_config_store.delete(slug.strip().lower()))
            if deleted:
                refresh_llm_parsers()
            return deleted

        async with config_mutation_lock:
            deleted = await asyncio.to_thread(_delete)
        if not deleted:
            raise ServiceError("llm_config_not_found", "LLM configuration was not found", 404)
        return Response(status_code=204)

    @app.post(
        "/api/llm-configs/{slug}/test",
        response_model=LLMConfigTestResponse,
        dependencies=admin_auth,
    )
    async def test_llm_config(slug: str) -> LLMConfigTestResponse:
        config = await asyncio.to_thread(llm_config_store.get, slug.strip().lower())
        if config is None:
            raise ServiceError("llm_config_not_found", "LLM configuration was not found", 404)
        if not config.ready:
            raise ServiceError(
                "llm_config_not_ready",
                "LLM configuration is not ready",
                409,
            )
        parser = LLMResumeParser(
            config,
            settings.llm_timeout_seconds,
            environment=settings.environment,
        )
        if not workers.llm_test_admission_lock.acquire(blocking=False):
            raise ServiceError(
                "llm_test_busy",
                "another LLM connection test is still running",
                409,
            )
        try:
            worker = asyncio.create_task(
                asyncio.to_thread(parser.parse, "Jordan Lee\nSoftware Engineer")
            )
            workers.track_llm_test_worker(worker)
        except Exception:
            workers.llm_test_admission_lock.release()
            raise
        try:
            await asyncio.wait_for(
                asyncio.shield(worker),
                timeout=settings.llm_timeout_seconds + 1,
            )
        except TimeoutError as error:
            raise ServiceError("llm_test_timeout", "LLM connection test timed out", 408) from error
        except Exception as error:
            service_error = parser_service_error(error)
            raise ServiceError(service_error.code, service_error.message, 502) from error
        return LLMConfigTestResponse(ok=True, message="Connection succeeded")

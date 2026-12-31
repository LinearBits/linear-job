"""Parse and file extraction HTTP route registration."""

from __future__ import annotations

import asyncio
import inspect
import json
import time
from collections.abc import Sequence
from functools import partial
from typing import Any

from fastapi import FastAPI, Request
from pydantic import ValidationError
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.formparsers import MultiPartException

from linearml_resume.api_middleware import (
    _AdmissionSlot,
    _deduplicate,
    _media_type,
    _plain_mapping,
    _request_id,
    _safe_upload_name,
)
from linearml_resume.api_workers import WorkerCoordinator
from linearml_resume.config import Settings
from linearml_resume.errors import (
    RequestLimitExceeded,
    ServiceError,
    extraction_service_error,
    parser_service_error,
)
from linearml_resume.models import (
    ExtractResponse,
    ParseRequest,
    ParseResponse,
    ParserFailure,
    ParserResult,
)
from linearml_resume.parsers.base import ParseRequestContext, RetiredParserError


def register_resume_action_routes(
    app: FastAPI,
    *,
    resolved_settings: Settings,
    parser_registry: Any,
    extractor_registry: Any,
    workers: WorkerCoordinator,
    parse_auth: Sequence[Any],
    logger: Any,
) -> None:
    @app.post(
        "/api/parse",
        response_model=ParseResponse,
        response_model_exclude_none=True,
        dependencies=parse_auth,
    )
    async def parse_resume(request: Request) -> ParseResponse:
        if _media_type(request.headers.get("content-type")) != "application/json":
            raise ServiceError(
                "content_type",
                "Content-Type must be application/json",
                415,
            )

        chunks: list[bytes] = []
        size = 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > resolved_settings.max_body_bytes:
                raise RequestLimitExceeded(
                    "body_too_large",
                    "request body is too large",
                    413,
                )
            chunks.append(chunk)

        try:
            raw_request = json.loads(b"".join(chunks))
        except (json.JSONDecodeError, UnicodeDecodeError) as error:
            raise ServiceError(
                "invalid_json",
                "request body must be valid JSON",
                400,
            ) from error
        if not isinstance(raw_request, dict):
            raise ServiceError(
                "invalid_json",
                "request body must be a JSON object",
                400,
            )
        try:
            payload = ParseRequest.model_validate(raw_request, strict=True)
        except ValidationError as error:
            raise ServiceError(
                "invalid_json",
                "request body must match the parse request schema",
                400,
            ) from error

        if not payload.text.strip():
            raise ServiceError("empty_text", "text must not be empty", 422)
        if len(payload.text) > resolved_settings.max_text_characters:
            raise ServiceError(
                "text_too_large",
                f"text must contain at most {resolved_settings.max_text_characters} characters",
                413,
            )

        requested_ids = payload.parser_ids or []
        if len(requested_ids) > resolved_settings.max_parser_ids:
            raise ServiceError(
                "invalid_parser_ids",
                f"parserIds may contain at most {resolved_settings.max_parser_ids} values",
                400,
            )
        if any(not parser_id.strip() for parser_id in requested_ids):
            raise ServiceError(
                "invalid_parser_ids",
                "parserIds must contain non-empty identifiers",
                400,
            )

        unique_ids = _deduplicate(requested_ids)
        try:
            selected = list(parser_registry.resolve(unique_ids or None))
        except RetiredParserError as error:
            raise ServiceError("invalid_parser_ids", str(error), 400) from error
        except Exception as error:
            raise ServiceError(
                "invalid_parser_ids",
                "parserIds contains an unknown or unavailable parser identifier",
                400,
            ) from error
        if not selected:
            raise ServiceError("no_parsers", "no parsers are registered", 503)
        request_context = ParseRequestContext()

        def parse_failure(
            descriptor: dict[str, Any],
            started: float,
            code: str,
            message: str,
        ) -> ParserFailure:
            return ParserFailure.model_validate(
                {
                    "parser": descriptor,
                    "error": {"code": code, "message": message},
                    "durationMs": (time.perf_counter() - started) * 1000,
                }
            )

        async def execute_parser(
            parser: Any,
            descriptor: dict[str, Any],
            started: float,
            slot: _AdmissionSlot,
        ) -> tuple[ParserResult | None, ParserFailure | None]:
            if workers.parser_worker_is_busy(parser):
                failure = parse_failure(
                    descriptor,
                    started,
                    "parser_busy",
                    "parser is still finishing a previous timed-out request",
                )
                return None, failure

            def parse_in_thread() -> Any:
                with workers.parser_lock(parser):
                    parse_with_context = getattr(parser, "parse_with_context", None)
                    if callable(parse_with_context):
                        return parse_with_context(payload.text, request_context)
                    return parser.parse(payload.text)

            worker = asyncio.create_task(asyncio.to_thread(parse_in_thread))
            workers.track_parse_worker(slot, worker)
            try:
                parsed = await asyncio.wait_for(
                    asyncio.shield(worker),
                    timeout=resolved_settings.parse_timeout_seconds,
                )
                parsed_value = _plain_mapping(parsed)
                result = ParserResult.model_validate(
                    {
                        "parser": descriptor,
                        "resume": parsed_value.get("resume"),
                        "diagnostics": parsed_value.get("diagnostics"),
                        "durationMs": (time.perf_counter() - started) * 1000,
                    }
                )
                return result, None
            except TimeoutError:
                # Keep the shielded worker tracked as busy until the thread finishes.
                # asyncio cancellation cannot stop CPU-bound to_thread parsers.
                workers.track_worker(parser, worker)
                error = ServiceError(
                    "parse_timeout",
                    "parser exceeded its execution time limit",
                    408,
                )
            except asyncio.CancelledError:
                workers.track_worker(parser, worker)
                raise
            except Exception as raw_error:
                error = parser_service_error(raw_error)

            return None, parse_failure(descriptor, started, error.code, error.message)

        async def run_parser(
            parser: Any,
        ) -> tuple[ParserResult | None, ParserFailure | None]:
            descriptor_value = getattr(parser, "descriptor", None)
            if callable(descriptor_value):
                descriptor_value = descriptor_value()
            descriptor = _plain_mapping(descriptor_value)
            started = time.perf_counter()
            # Admit before queueing on the per-parser scheduling lock: past the cap
            # we shed load instead of letting callers pile up waiting for threads
            # that timed-out requests are still holding.
            if not workers.parse_admission.acquire(blocking=False):
                return None, parse_failure(
                    descriptor,
                    started,
                    "parse_busy",
                    "parse capacity is exhausted; retry shortly",
                )
            slot = _AdmissionSlot(workers.parse_admission)
            try:
                async with workers.parser_scheduling_lock(parser):
                    return await execute_parser(parser, descriptor, started, slot)
            finally:
                slot.release_if_unclaimed()

        started = time.perf_counter()
        outcomes = await asyncio.gather(*(run_parser(parser) for parser in selected))
        results: list[ParserResult] = []
        failures: list[ParserFailure] = []
        for result, failure in outcomes:
            if result is not None:
                results.append(result)
            if failure is not None:
                failures.append(failure)

        merged = None
        if len(results) >= 2:
            from linearml_resume.parsers.merge import merge_parser_results

            merged_payload = merge_parser_results(
                [result.model_dump(by_alias=True) for result in results]
            )
            if merged_payload is not None:
                merged_payload["durationMs"] = (time.perf_counter() - started) * 1000
                merged = ParserResult.model_validate(merged_payload)

        return ParseResponse(
            requestId=getattr(request.state, "request_id", _request_id()),
            durationMs=(time.perf_counter() - started) * 1000,
            results=results,
            failures=failures or None,
            merged=merged,
        )

    @app.post("/api/extract", response_model=ExtractResponse, dependencies=parse_auth)
    async def extract_resume(request: Request) -> ExtractResponse:
        deadline = time.monotonic() + resolved_settings.extraction_timeout_seconds
        admission_acquired = False
        admission_transferred = False
        form = None
        try:
            if _media_type(request.headers.get("content-type")) != "multipart/form-data":
                raise ServiceError(
                    "content_type",
                    "Content-Type must be multipart/form-data",
                    415,
                )

            form_kwargs: dict[str, int] = {"max_files": 2, "max_fields": 20}
            if "max_part_size" in inspect.signature(request.form).parameters:
                form_kwargs["max_part_size"] = resolved_settings.max_upload_bytes + 1
            remaining_upload = deadline - time.monotonic()
            if remaining_upload <= 0:
                raise ServiceError(
                    "upload_timeout",
                    "resume upload timed out",
                    408,
                )
            try:
                form = await asyncio.wait_for(
                    request.form(**form_kwargs),
                    timeout=remaining_upload,
                )
            except TimeoutError as error:
                raise ServiceError(
                    "upload_timeout",
                    "resume upload timed out",
                    408,
                ) from error
            uploads = [
                value
                for key, value in form.multi_items()
                if key == "file" and isinstance(value, UploadFile)
            ]
            if len(uploads) > 1:
                raise ServiceError("multiple_files", "upload exactly one file field", 400)
            if not uploads or not uploads[0].filename:
                raise ServiceError("missing_file", "multipart field file is required", 400)

            upload = uploads[0]
            remaining_read = deadline - time.monotonic()
            if remaining_read <= 0:
                raise ServiceError(
                    "upload_timeout",
                    "resume upload timed out",
                    408,
                )
            try:
                data = await asyncio.wait_for(
                    upload.read(resolved_settings.max_upload_bytes + 1),
                    timeout=remaining_read,
                )
            except TimeoutError as error:
                raise ServiceError(
                    "upload_timeout",
                    "resume upload timed out",
                    408,
                ) from error
            if len(data) > resolved_settings.max_upload_bytes:
                raise ServiceError(
                    "file_too_large",
                    f"file exceeds the {resolved_settings.max_upload_bytes} byte upload limit",
                    413,
                )

            filename = _safe_upload_name(upload.filename)
            upload_media_type = upload.content_type or "application/octet-stream"
            remaining_extract = deadline - time.monotonic()
            if remaining_extract <= 0:
                raise ServiceError(
                    "extraction_timeout",
                    "document extraction timed out",
                    408,
                )
            if not workers.extraction_admission.acquire(blocking=False):
                raise ServiceError("extraction_busy", "document extractor is busy", 503)
            admission_acquired = True
            try:
                worker = asyncio.create_task(
                    asyncio.to_thread(
                        partial(
                            extractor_registry.extract,
                            filename,
                            upload_media_type,
                            data,
                            timeout_seconds=remaining_extract,
                        )
                    )
                )
                workers.track_extraction_worker(worker)
                admission_transferred = True
                try:
                    format_value, result_value = await asyncio.wait_for(
                        asyncio.shield(worker),
                        timeout=remaining_extract,
                    )
                except TimeoutError as error:
                    raise ServiceError(
                        "extraction_timeout",
                        "document extraction timed out",
                        408,
                    ) from error
                except asyncio.CancelledError:
                    raise
            except ServiceError:
                raise
            except Exception as error:
                raise extraction_service_error(error) from error

            format_data = _plain_mapping(format_value)
            result_data = _plain_mapping(result_value)
            text = result_data.get("text")
            if not isinstance(text, str):
                raise ServiceError("extraction_failed", "document extraction failed", 500)
            if len(text) > resolved_settings.max_text_characters:
                raise ServiceError(
                    "text_too_large",
                    f"extracted text exceeds {resolved_settings.max_text_characters} characters",
                    413,
                )

            mime_types = format_data.get("mimeTypes", format_data.get("mime_types", []))
            canonical_media_type = (
                mime_types[0]
                if isinstance(mime_types, (list, tuple)) and mime_types
                else upload_media_type
            )
            return ExtractResponse.model_validate(
                {
                    "file": {
                        "name": filename,
                        "formatId": format_data.get("id"),
                        "mediaType": canonical_media_type,
                        "sizeBytes": len(data),
                    },
                    "text": text,
                    "warnings": result_data.get("warnings", []),
                    "metrics": result_data.get("metrics", {}),
                }
            )
        except RequestLimitExceeded:
            raise
        except ServiceError:
            raise
        except MultiPartException as error:
            message = str(error).lower()
            if "file" in message and "maximum" in message:
                raise ServiceError(
                    "multiple_files",
                    "upload exactly one file field",
                    400,
                ) from error
            raise ServiceError(
                "invalid_multipart",
                "multipart request is malformed",
                400,
            ) from error
        except StarletteHTTPException as error:
            message = str(error.detail).lower()
            if error.status_code == 400 and "file" in message and "maximum" in message:
                raise ServiceError(
                    "multiple_files",
                    "upload exactly one file field",
                    400,
                ) from error
            raise ServiceError(
                "invalid_multipart",
                "multipart request is malformed",
                400,
            ) from error
        except ValidationError as error:
            logger.error(
                "invalid extractor result contract",
                extra={"error_type": type(error).__name__},
            )
            raise ServiceError("extraction_failed", "document extraction failed", 500) from error
        finally:
            if form is not None:
                close = getattr(form, "close", None)
                if callable(close):
                    close_result = close()
                    if inspect.isawaitable(close_result):
                        await close_result
            if admission_acquired and not admission_transferred:
                workers.extraction_admission.release()

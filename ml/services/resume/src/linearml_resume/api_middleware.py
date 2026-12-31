from __future__ import annotations

import asyncio
import inspect
import logging
import re
import secrets
import threading
from collections.abc import Mapping, Sequence
from dataclasses import asdict, is_dataclass
from pathlib import PurePath, PureWindowsPath
from typing import Any

from fastapi.responses import JSONResponse, Response
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from linearml_resume.config import Settings
from linearml_resume.errors import RequestLimitExceeded

logger = logging.getLogger(__name__)


def _request_id() -> str:
    return f"rp_{secrets.token_hex(12)}"


def _error_response(status_code: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"error": {"code": code, "message": message}},
    )


class ServiceHTTPMiddleware:
    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        self.app = app
        self.allowed_origins = frozenset(settings.allowed_origins)
        self.llm_config_body_limit = min(settings.max_body_bytes, 64 << 10)
        self.route_limits = {
            ("POST", "/api/parse"): (
                settings.max_body_bytes,
                "body_too_large",
                "request body is too large",
            ),
            ("POST", "/api/extract"): (
                settings.max_upload_bytes + settings.multipart_envelope_bytes,
                "file_too_large",
                "multipart request exceeds the upload limit",
            ),
        }

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        origin = headers.get("origin", "").strip().rstrip("/")
        origin_is_allowed = bool(origin) and origin in self.allowed_origins
        request_id = _request_id()
        scope.setdefault("state", {})["request_id"] = request_id

        response_started = False

        async def send_with_headers(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
                response_headers = MutableHeaders(scope=message)
                response_headers["x-content-type-options"] = "nosniff"
                response_headers["referrer-policy"] = "no-referrer"
                response_headers["x-request-id"] = request_id
                if origin_is_allowed:
                    response_headers["access-control-allow-origin"] = origin
                    existing_vary = response_headers.get("vary", "")
                    vary_values = [v.strip() for v in existing_vary.split(",") if v.strip()]
                    if not any(v.lower() == "origin" for v in vary_values):
                        vary_values.append("Origin")
                    response_headers["vary"] = ", ".join(vary_values)
                    response_headers["access-control-allow-methods"] = (
                        "GET, POST, PUT, DELETE, OPTIONS"
                    )
                    response_headers["access-control-allow-headers"] = (
                        "Content-Type, Authorization, X-API-Key"
                    )
                    response_headers["access-control-max-age"] = "600"
            await send(message)

        if origin and origin not in self.allowed_origins:
            response = _error_response(403, "origin_not_allowed", "origin is not allowed")
            await response(scope, receive, send_with_headers)
            return

        if scope["method"] == "OPTIONS":
            preflight: Response = (
                _error_response(
                    400,
                    "missing_origin",
                    "Origin is required for preflight requests",
                )
                if not origin
                else Response(status_code=204)
            )
            await preflight(scope, receive, send_with_headers)
            return

        route_path = scope["path"]
        root_path = scope.get("root_path", "")
        if root_path and (route_path == root_path or route_path.startswith(root_path + "/")):
            route_path = route_path[len(root_path) :] or "/"
        route_limit = self.route_limits.get((scope["method"], route_path))
        if (
            route_limit is None
            and scope["method"] == "PUT"
            and route_path.startswith("/api/llm-configs/")
        ):
            route_limit = (
                self.llm_config_body_limit,
                "body_too_large",
                "request body is too large",
            )
        if route_limit is None:
            await self.app(scope, receive, send_with_headers)
            return

        limit, error_code, error_message = route_limit
        declared_lengths = headers.getlist("content-length")
        if declared_lengths:
            parsed_lengths: set[int] = set()
            for raw in declared_lengths:
                trimmed = raw.strip(" \t")
                if not re.fullmatch(r"[0-9]+", trimmed) or len(trimmed) > 32:
                    response = _error_response(
                        400,
                        "invalid_content_length",
                        "Content-Length must be a non-negative integer",
                    )
                    await response(scope, receive, send_with_headers)
                    return
                try:
                    parsed_lengths.add(int(trimmed))
                except ValueError:
                    response = _error_response(
                        400,
                        "invalid_content_length",
                        "Content-Length must be a non-negative integer",
                    )
                    await response(scope, receive, send_with_headers)
                    return
            if len(parsed_lengths) > 1:
                response = _error_response(
                    400,
                    "invalid_content_length",
                    "conflicting Content-Length headers",
                )
                await response(scope, receive, send_with_headers)
                return
            if next(iter(parsed_lengths)) > limit:
                response = _error_response(413, error_code, error_message)
                await response(scope, receive, send_with_headers)
                return

        received = 0

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise RequestLimitExceeded(error_code, error_message, 413)
            return message

        try:
            await self.app(scope, limited_receive, send_with_headers)
        except RequestLimitExceeded as error:
            if response_started:
                raise
            response = _error_response(error.status_code, error.code, error.message)
            await response(scope, receive, send_with_headers)


def _plain_mapping(value: Any) -> dict[str, Any]:
    if isinstance(value, Mapping):
        return dict(value)
    to_dict = getattr(value, "to_dict", None)
    if callable(to_dict):
        converted = to_dict()
        if isinstance(converted, Mapping):
            return dict(converted)
    model_dump = getattr(value, "model_dump", None)
    if callable(model_dump):
        converted = model_dump(by_alias=True)
        if isinstance(converted, Mapping):
            return dict(converted)
    if is_dataclass(value) and not isinstance(value, type):
        return asdict(value)
    raise TypeError(f"{type(value).__name__} is not a mapping-like API value")


def _media_type(content_type: str | None) -> str:
    return (content_type or "").split(";", 1)[0].strip().lower()


def _safe_upload_name(value: str | None) -> str:
    normalized = (value or "").replace("\\", "/").strip()
    name = PurePath(normalized).name
    name = "".join(character for character in name if character >= " " and character != "\x7f")
    if name in {"", ".", ".."}:
        return "resume"
    if len(name) <= 255:
        return name
    suffix = PurePath(name).suffix[:32]
    stem_limit = max(1, 255 - len(suffix))
    return f"{name[:stem_limit]}{suffix}"


def _deduplicate(values: Sequence[str]) -> list[str]:
    return list(dict.fromkeys(values))


_UNSAFE_HEALTH_VALUE = object()


def _sanitize_health_value(value: Any) -> Any:
    if isinstance(value, Mapping):
        return _sanitize_health_mapping(value)
    if isinstance(value, list | tuple):
        sanitized = [_sanitize_health_value(item) for item in value]
        return [item for item in sanitized if item is not _UNSAFE_HEALTH_VALUE]
    if isinstance(value, str) and (
        PurePath(value).is_absolute() or PureWindowsPath(value).is_absolute()
    ):
        return _UNSAFE_HEALTH_VALUE
    return value


def _sanitize_health_mapping(value: Mapping[Any, Any]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for raw_key, item in value.items():
        key = str(raw_key)
        normalized_key = key.casefold()
        if any(fragment in normalized_key for fragment in ("path", "cache", "directory", "folder")):
            continue
        sanitized = _sanitize_health_value(item)
        if sanitized is not _UNSAFE_HEALTH_VALUE:
            result[key] = sanitized
    return result


class _AdmissionSlot:
    """One parse permit whose lifetime is tied to the worker thread, not the request.

    asyncio cancellation cannot stop a CPU-bound ``to_thread`` parser, so a
    request that times out must not hand its permit straight back while the
    thread is still burning CPU — doing so lets sustained timeouts oversubscribe
    the shared thread pool until every later request wedges behind dead work.
    """

    __slots__ = ("_claimed", "_guard", "_released", "_semaphore")

    def __init__(self, semaphore: threading.Semaphore) -> None:
        self._semaphore = semaphore
        self._guard = threading.Lock()
        self._claimed = False
        self._released = False

    def claim(self) -> None:
        """Hand ownership to a worker; the request path stops being responsible."""
        with self._guard:
            self._claimed = True

    def release(self) -> None:
        with self._guard:
            if self._released:
                return
            self._released = True
        self._semaphore.release()

    def release_if_unclaimed(self) -> None:
        with self._guard:
            if self._claimed or self._released:
                return
            self._released = True
        self._semaphore.release()


async def _close_registry(registry: Any) -> None:
    close = getattr(registry, "close", None)
    if not callable(close):
        return
    try:
        result = await asyncio.to_thread(close)
        if inspect.isawaitable(result):
            await result
    except Exception as error:
        logger.error("parser registry shutdown failed", extra={"error_type": type(error).__name__})

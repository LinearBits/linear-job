"""HTTP request middleware shared by LinearBits ML services."""

import re
import uuid
from collections.abc import Callable
from typing import Any

from linearml_core.errors import error_detail
from linearml_core.logging import bind_request_id, reset_request_id

DEFAULT_MAX_REQUEST_BYTES = 1 * 1024 * 1024
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")


class _BodyTooLarge(BaseException):
    """Control-flow signal raised by streaming receive when a body exceeds max_bytes.

    Inherits from BaseException so inner FastAPI ``@app.exception_handler(Exception)``
    handlers do not swallow it as an HTTP 500 before ``BodySizeLimitMiddleware``
    can answer with HTTP 413.
    """


class RequestIdMiddleware:
    """Attach ``X-Request-Id`` to every request/response and logging context.

    Implemented as pure ASGI middleware (avoiding Starlette's BaseHTTPMiddleware
    per-request anyio task-group overhead).
    """

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict[str, Any], receive: Callable, send: Callable) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        request_id = ""
        for name, value in scope.get("headers") or ():
            if name == b"x-request-id":
                candidate = value.decode("latin-1").strip()
                if _REQUEST_ID_RE.fullmatch(candidate):
                    request_id = candidate
                break
        if not request_id:
            request_id = uuid.uuid4().hex

        state = scope.setdefault("state", {})
        state["request_id"] = request_id
        token = bind_request_id(request_id)

        request_id_bytes = request_id.encode("latin-1")

        async def send_with_request_id(message: dict[str, Any]) -> None:
            if message.get("type") == "http.response.start":
                headers = list(message.get("headers") or ())
                headers = [(k, v) for k, v in headers if k.lower() != b"x-request-id"]
                headers.append((b"x-request-id", request_id_bytes))
                message = {**message, "headers": headers}
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_id)
        finally:
            reset_request_id(token)


class BodySizeLimitMiddleware:
    """Reject oversized bodies without buffering the whole request ahead of auth.

    A pure ASGI middleware rather than ``BaseHTTPMiddleware`` so declared
    ``Content-Length`` headers are rejected immediately and streamed/chunked
    bodies are counted incrementally as the downstream route reads them.
    """

    _BODY_METHODS = frozenset({"POST", "PUT", "PATCH"})

    def __init__(self, app: Any, *, max_bytes: int = DEFAULT_MAX_REQUEST_BYTES) -> None:
        if max_bytes < 1:
            raise ValueError("max_bytes must be positive")
        self.app = app
        self.max_bytes = max_bytes

    async def _reject_with(
        self,
        scope: dict[str, Any],
        receive: Callable,
        send: Callable,
        *,
        status_code: int,
        code: str,
        message: str,
    ) -> None:
        from starlette.responses import JSONResponse

        response = JSONResponse(
            status_code=status_code,
            content={"detail": error_detail(code, message)},
        )
        await response(scope, receive, send)

    async def _reject(self, scope: dict[str, Any], receive: Callable, send: Callable) -> None:
        await self._reject_with(
            scope,
            receive,
            send,
            status_code=413,
            code="request_too_large",
            message=f"request body exceeds {self.max_bytes} bytes",
        )

    async def __call__(self, scope: dict[str, Any], receive: Callable, send: Callable) -> None:
        if scope.get("type") != "http" or scope.get("method") not in self._BODY_METHODS:
            await self.app(scope, receive, send)
            return

        declared_values = [
            value for name, value in scope.get("headers") or [] if name == b"content-length"
        ]
        if declared_values:
            parsed_lengths: set[int] = set()
            for raw in declared_values:
                trimmed = raw.strip(b" \t")
                if not re.fullmatch(rb"[0-9]+", trimmed) or len(trimmed) > 32:
                    length = -1
                else:
                    try:
                        length = int(trimmed)
                    except ValueError:
                        length = -1
                if length < 0:
                    await self._reject_with(
                        scope,
                        receive,
                        send,
                        status_code=400,
                        code="invalid_content_length",
                        message="invalid Content-Length header",
                    )
                    return
                parsed_lengths.add(length)
            if len(parsed_lengths) > 1:
                await self._reject_with(
                    scope,
                    receive,
                    send,
                    status_code=400,
                    code="invalid_content_length",
                    message="conflicting Content-Length headers",
                )
                return
            if next(iter(parsed_lengths)) > self.max_bytes:
                await self._reject(scope, receive, send)
                return

        total = 0
        response_started = False

        async def limited_receive() -> dict[str, Any]:
            nonlocal total
            message = await receive()
            if message.get("type") == "http.request":
                total += len(message.get("body") or b"")
                if total > self.max_bytes:
                    raise _BodyTooLarge
            return message

        async def tracked_send(message: dict[str, Any]) -> None:
            nonlocal response_started
            if message.get("type") == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except _BodyTooLarge:
            if not response_started:
                await self._reject(scope, receive, send)

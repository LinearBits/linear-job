"""Minimal Prometheus text exposition for inference services."""

from __future__ import annotations

import threading
import time
from collections import defaultdict
from collections.abc import Sequence
from typing import Any

from fastapi import FastAPI
from starlette.responses import PlainTextResponse

_KNOWN_HTTP_METHODS = frozenset({"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"})


def normalize_http_method(method: str) -> str:
    upper = str(method or "").strip().upper()
    return upper if upper in _KNOWN_HTTP_METHODS else "OTHER"


def _escape_label(value: Any) -> str:
    return (
        str(value)
        .replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("\n", "\\n")
        .replace("\r", "\\r")
    )


class SimpleMetrics:
    """Process-local counters + latency sums (no external deps)."""

    def __init__(self, *, service: str) -> None:
        self.service = service
        self._lock = threading.Lock()
        self._requests: dict[tuple[str, str, str], int] = defaultdict(int)
        self._latency: dict[tuple[str, str], tuple[float, int]] = {}

    def observe(self, method: str, path: str, status: int, seconds: float) -> None:
        normalized_method = normalize_http_method(method)
        key = (normalized_method, path, str(status))
        lat_key = (normalized_method, path)
        with self._lock:
            self._requests[key] += 1
            total, count = self._latency.get(lat_key, (0.0, 0))
            self._latency[lat_key] = (total + seconds, count + 1)

    def render(self) -> str:
        with self._lock:
            requests = self._requests.copy()
            latency = self._latency.copy()
        lines = [
            "# HELP http_requests_total HTTP requests",
            "# TYPE http_requests_total counter",
        ]
        service = _escape_label(self.service)
        for (method, path, status), count in sorted(requests.items()):
            lines.append(
                f'http_requests_total{{service="{service}",method="{_escape_label(method)}",'
                f'path="{_escape_label(path)}",status="{_escape_label(status)}"}} {count}'
            )
        latency_rows = sorted(latency.items())
        lines.append("# HELP http_request_duration_seconds_sum Request latency sum")
        lines.append("# TYPE http_request_duration_seconds_sum counter")
        for (method, path), (total, _) in latency_rows:
            lines.append(
                f'http_request_duration_seconds_sum{{service="{service}",'
                f'method="{_escape_label(method)}",path="{_escape_label(path)}"}} {total:.6f}'
            )
        lines.append("# HELP http_request_duration_seconds_count Request latency count")
        lines.append("# TYPE http_request_duration_seconds_count counter")
        for (method, path), (_, count) in latency_rows:
            lines.append(
                f'http_request_duration_seconds_count{{service="{service}",'
                f'method="{_escape_label(method)}",path="{_escape_label(path)}"}} {count}'
            )
        return "\n".join(lines) + "\n"


class MetricsMiddleware:
    """Pure ASGI request latency/status counter middleware."""

    def __init__(self, app: Any, metrics: SimpleMetrics) -> None:
        self.app = app
        self.metrics = metrics

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return
        start = time.perf_counter()
        status_code = 500

        async def send_wrapper(message: dict[str, Any]) -> None:
            nonlocal status_code
            if message.get("type") == "http.response.start":
                status_code = int(message.get("status", 500))
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            route = scope.get("route")
            path = route.path if route is not None else "<unmatched>"
            self.metrics.observe(
                scope.get("method", "GET"),
                path,
                status_code,
                time.perf_counter() - start,
            )


def add_metrics_route(
    app: FastAPI,
    *,
    service: str,
    dependencies: Sequence[Any] | None = None,
) -> SimpleMetrics:
    """Attach middleware + ``GET /metrics`` Prometheus exposition.

    When ``dependencies`` is provided (typically an API-key dependency), ``/metrics``
    is protected the same way as prediction routes. Callers should pass auth when
    ``api_key`` is non-empty.
    """
    metrics = SimpleMetrics(service=service)
    app.add_middleware(MetricsMiddleware, metrics=metrics)
    route_deps = list(dependencies) if dependencies else None

    @app.get("/metrics", include_in_schema=False, dependencies=route_deps)
    async def prometheus_metrics() -> PlainTextResponse:
        return PlainTextResponse(metrics.render(), media_type="text/plain; version=0.0.4")

    return metrics

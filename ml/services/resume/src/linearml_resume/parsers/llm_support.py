"""Support types, DNS/HTTP primitives, and payload normalization for LLM resume parsing."""

from __future__ import annotations

import functools
import http.client
import ipaddress
import os
import queue
import re
import ssl
import threading
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any
from urllib.request import Request

from .base import (
    ParserError,
    ResumeData,
    ResumeEducation,
    ResumeExperience,
    ResumeProject,
)

LLM_PROVIDERS = ("openai-compatible", "anthropic", "gemini")
_SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
_OPTION_KEYS = frozenset({"temperature", "max_tokens"})
_DEFAULT_URLS = {
    "openai-compatible": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com",
    "gemini": "https://generativelanguage.googleapis.com/v1beta",
}
_RESUME_KEYS = (
    "name",
    "headline",
    "email",
    "phone",
    "location",
    "links",
    "summary",
    "skills",
    "experience",
    "education",
    "projects",
    "awards",
    "publications",
    "certifications",
    "languages",
)
_SYSTEM_PROMPT = """Extract the resume into strict JSON. Return JSON only, without markdown.
Use exactly this shape and empty strings or arrays when data is absent:
{"name":"","headline":"","email":"","phone":"","location":"","links":[],"summary":"","skills":[],"experience":[{"role":"","company":"","location":"","startDate":"","endDate":"","current":false,"highlights":[]}],"education":[{"institution":"","degree":"","field":"","location":"","startDate":"","endDate":""}],"projects":[{"name":"","description":"","technologies":[],"link":""}],"awards":[],"publications":[],"certifications":[],"languages":[]}
Do not invent facts and do not include additional keys."""

_MAX_PROVIDER_RESPONSE_BYTES = 2 << 20

Transport = Callable[[Request, float], dict[str, Any]]


@dataclass(slots=True)
class _DNSLookup:
    hostname: str
    ready: threading.Event = field(default_factory=threading.Event)
    addresses: list[ipaddress.IPv4Address | ipaddress.IPv6Address] | None = None
    error: BaseException | None = None
    cancelled: bool = False


class _BoundedDNSResolver:
    _POOL_SIZE = 4

    def __init__(self) -> None:
        self._queue: queue.Queue[_DNSLookup] = queue.Queue(maxsize=64)
        self._lock = threading.Lock()
        self._workers: list[threading.Thread] = []

    def _ensure_worker(self) -> None:
        with self._lock:
            alive = [worker for worker in self._workers if worker.is_alive()]
            while len(alive) < self._POOL_SIZE:
                worker = threading.Thread(
                    target=self._run,
                    name=f"resume-llm-dns-{len(alive) + 1}",
                    daemon=True,
                )
                worker.start()
                alive.append(worker)
            self._workers = alive

    @staticmethod
    def _lookup(hostname: str) -> list[ipaddress.IPv4Address | ipaddress.IPv6Address]:
        import socket

        infos = socket.getaddrinfo(hostname, None, type=socket.SOCK_STREAM)
        addresses: list[ipaddress.IPv4Address | ipaddress.IPv6Address] = []
        seen: set[str] = set()
        for info in infos:
            address = str(info[4][0])
            if address in seen:
                continue
            seen.add(address)
            addresses.append(ipaddress.ip_address(address))
        return addresses

    def _run(self) -> None:
        while True:
            request = self._queue.get()
            try:
                if request.cancelled:
                    continue
                request.addresses = self._lookup(request.hostname)
            except BaseException as error:
                request.error = error
            finally:
                request.ready.set()
                self._queue.task_done()

    def resolve(
        self,
        hostname: str,
        timeout_seconds: float,
    ) -> list[ipaddress.IPv4Address | ipaddress.IPv6Address]:
        request = _DNSLookup(hostname)
        self._ensure_worker()
        try:
            self._queue.put_nowait(request)
        except queue.Full as error:
            raise ValueError("baseUrl hostname resolution is busy") from error
        if not request.ready.wait(max(0.001, timeout_seconds)):
            request.cancelled = True
            raise ValueError("baseUrl hostname resolution timed out")
        if request.error is not None:
            raise ValueError("baseUrl hostname could not be resolved") from request.error
        if not request.addresses:
            raise ValueError("baseUrl hostname could not be resolved")
        return request.addresses


class LLMProviderError(ParserError):
    code = "llm_provider_error"


class LLMResponseError(ParserError):
    code = "llm_response_invalid"


@dataclass(frozen=True, slots=True)
class LLMConfig:
    slug: str
    name: str
    provider: str
    enabled: bool
    base_url: str
    model: str
    api_key: str | None = None
    options: Mapping[str, int | float] | None = None

    @property
    def parser_id(self) -> str:
        return f"llm-{self.slug}"

    @property
    def requires_credential(self) -> bool:
        return True

    @property
    def ready(self) -> bool:
        return bool(
            self.enabled
            and self.model
            and self.base_url
            and (self.api_key or not self.requires_credential)
        )

    def sanitized(self) -> dict[str, Any]:
        reason = "ready"
        if not self.enabled:
            reason = "disabled"
        elif not self.model:
            reason = "model is required"
        elif not self.base_url:
            reason = "base URL is required"
        elif self.requires_credential and not self.api_key:
            reason = "credential is required"
        return {
            "slug": self.slug,
            "parserId": self.parser_id,
            "name": self.name,
            "provider": self.provider,
            "enabled": self.enabled,
            "baseUrl": self.base_url,
            "model": self.model,
            "options": dict(self.options or {}),
            "hasCredential": bool(self.api_key),
            "ready": self.ready,
            "readiness": reason,
        }

    def persisted(self) -> dict[str, Any]:
        value = self.sanitized()
        for key in ("parserId", "hasCredential", "ready", "readiness"):
            value.pop(key)
        value["apiKey"] = self.api_key
        return value


_NAT64_WELL_KNOWN = ipaddress.IPv6Network("64:ff9b::/96")
_NAT64_LOCAL = ipaddress.IPv6Network("64:ff9b:1::/48")


def _ip_is_blocked(
    ip: ipaddress.IPv4Address | ipaddress.IPv6Address, *, allow_loopback: bool
) -> bool:
    if ip.is_loopback:
        return not allow_loopback
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return _ip_is_blocked(ip.ipv4_mapped, allow_loopback=allow_loopback)
        if ip in _NAT64_WELL_KNOWN or ip in _NAT64_LOCAL:
            embedded_v4 = ipaddress.IPv4Address(ip.packed[-4:])
            return _ip_is_blocked(embedded_v4, allow_loopback=allow_loopback)
        if ip.is_site_local:
            return True
    return bool(
        not ip.is_global
        or ip.is_private
        or ip.is_link_local
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
    )


_DEV_ENVIRONMENTS = frozenset({"dev", "development", "local", "test"})


def _allow_loopback_http(environment: str | None = None) -> bool:
    resolved = (
        (
            environment
            or os.getenv("RESUME_PARSER_ENVIRONMENT")
            or os.getenv("LINEAR_ML_ENVIRONMENT")
            or os.getenv("APP_ENV")
            or os.getenv("GO_ENV")
            or os.getenv("ENVIRONMENT")
            or os.getenv("RAILWAY_ENVIRONMENT_NAME")
            or os.getenv("RAILWAY_ENVIRONMENT")
            or "development"
        )
        .strip()
        .casefold()
    )
    return resolved in _DEV_ENVIRONMENTS


@functools.lru_cache(maxsize=1)
def _default_ssl_context() -> ssl.SSLContext:
    return ssl.create_default_context()


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    if False:  # type-checker declarations for stdlib HTTPSConnection internals
        _tunnel_host: str | None
        _create_connection: Any
        source_address: tuple[str, int] | None
        _context: ssl.SSLContext

    def __init__(
        self,
        hostname: str,
        connect_ip: str,
        port: int,
        timeout: float,
    ) -> None:
        super().__init__(
            hostname,
            port=port,
            timeout=timeout,
            context=_default_ssl_context(),
        )
        self._connect_ip = connect_ip

    def connect(self) -> None:
        if self._tunnel_host:
            raise OSError("HTTP tunneling is not supported")
        self.sock = self._create_connection(
            (self._connect_ip, self.port),
            self.timeout,
            self.source_address,
        )
        self.sock = self._context.wrap_socket(self.sock, server_hostname=self.host)


def _request_payload(config: LLMConfig, text: str) -> tuple[str, dict[str, str], dict[str, Any]]:
    from urllib.parse import quote

    user_message = f"Resume text:\n{text}"
    options = dict(config.options or {})
    max_tokens = int(options.get("max_tokens", 4096))
    temperature = float(options.get("temperature", 0))
    if config.provider == "openai-compatible":
        return (
            f"{config.base_url}/chat/completions",
            {"Authorization": f"Bearer {config.api_key}"},
            {
                "model": config.model,
                "messages": [
                    {"role": "system", "content": _SYSTEM_PROMPT},
                    {"role": "user", "content": user_message},
                ],
                "temperature": temperature,
                "max_tokens": max_tokens,
                "response_format": {"type": "json_object"},
            },
        )
    if config.provider == "anthropic":
        return (
            f"{config.base_url}/v1/messages",
            {"x-api-key": str(config.api_key), "anthropic-version": "2023-06-01"},
            {
                "model": config.model,
                "system": _SYSTEM_PROMPT,
                "messages": [{"role": "user", "content": user_message}],
                "temperature": temperature,
                "max_tokens": max_tokens,
            },
        )
    if config.provider == "gemini":
        model = quote(config.model, safe="")
        return (
            f"{config.base_url}/models/{model}:generateContent",
            {"x-goog-api-key": str(config.api_key)},
            {
                "systemInstruction": {"parts": [{"text": _SYSTEM_PROMPT}]},
                "contents": [{"role": "user", "parts": [{"text": user_message}]}],
                "generationConfig": {
                    "temperature": temperature,
                    "maxOutputTokens": max_tokens,
                    "responseMimeType": "application/json",
                },
            },
        )
    raise ValueError("provider is not supported")


def _response_content(provider: str, response: Mapping[str, Any]) -> str:
    try:
        if provider == "openai-compatible":
            value = response["choices"][0]["message"]["content"]
        elif provider == "anthropic":
            value = next(item["text"] for item in response["content"] if item["type"] == "text")
        elif provider == "gemini":
            value = response["candidates"][0]["content"]["parts"][0]["text"]
        else:
            raise LLMResponseError("LLM provider returned an invalid response")
    except (KeyError, IndexError, StopIteration, TypeError) as error:
        raise LLMResponseError("LLM provider returned an invalid response") from error
    if not isinstance(value, str) or not value.strip():
        raise LLMResponseError("LLM provider returned an invalid response")
    return value.strip()


def _response_truncated(provider: str, response: Mapping[str, Any]) -> bool:
    """Whether the provider stopped because it reached the output token limit."""
    try:
        if provider == "anthropic":
            return response["stop_reason"] == "max_tokens"
        if provider == "gemini":
            return response["candidates"][0]["finishReason"] == "MAX_TOKENS"
        return response["choices"][0]["finish_reason"] == "length"
    except (KeyError, IndexError, TypeError):
        return False


def _strings(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [item.strip() for item in value if isinstance(item, str) and item.strip()]


def _text(value: Any) -> str:
    return value.strip() if isinstance(value, str) else ""


def _objects(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, dict)]


def _normalize_resume(value: Any) -> ResumeData:
    if not isinstance(value, dict):
        raise LLMResponseError("LLM response does not contain a resume object")
    source = value.get("resume", value)
    if not isinstance(source, dict):
        raise LLMResponseError("LLM response does not contain a resume object")
    experience: list[ResumeExperience] = []
    for item in _objects(source.get("experience")):
        experience.append(
            {
                "role": _text(item.get("role")),
                "company": _text(item.get("company")),
                "location": _text(item.get("location")),
                "startDate": _text(item.get("startDate")),
                "endDate": _text(item.get("endDate")),
                "current": item.get("current") is True,
                "highlights": _strings(item.get("highlights")),
            }
        )
    education: list[ResumeEducation] = []
    for item in _objects(source.get("education")):
        education.append(
            {
                "institution": _text(item.get("institution")),
                "degree": _text(item.get("degree")),
                "field": _text(item.get("field")),
                "location": _text(item.get("location")),
                "startDate": _text(item.get("startDate")),
                "endDate": _text(item.get("endDate")),
            }
        )
    projects: list[ResumeProject] = []
    for item in _objects(source.get("projects")):
        projects.append(
            {
                "name": _text(item.get("name")),
                "description": _text(item.get("description")),
                "technologies": _strings(item.get("technologies")),
                "link": _text(item.get("link")),
            }
        )
    return {
        "name": _text(source.get("name")),
        "headline": _text(source.get("headline")),
        "email": _text(source.get("email")),
        "phone": _text(source.get("phone")),
        "location": _text(source.get("location")),
        "links": _strings(source.get("links")),
        "summary": _text(source.get("summary")),
        "skills": _strings(source.get("skills")),
        "experience": experience,
        "education": education,
        "projects": projects,
        "awards": _strings(source.get("awards")),
        "publications": _strings(source.get("publications")),
        "certifications": _strings(source.get("certifications")),
        "languages": _strings(source.get("languages")),
    }

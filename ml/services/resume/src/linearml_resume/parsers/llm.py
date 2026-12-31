from __future__ import annotations

import http.client
import ipaddress
import json
import math
import os
import re
import ssl
import threading
import time
from collections.abc import Mapping
from contextvars import ContextVar
from dataclasses import replace
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from urllib.request import Request

from .base import ParserDescriptor, ParserResult, ResumeParser
from .llm_support import (
    _DEFAULT_URLS,
    _MAX_PROVIDER_RESPONSE_BYTES,
    _OPTION_KEYS,
    _RESUME_KEYS,
    _SLUG,
    LLM_PROVIDERS,
    LLMConfig,
    LLMProviderError,
    LLMResponseError,
    Transport,
    _allow_loopback_http,
    _BoundedDNSResolver,
    _ip_is_blocked,
    _normalize_resume,
    _PinnedHTTPSConnection,
    _request_payload,
    _response_content,
    _response_truncated,
)

__all__ = [
    "LLM_PROVIDERS",
    "LLMConfig",
    "LLMConfigStore",
    "LLMProviderError",
    "LLMResponseError",
    "LLMResumeParser",
    "Transport",
    "configured_llm_parsers",
    "validate_base_url",
    "validate_config",
]

_DNS_RESOLVER = _BoundedDNSResolver()
_CURRENT_LLM_ENVIRONMENT: ContextVar[str | None] = ContextVar(
    "linearml_resume_llm_environment",
    default=None,
)


def _resolve_host_ips(
    hostname: str, *, timeout_seconds: float = 2.0
) -> list[ipaddress.IPv4Address | ipaddress.IPv6Address]:
    try:
        return [ipaddress.ip_address(hostname)]
    except ValueError:
        pass
    return _DNS_RESOLVER.resolve(hostname, timeout_seconds)


def validate_base_url(
    value: str,
    provider: str,
    *,
    environment: str | None = None,
    require_dns: bool = True,
) -> str:
    normalized = value.strip().rstrip("/") or _DEFAULT_URLS[provider]
    parsed = urlsplit(normalized)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("baseUrl must be an http(s) URL without credentials, query, or fragment")
    try:
        port = parsed.port
    except ValueError as error:
        raise ValueError("baseUrl contains an invalid port") from error
    if port is not None and not 1 <= port <= 65535:
        raise ValueError("baseUrl contains an invalid port")
    hostname = parsed.hostname or ""
    resolved_env = environment if environment is not None else _CURRENT_LLM_ENVIRONMENT.get()
    allow_loopback = parsed.scheme == "http" and _allow_loopback_http(resolved_env)
    if parsed.scheme != "https" and not allow_loopback:
        raise ValueError("baseUrl must use https for credential-bearing providers")
    try:
        ips = _resolve_host_ips(hostname)
    except ValueError:
        # Preserve localhost short-circuit for offline DX when DNS is unavailable.
        if allow_loopback and (hostname == "localhost" or hostname.endswith(".localhost")):
            return normalized
        # A saved provider was checked when it was added, and every request
        # checks its address again, so a DNS outage must not stop startup.
        if not require_dns:
            return normalized
        raise
    if any(_ip_is_blocked(ip, allow_loopback=allow_loopback) for ip in ips):
        raise ValueError("baseUrl must not target private, link-local, or metadata addresses")
    if parsed.scheme != "https" and not all(ip.is_loopback for ip in ips):
        raise ValueError("baseUrl must use https for credential-bearing providers")
    return normalized


def validate_config(
    config: LLMConfig, *, environment: str | None = None, require_dns: bool = True
) -> LLMConfig:
    slug = config.slug.strip().lower()
    if not _SLUG.fullmatch(slug):
        raise ValueError("slug must be a lowercase identifier")
    if config.provider not in LLM_PROVIDERS:
        raise ValueError("provider is not supported")
    name = config.name.strip()
    if not name or len(name) > 80:
        raise ValueError("name must contain 1 to 80 characters")
    model = config.model.strip()
    if len(model) > 160:
        raise ValueError("model must contain at most 160 characters")
    credential = config.api_key.strip() if config.api_key else None
    if credential and len(credential) > 4096:
        raise ValueError("credential is too long")
    options = dict(config.options or {})
    if set(options).difference(_OPTION_KEYS):
        raise ValueError("options contains an unsupported setting")
    if any(
        type(value) not in {int, float} or not math.isfinite(value) for value in options.values()
    ):
        raise ValueError("options must contain finite numbers")
    if "temperature" in options and not 0 <= options["temperature"] <= 2:
        raise ValueError("temperature must be between 0 and 2")
    if "max_tokens" in options and not 1 <= options["max_tokens"] <= 32_000:
        raise ValueError("max_tokens must be between 1 and 32000")
    return replace(
        config,
        slug=slug,
        name=name,
        model=model,
        api_key=credential,
        base_url=validate_base_url(
            config.base_url,
            config.provider,
            environment=environment,
            require_dns=require_dns,
        ),
        options=options,
    )


class LLMConfigStore:
    def __init__(
        self,
        path: Path,
        *,
        allow_plaintext_keys: bool = False,
        environment: str | None = None,
    ) -> None:
        self.path = path
        self.allow_plaintext_keys = allow_plaintext_keys
        self.environment = environment
        self._lock = threading.RLock()
        self._configs: dict[str, LLMConfig] = {}
        self._load()

    def _load(self) -> None:
        with self._lock:
            if not self.path.exists():
                return
            os.chmod(self.path, 0o600)
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            if not isinstance(raw, list):
                raise ValueError("LLM configuration file must contain a list")
            configs: dict[str, LLMConfig] = {}
            for item in raw:
                if not isinstance(item, dict):
                    raise ValueError("LLM configuration contains an invalid entry")
                config = validate_config(
                    LLMConfig(
                        slug=str(item.get("slug", "")),
                        name=str(item.get("name", "")),
                        provider=str(item.get("provider", "")),
                        enabled=item.get("enabled") is True,
                        base_url=str(item.get("baseUrl", "")),
                        model=str(item.get("model", "")),
                        api_key=item.get("apiKey") if isinstance(item.get("apiKey"), str) else None,
                        options=(
                            item.get("options") if isinstance(item.get("options"), dict) else {}
                        ),
                    ),
                    environment=self.environment,
                    require_dns=False,
                )
                if config.slug in configs:
                    raise ValueError("LLM configuration contains duplicate slugs")
                configs[config.slug] = config
            self._configs = configs

    def list(self) -> list[LLMConfig]:
        with self._lock:
            return [self._configs[key] for key in sorted(self._configs)]

    def get(self, slug: str) -> LLMConfig | None:
        with self._lock:
            return self._configs.get(slug)

    def upsert(self, config: LLMConfig) -> LLMConfig:
        config = validate_config(config, environment=self.environment)
        with self._lock:
            previous = self._configs.get(config.slug)
            self._configs[config.slug] = config
            try:
                self._persist_locked()
            except Exception:
                if previous is None:
                    self._configs.pop(config.slug, None)
                else:
                    self._configs[config.slug] = previous
                raise
        return config

    def delete(self, slug: str) -> bool:
        with self._lock:
            removed = self._configs.pop(slug, None)
            if removed is None:
                return False
            try:
                self._persist_locked()
            except Exception:
                self._configs[slug] = removed
                raise
            return True

    def _persist_locked(self) -> None:
        parent_existed = self.path.parent.exists()
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        if not parent_existed:
            os.chmod(self.path.parent, 0o700)
        records: list[dict[str, Any]] = []
        for key in sorted(self._configs):
            item = self._configs[key].persisted()
            api_key = item.get("apiKey")
            if isinstance(api_key, str) and api_key.strip() and not self.allow_plaintext_keys:
                raise PermissionError(
                    "refusing to persist LLM apiKey without "
                    "RESUME_PARSER_ALLOW_PLAINTEXT_LLM_KEYS=1 "
                    "(see SECURITY.md)"
                )
            records.append(item)
        payload = json.dumps(records, indent=2)
        temporary = self.path.with_name(
            f".{self.path.name}.{os.getpid()}.{threading.get_ident()}.tmp"
        )
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary, self.path)
            os.chmod(self.path, 0o600)
        finally:
            if temporary.exists():
                temporary.unlink()


def _request_destination(
    request: Request,
    timeout: float,
    *,
    environment: str | None = None,
) -> tuple[str, str, int, list[ipaddress.IPv4Address | ipaddress.IPv6Address]]:
    parsed = urlsplit(request.full_url)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.fragment
    ):
        raise LLMProviderError("LLM provider destination is invalid")
    try:
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
    except ValueError as error:
        raise LLMProviderError("LLM provider destination is invalid") from error
    resolved_env = environment if environment is not None else _CURRENT_LLM_ENVIRONMENT.get()
    allow_loopback = parsed.scheme == "http" and _allow_loopback_http(resolved_env)
    if parsed.scheme != "https" and not allow_loopback:
        raise LLMProviderError("LLM provider destination is not allowed")
    try:
        addresses = _resolve_host_ips(
            parsed.hostname,
            timeout_seconds=min(2.0, max(0.001, timeout)),
        )
    except ValueError as error:
        raise LLMProviderError("LLM provider hostname could not be resolved") from error
    if any(_ip_is_blocked(address, allow_loopback=allow_loopback) for address in addresses):
        raise LLMProviderError("LLM provider destination is not allowed")
    if parsed.scheme == "http" and not all(address.is_loopback for address in addresses):
        raise LLMProviderError("LLM provider destination is not allowed")
    path = parsed.path or "/"
    if parsed.query:
        path = f"{path}?{parsed.query}"
    return parsed.scheme, path, port, addresses


def _default_transport(request: Request, timeout: float) -> dict[str, Any]:
    started = time.monotonic()
    scheme, path, port, addresses = _request_destination(request, timeout)
    hostname = urlsplit(request.full_url).hostname or ""
    headers = dict(request.header_items())
    default_port = 443 if scheme == "https" else 80
    host_header = f"[{hostname}]" if ":" in hostname else hostname
    if port != default_port:
        host_header = f"{host_header}:{port}"
    headers = {key: value for key, value in headers.items() if key.casefold() != "host"}
    headers["Host"] = host_header

    last_error: BaseException | None = None
    body: bytes | None = None
    for address in addresses:
        remaining = timeout - (time.monotonic() - started)
        if remaining <= 0:
            break
        connection: http.client.HTTPConnection
        if scheme == "https":
            connection = _PinnedHTTPSConnection(hostname, str(address), port, remaining)
        else:
            connection = http.client.HTTPConnection(str(address), port=port, timeout=remaining)
        try:
            connection.request(
                request.get_method(),
                path,
                body=request.data,
                headers=headers,
            )
            response = connection.getresponse()
            if 300 <= response.status < 400:
                raise LLMProviderError("LLM provider redirects are not allowed")
            if not 200 <= response.status < 300:
                raise LLMProviderError(
                    f"LLM provider rejected the request (HTTP {response.status})"
                )
            body = response.read(_MAX_PROVIDER_RESPONSE_BYTES + 1)
            if len(body) > _MAX_PROVIDER_RESPONSE_BYTES:
                raise LLMResponseError("LLM provider response is too large")
            break
        except (LLMProviderError, LLMResponseError):
            raise
        except (TimeoutError, OSError, http.client.HTTPException, ssl.SSLError) as error:
            last_error = error
        finally:
            connection.close()
    if body is None:
        raise LLMProviderError("LLM provider is unavailable") from last_error
    try:
        value = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise LLMResponseError("LLM provider returned an invalid response") from error
    if not isinstance(value, dict):
        raise LLMResponseError("LLM provider returned an invalid response")
    return value


class LLMResumeParser(ResumeParser):
    def __init__(
        self,
        config: LLMConfig,
        timeout_seconds: float,
        transport: Transport | None = None,
        *,
        environment: str | None = None,
    ) -> None:
        if not config.ready:
            raise ValueError("LLM configuration is not ready")
        self.config = config
        self.timeout_seconds = timeout_seconds
        self.environment = environment
        self.transport = transport or _default_transport
        self._descriptor: ParserDescriptor = {
            "id": config.parser_id,
            "name": config.name,
            "version": "1.0.0",
            "kind": "llm",
            "description": f"{config.provider} structured resume parser",
            "capabilities": ["identity", "experience", "education", "skills", "projects"],
        }

    @property
    def descriptor(self) -> ParserDescriptor:
        return self._descriptor

    def parse(self, text: str) -> ParserResult:
        url, headers, payload = _request_payload(self.config, text)
        request = Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", **headers},
            method="POST",
        )
        token = _CURRENT_LLM_ENVIRONMENT.set(self.environment)
        try:
            response = self.transport(request, self.timeout_seconds)
        finally:
            _CURRENT_LLM_ENVIRONMENT.reset(token)
        content = _response_content(self.config.provider, response)
        if content.startswith("```"):
            content = re.sub(r"^```(?:json)?\s*|\s*```$", "", content, flags=re.IGNORECASE)
        try:
            raw_resume = json.loads(content)
        except json.JSONDecodeError as error:
            if _response_truncated(self.config.provider, response):
                raise LLMResponseError(
                    "LLM response was cut off; raise max_tokens for this configuration"
                ) from error
            raise LLMResponseError("LLM response is not valid JSON") from error
        resume = _normalize_resume(raw_resume)
        resume_fields: Mapping[str, Any] = resume
        recognized = [
            key for key in _RESUME_KEYS if resume_fields[key] not in ("", [], False, None)
        ]
        missing = [
            key
            for key in ("name", "email", "experience", "education", "skills")
            if not resume_fields[key]
        ]
        # Content-weighted confidence (aligned with spaCy/rules diagnostics).
        confidence_weights: tuple[tuple[str, float], ...] = (
            ("name", 0.12),
            ("email", 0.10),
            ("phone", 0.04),
            ("location", 0.04),
            ("summary", 0.12),
            ("skills", 0.14),
            ("experience", 0.22),
            ("education", 0.10),
            ("projects", 0.04),
            ("headline", 0.02),
            ("links", 0.02),
            ("awards", 0.01),
            ("publications", 0.01),
            ("certifications", 0.01),
            ("languages", 0.01),
        )
        confidence = sum(weight for field, weight in confidence_weights if resume_fields.get(field))
        return {
            "resume": resume,
            "diagnostics": {
                "confidence": round(max(0.0, min(1.0, confidence)), 2),
                "recognizedSections": recognized,
                "missingFields": missing,
                "warnings": [],
                "metrics": {"characters": float(len(text))},
            },
        }

    def health(self) -> dict[str, str | bool]:
        return {"status": "ready", "provider": self.config.provider}


def configured_llm_parsers(
    store: LLMConfigStore,
    timeout_seconds: float,
    *,
    environment: str | None = None,
) -> list[LLMResumeParser]:
    env = environment if environment is not None else store.environment
    return [
        LLMResumeParser(config, timeout_seconds, environment=env)
        for config in store.list()
        if config.ready
    ]

"""Canonical structured JSON logging and redaction helpers for LinearBits Python services."""

from __future__ import annotations

import contextvars
import json
import logging
import re
import sys
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any, TextIO

REDACTED_PLACEHOLDER = "[REDACTED]"

request_id_var: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "request_id", default=None
)

_DEFAULT_SERVICE: str | None = None
_DEFAULT_ENV: str | None = None

_SCRUB_ATTR_KEYS = frozenset(
    {
        "email",
        "to",
        "cookie",
        "set-cookie",
        "authorization",
        "bearer",
        "password",
        "password_hash",
        "token",
        "access_token",
        "refresh_token",
        "secret",
        "api_key",
        "x_api_key",
        "apikey",
        "client_secret",
        "webhook_secret",
        "private_key",
        "database_url",
        "dsn",
        "jwt",
        "privatekey",
        "clientsecret",
        "passwordhash",
        "passphrase",
        "signing_key",
        "encryption_key",
        "stripe_key",
        "secret_key",
        "access_key",
        "hmac_key",
        "session_key",
        "jwt_key",
        "auth_key",
        "openai_key",
        "resend_key",
        "gemini_key",
        "anthropic_key",
        "csrf",
        "csrf_token",
        "otp",
        "credential",
        "credentials",
        "signature",
    }
)
_SCRUB_SUFFIXES = tuple(f"_{k}" for k in _SCRUB_ATTR_KEYS if "_" in k)

_EMAIL_RE = re.compile(r'[^\s@<>"\'(),;:]+@[^\s@<>"\'(),;:]+\.[^\s@<>"\'(),;:]+')
_DSN_RE = re.compile(r"([a-zA-Z][a-zA-Z0-9+.\-]*://[^:@/\s]*):([^\s/?#]+)@")
_QUERY_SECRET_RE = re.compile(
    r"(?i)([?&](?:token|key|api_key|apikey|access_token|secret|sig|signature|"
    r"x-amz-signature|x-amz-security-token)=)[^&\"'\s<>#]+"
)
_TOKEN_RE = re.compile(
    r"(?i)(bearer\s+[A-Za-z0-9._\-+/=]+|basic\s+[A-Za-z0-9+/=]{8,}|"
    r"(?:sk|rk)_(?:live|test)_[A-Za-z0-9]+|sk-[A-Za-z0-9_\-]{12,}|"
    r"re_[A-Za-z0-9_]{12,}|whsec_[A-Za-z0-9]+|phc_[A-Za-z0-9]+|"
    r"ljx_[A-Za-z0-9._\-]+|aiza[0-9A-Za-z_\-]{20,}|xox[bpasr]-[0-9A-Za-z\-]+|"
    r"gh[posru]_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|"
    r"akia[0-9A-Z]{16}|eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,})"
)

_STANDARD_RECORD_ATTRS = frozenset(
    {
        "args",
        "asctime",
        "created",
        "exc_info",
        "exc_text",
        "filename",
        "funcName",
        "levelname",
        "levelno",
        "lineno",
        "module",
        "msecs",
        "message",
        "msg",
        "name",
        "pathname",
        "process",
        "processName",
        "relativeCreated",
        "stack_info",
        "thread",
        "threadName",
        "taskName",
        "request_id",
        "service",
        "env",
        "error_code",
    }
)


def _normalize_key_snake(key: str) -> str:
    out: list[str] = []
    n = len(key)
    for i, ch in enumerate(key):
        if ch in ("-", "."):
            out.append("_")
        elif "A" <= ch <= "Z":
            if i > 0:
                prev = key[i - 1]
                prev_lower = ("a" <= prev <= "z") or ("0" <= prev <= "9")
                next_lower = i + 1 < n and "a" <= key[i + 1] <= "z"
                if prev_lower or ("A" <= prev <= "Z" and next_lower):
                    out.append("_")
            out.append(ch.lower())
        else:
            out.append(ch)
    return "".join(out)


def should_scrub_key(key: str) -> bool:
    """Return True when a structured log attribute key names secret or PII data."""
    if not key:
        return False
    lower = key.lower()
    if lower in _SCRUB_ATTR_KEYS:
        return True
    if "." in lower:
        for part in lower.split(".")[:-1]:
            if part in _SCRUB_ATTR_KEYS or _normalize_key_snake(part) in _SCRUB_ATTR_KEYS:
                return True
    normalized = _normalize_key_snake(key)
    if normalized in _SCRUB_ATTR_KEYS:
        return True
    for sep in (".", "_", "-"):
        idx = lower.rfind(sep)
        if idx >= 0 and lower[idx + 1 :] in _SCRUB_ATTR_KEYS:
            return True
    return "_" in normalized and normalized.endswith(_SCRUB_SUFFIXES)


def redact_text(text: str) -> str:
    """Scrub embedded emails, DSN credentials, URL query secrets, and known tokens."""
    if not text:
        return text
    if "://" in text and "@" in text:
        text = _DSN_RE.sub(r"\1:[redacted]@", text)
    if "@" in text:
        text = _EMAIL_RE.sub("[email]", text)
    if ("?" in text or "&" in text) and "=" in text:
        text = _QUERY_SECRET_RE.sub(r"\1[redacted]", text)
    if _TOKEN_RE.search(text):
        text = _TOKEN_RE.sub("[redacted]", text)
    return text


def redact_value(value: Any) -> Any:
    """Recursively redact mappings, sequences, and strings for safe JSON logging."""
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, Mapping):
        cleaned: dict[str, Any] = {}
        for k, v in value.items():
            key = str(k)
            if should_scrub_key(key):
                continue
            cleaned[key] = redact_value(v)
        return cleaned
    if isinstance(value, (list, tuple)):
        return [redact_value(item) for item in value]
    return value


def bind_request_id(request_id: str) -> contextvars.Token[str | None]:
    """Bind ``request_id`` into the logging context for the current task."""
    return request_id_var.set(request_id)


def reset_request_id(token: contextvars.Token[str | None]) -> None:
    """Reset the request-id context after a request completes."""
    request_id_var.reset(token)


class RequestIdFilter(logging.Filter):
    """Copy the contextvar request id onto every log record."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.__dict__["request_id"] = request_id_var.get() or "-"
        return True


class JsonFormatter(logging.Formatter):
    """Emit newline-delimited JSON matching LinearBits' canonical log schema."""

    def __init__(self, *, service: str | None = None, env: str | None = None) -> None:
        super().__init__()
        self._service = service
        self._env = env

    def format(self, record: logging.LogRecord) -> str:
        service = (
            getattr(record, "service", None) or self._service or _DEFAULT_SERVICE or record.name
        )
        env = getattr(record, "env", None) or self._env or _DEFAULT_ENV
        payload: dict[str, Any] = {
            "ts": datetime.now(UTC).isoformat(),
            "level": record.levelname.lower(),
            "service": service,
            "logger": record.name,
            "msg": redact_text(record.getMessage()),
        }
        if env:
            payload["env"] = env
        request_id = getattr(record, "request_id", None) or request_id_var.get()
        if request_id and request_id != "-":
            payload["request_id"] = request_id
        error_code = getattr(record, "error_code", None)
        if error_code:
            payload["error_code"] = str(error_code)
        for key, value in record.__dict__.items():
            if key in _STANDARD_RECORD_ATTRS or key.startswith("_"):
                continue
            if should_scrub_key(key):
                continue
            payload[key] = redact_value(value)
        if record.exc_info:
            payload["exc_info"] = redact_text(self.formatException(record.exc_info))
        return json.dumps(payload, default=str)


def configure_json_logging(
    level: str = "INFO",
    *,
    service: str | None = None,
    env: str | None = None,
    stream: TextIO | None = None,
) -> None:
    """Install a JSON formatter on the root logger (idempotent).

    HTTP services default to ``sys.stdout`` per the cross-repo logging standard;
    CLIs and stdio transports may pass ``stream=sys.stderr``.
    """
    global _DEFAULT_SERVICE, _DEFAULT_ENV
    if service is not None:
        _DEFAULT_SERVICE = service
    if env is not None:
        _DEFAULT_ENV = env
    target_stream = sys.stdout if stream is None else stream

    root = logging.getLogger()
    root.setLevel(level.upper())
    # Replace plain StreamHandlers so native stacks get JSON; leave custom ones.
    for handler in list(root.handlers):
        if isinstance(handler, logging.StreamHandler) and not isinstance(
            handler.formatter, JsonFormatter
        ):
            root.removeHandler(handler)
    existing = [h for h in root.handlers if isinstance(h.formatter, JsonFormatter)]
    if not existing:
        handler = logging.StreamHandler(target_stream)
        handler.setFormatter(JsonFormatter(service=service, env=env))
        handler.addFilter(RequestIdFilter())
        root.addHandler(handler)
    else:
        for handler in existing:
            if not any(isinstance(f, RequestIdFilter) for f in handler.filters):
                handler.addFilter(RequestIdFilter())

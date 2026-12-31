from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from linearml_core.config import resolve_environment

DEFAULT_ALLOWED_ORIGINS = (
    "http://localhost:4321",
    "http://127.0.0.1:4321",
)
ABSOLUTE_MAX_BODY_BYTES = 2 << 20
ABSOLUTE_MAX_TEXT_CHARACTERS = 400_000
ABSOLUTE_MAX_UPLOAD_BYTES = 25 << 20
ABSOLUTE_MAX_PARSE_TIMEOUT_SECONDS = 120.0
ABSOLUTE_MAX_HEALTH_TIMEOUT_SECONDS = 5.0
ABSOLUTE_MAX_LLM_TIMEOUT_SECONDS = 60.0
# The default asyncio executor tops out at min(32, cpu + 4) threads and /api/extract
# already reserves 2 of them, so keep the parse cap comfortably below that floor.
ABSOLUTE_MAX_CONCURRENT_PARSES = 24


def _default_llm_config_path() -> Path:
    return Path(__file__).resolve().parents[2] / ".runtime" / "llm-configs.json"


def _positive_int(name: str, value: str | int) -> int:
    parsed = int(value)
    if parsed <= 0:
        raise ValueError(f"{name} must be greater than zero")
    return parsed


def _positive_float(name: str, value: str | float) -> float:
    parsed = float(value)
    if parsed <= 0:
        raise ValueError(f"{name} must be greater than zero")
    return parsed


@dataclass(frozen=True, slots=True)
class Settings:
    host: str = "127.0.0.1"
    port: int = 8091
    environment: str = "development"
    api_key: str | None = field(default=None, repr=False)
    admin_api_key: str | None = field(default=None, repr=False)
    allowed_origins: tuple[str, ...] = DEFAULT_ALLOWED_ORIGINS
    max_body_bytes: int = 2 << 20
    max_text_characters: int = 400_000
    max_upload_bytes: int = 25 << 20
    multipart_envelope_bytes: int = 64 << 10
    max_parser_ids: int = 32
    max_concurrent_parses: int = 8
    parse_timeout_seconds: float = 30.0
    extraction_timeout_seconds: float = 10.0
    health_timeout_seconds: float = 0.5
    llm_config_path: Path = field(default_factory=_default_llm_config_path)
    llm_timeout_seconds: float = 20.0
    allow_plaintext_llm_keys: bool = False
    default_phone_region: str = "US"

    def __post_init__(self) -> None:
        if not self.host.strip():
            raise ValueError("host must not be empty")
        environment = self.environment.strip().casefold()
        if not environment:
            raise ValueError("environment must not be empty")
        object.__setattr__(self, "environment", environment)
        object.__setattr__(
            self,
            "api_key",
            (self.api_key or "").strip() or None,
        )
        object.__setattr__(
            self,
            "admin_api_key",
            (self.admin_api_key or "").strip() or None,
        )
        for name in (
            "port",
            "max_body_bytes",
            "max_text_characters",
            "max_upload_bytes",
            "multipart_envelope_bytes",
            "max_parser_ids",
            "max_concurrent_parses",
        ):
            if getattr(self, name) <= 0:
                raise ValueError(f"{name} must be greater than zero")
        if self.max_concurrent_parses > ABSOLUTE_MAX_CONCURRENT_PARSES:
            raise ValueError(
                "max_concurrent_parses exceeds the "
                f"{ABSOLUTE_MAX_CONCURRENT_PARSES} concurrent parse service limit"
            )
        if self.extraction_timeout_seconds <= 0:
            raise ValueError("extraction_timeout_seconds must be greater than zero")
        if self.parse_timeout_seconds <= 0:
            raise ValueError("parse_timeout_seconds must be greater than zero")
        if self.parse_timeout_seconds > ABSOLUTE_MAX_PARSE_TIMEOUT_SECONDS:
            raise ValueError("parse_timeout_seconds exceeds the 120 second service limit")
        if self.health_timeout_seconds <= 0:
            raise ValueError("health_timeout_seconds must be greater than zero")
        if self.health_timeout_seconds > ABSOLUTE_MAX_HEALTH_TIMEOUT_SECONDS:
            raise ValueError("health_timeout_seconds exceeds the 5 second service limit")
        if self.llm_timeout_seconds <= 0:
            raise ValueError("llm_timeout_seconds must be greater than zero")
        if self.llm_timeout_seconds > ABSOLUTE_MAX_LLM_TIMEOUT_SECONDS:
            raise ValueError("llm_timeout_seconds exceeds the 60 second service limit")
        object.__setattr__(
            self,
            "llm_config_path",
            Path(self.llm_config_path).expanduser().resolve(),
        )
        if self.max_body_bytes > ABSOLUTE_MAX_BODY_BYTES:
            raise ValueError("max_body_bytes exceeds the 2 MiB service limit")
        if self.max_text_characters > ABSOLUTE_MAX_TEXT_CHARACTERS:
            raise ValueError("max_text_characters exceeds the 400,000 character service limit")
        if self.max_upload_bytes > ABSOLUTE_MAX_UPLOAD_BYTES:
            raise ValueError("max_upload_bytes exceeds the 25 MiB service limit")

        normalized = tuple(
            dict.fromkeys(
                origin.strip().rstrip("/")
                for origin in self.allowed_origins
                if origin.strip().rstrip("/")
            )
        )
        object.__setattr__(self, "allowed_origins", normalized)

    @classmethod
    def from_env(cls) -> Settings:
        # Use RESUME_PARSER_ALLOWED_ORIGINS only. Do not fall back to ALLOWED_ORIGINS —
        # that name is owned by the pad API CORS allowlist in shared workspace stacks and
        # is a different service's allowlist.
        raw_origins = os.getenv("RESUME_PARSER_ALLOWED_ORIGINS", "")
        origins = (
            tuple(value for value in raw_origins.split(",") if value.strip())
            if raw_origins.strip()
            else DEFAULT_ALLOWED_ORIGINS
        )
        return cls(
            host=os.getenv("HOST", "127.0.0.1"),
            port=_positive_int("PORT", os.getenv("PORT", "8091")),
            environment=resolve_environment(("RESUME_PARSER_ENVIRONMENT",)),
            api_key=(
                os.getenv("RESUME_PARSER_API_KEY")
                or os.getenv("LINEAR_ML_API__API_KEY")
                or os.getenv("LINEAR_ML_API_KEY")
            ),
            admin_api_key=(
                os.getenv("RESUME_PARSER_ADMIN_API_KEY") or os.getenv("LINEAR_ML_ADMIN_API_KEY")
            ),
            allowed_origins=origins,
            max_body_bytes=_positive_int(
                "RESUME_PARSER_MAX_BODY_BYTES",
                os.getenv("RESUME_PARSER_MAX_BODY_BYTES", str(2 << 20)),
            ),
            max_text_characters=_positive_int(
                "RESUME_PARSER_MAX_TEXT_CHARACTERS",
                os.getenv("RESUME_PARSER_MAX_TEXT_CHARACTERS", "400000"),
            ),
            max_upload_bytes=_positive_int(
                "RESUME_PARSER_MAX_UPLOAD_BYTES",
                os.getenv("RESUME_PARSER_MAX_UPLOAD_BYTES", str(25 << 20)),
            ),
            multipart_envelope_bytes=_positive_int(
                "RESUME_PARSER_MULTIPART_ENVELOPE_BYTES",
                os.getenv("RESUME_PARSER_MULTIPART_ENVELOPE_BYTES", str(64 << 10)),
            ),
            max_parser_ids=_positive_int(
                "RESUME_PARSER_MAX_PARSER_IDS",
                os.getenv("RESUME_PARSER_MAX_PARSER_IDS", "32"),
            ),
            max_concurrent_parses=_positive_int(
                "RESUME_PARSER_MAX_CONCURRENT_PARSES",
                os.getenv("RESUME_PARSER_MAX_CONCURRENT_PARSES", "8"),
            ),
            parse_timeout_seconds=_positive_float(
                "RESUME_PARSER_PARSE_TIMEOUT_SECONDS",
                os.getenv("RESUME_PARSER_PARSE_TIMEOUT_SECONDS", "30"),
            ),
            extraction_timeout_seconds=_positive_float(
                "RESUME_PARSER_EXTRACTION_TIMEOUT_SECONDS",
                os.getenv("RESUME_PARSER_EXTRACTION_TIMEOUT_SECONDS", "10"),
            ),
            health_timeout_seconds=_positive_float(
                "RESUME_PARSER_HEALTH_TIMEOUT_SECONDS",
                os.getenv("RESUME_PARSER_HEALTH_TIMEOUT_SECONDS", "0.5"),
            ),
            llm_config_path=Path(
                os.getenv("RESUME_PARSER_LLM_CONFIG_PATH", str(_default_llm_config_path()))
            ),
            llm_timeout_seconds=_positive_float(
                "RESUME_PARSER_LLM_TIMEOUT_SECONDS",
                os.getenv("RESUME_PARSER_LLM_TIMEOUT_SECONDS", "20"),
            ),
            allow_plaintext_llm_keys=(
                (os.getenv("RESUME_PARSER_ALLOW_PLAINTEXT_LLM_KEYS") or "").strip().lower()
                in {"1", "true", "yes", "on"}
            ),
            default_phone_region=(
                os.getenv("RESUME_PARSER_DEFAULT_PHONE_REGION")
                or os.getenv("DEFAULT_PHONE_REGION")
                or "US"
            )
            .strip()
            .upper()
            or "US",
        )

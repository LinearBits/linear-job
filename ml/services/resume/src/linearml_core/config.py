"""Env-driven settings shared across the ML hub.

Variables use the ``LINEAR_ML_`` prefix (e.g. ``LINEAR_ML_ARTIFACT_ROOT``); the
database URL additionally accepts the conventional ``DATABASE_URL``. Services
that need richer, nested configuration (e.g. the ERP task backend) layer their
own settings on top of these primitives.
"""

import os
from pathlib import Path

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

_ENVIRONMENT_VARS = (
    "LINEAR_ML_ENVIRONMENT",
    "APP_ENV",
    "GO_ENV",
    "ENVIRONMENT",
    "RAILWAY_ENVIRONMENT_NAME",
    "RAILWAY_ENVIRONMENT",
)


def resolve_environment(extra_vars: tuple[str, ...] = ()) -> str:
    """Resolve the active runtime environment across shared platform variables."""
    for name in (*extra_vars, *_ENVIRONMENT_VARS):
        value = os.environ.get(name, "").strip()
        if value:
            return value
    return "development"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="LINEAR_ML_", env_file=".env", extra="ignore")

    environment: str = Field(default_factory=resolve_environment)
    api_key: str | None = None
    database_url: str | None = Field(
        default=None,
        validation_alias=AliasChoices("LINEAR_ML_DATABASE_URL", "DATABASE_URL"),
    )
    artifact_root: Path = Path("artifacts")
    data_root: Path = Path("data")
    # Loopback by default; override with LINEAR_ML_HOST=0.0.0.0 for containers.
    host: str = "127.0.0.1"
    port: int = 8092


def get_settings() -> Settings:
    return Settings()

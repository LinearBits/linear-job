"""Stable service self-description contracts for the ML hub."""

from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field


class ServiceEndpoint(BaseModel):
    """One public endpoint advertised by a service."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    name: str = Field(min_length=1)
    method: Literal["GET", "POST", "PUT", "PATCH", "DELETE"]
    path: str = Field(min_length=1, pattern=r"^/")


class ServiceManifest(BaseModel):
    """Versioned, deterministic description of an independently deployed service."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["1.0"] = "1.0"
    service: str = Field(min_length=1)
    version: str = Field(min_length=1)
    application: str = Field(min_length=1)
    description: str = Field(min_length=1)
    owner: str = Field(min_length=1)
    capabilities: tuple[str, ...]
    endpoints: tuple[ServiceEndpoint, ...]


def add_manifest_route(app: FastAPI, manifest: ServiceManifest) -> FastAPI:
    """Register the read-only service manifest endpoint."""

    @app.get("/manifest", response_model=ServiceManifest, tags=["meta"])
    def service_manifest() -> ServiceManifest:
        return manifest

    return app

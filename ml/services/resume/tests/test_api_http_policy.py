from __future__ import annotations

from dataclasses import dataclass
from typing import Any, ClassVar

from fastapi.testclient import TestClient

from linearml_resume.api import create_app
from linearml_resume.config import Settings


class _StubParser:
    descriptor: ClassVar[dict[str, Any]] = {
        "id": "rules-v1",
        "name": "Rules",
        "version": "1.0.0",
        "kind": "rules",
        "description": "Test parser",
        "capabilities": ["identity"],
    }

    def parse(self, _: str) -> dict[str, Any]:
        return {"resume": {"name": "Rules"}, "diagnostics": {}}


class _StubParserRegistry:
    def __init__(self) -> None:
        self.parsers = [_StubParser()]

    def descriptors(self) -> list[dict[str, Any]]:
        return [dict(self.parsers[0].descriptor)]

    def resolve(self, _ids: list[str] | None) -> list[_StubParser]:
        return list(self.parsers)

    def close(self) -> None:
        return None


@dataclass(frozen=True)
class _StubFormat:
    id: str = "txt"
    label: str = "Plain text"
    max_bytes: int = 100

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "label": self.label,
            "extensions": [".txt"],
            "mimeTypes": ["text/plain"],
            "maxBytes": self.max_bytes,
            "description": "UTF-8 text",
            "limitations": [],
        }


class _StubExtractorRegistry:
    def descriptors(self) -> tuple[_StubFormat, ...]:
        return (_StubFormat(),)


def test_cors_allowlist_and_preflight() -> None:
    settings = Settings(allowed_origins=("http://localhost:4331",))
    app = create_app(
        parser_registry=_StubParserRegistry(),
        extractor_registry=_StubExtractorRegistry(),
        settings=settings,
    )
    with TestClient(app) as client:
        allowed = client.get(
            "/api/parsers",
            headers={"origin": "http://localhost:4331"},
        )
        preflight = client.options(
            "/api/parse",
            headers={
                "origin": "http://localhost:4331",
                "access-control-request-method": "POST",
            },
        )
        rejected = client.get(
            "/api/parsers",
            headers={"origin": "https://untrusted.example"},
        )
        missing_origin = client.options("/api/parse")

    assert allowed.status_code == 200
    assert allowed.headers["access-control-allow-origin"] == "http://localhost:4331"
    assert preflight.status_code == 204
    assert "POST" in preflight.headers["access-control-allow-methods"]
    assert "Authorization" in preflight.headers["access-control-allow-headers"]
    assert "X-API-Key" in preflight.headers["access-control-allow-headers"]
    assert (rejected.status_code, rejected.json()["error"]["code"]) == (
        403,
        "origin_not_allowed",
    )
    assert "access-control-allow-origin" not in rejected.headers
    assert (missing_origin.status_code, missing_origin.json()["error"]["code"]) == (
        400,
        "missing_origin",
    )


def test_root_path_route_limit_strips_mount_prefix() -> None:
    app = create_app(
        parser_registry=_StubParserRegistry(),
        extractor_registry=_StubExtractorRegistry(),
        settings=Settings(max_body_bytes=64),
    )
    with TestClient(app, root_path="/resume") as client:
        response = client.post(
            "/resume/api/parse",
            json={"text": "x" * 200},
        )
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "body_too_large"

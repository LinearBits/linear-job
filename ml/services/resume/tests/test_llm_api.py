from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any, ClassVar
from urllib.request import Request

import pytest
from fastapi.testclient import TestClient

from linearml_resume.api import create_app
from linearml_resume.config import Settings
from linearml_resume.parsers import ParserRegistry
from linearml_resume.parsers.llm import LLMConfig, LLMResumeParser, validate_config


class RuleParser:
    descriptor: ClassVar[dict[str, Any]] = {
        "id": "rules-v1",
        "name": "Rules",
        "version": "1.0.0",
        "kind": "rules",
        "description": "Rules parser",
        "capabilities": ["identity"],
    }

    def parse(self, _: str) -> dict[str, Any]:
        return {
            "resume": {
                "name": "Rules",
                "headline": "Engineer",
                "email": "jordan@example.com",
                "phone": "",
                "location": "Chicago",
                "links": [],
                "summary": "Builds systems.",
                "skills": ["Python"],
                "experience": [],
                "education": [],
                "projects": [],
                "awards": ["Engineering Excellence Award"],
                "publications": ["Streaming at Scale"],
                "certifications": [],
                "languages": [],
            },
            "diagnostics": {
                "confidence": 0.8,
                "recognizedSections": ["name"],
                "missingFields": [],
                "warnings": [],
                "metrics": {"characters": 10},
            },
        }

    def close(self) -> None:
        return None

    def health(self) -> dict[str, str]:
        return {"status": "ready"}


class EmptyExtractors:
    def descriptors(self) -> list[Any]:
        return []


def _provider_response() -> dict[str, Any]:
    return {
        "choices": [
            {
                "message": {
                    "content": json.dumps(
                        {
                            "name": "Jordan Lee",
                            "headline": "Engineer",
                            "email": "jordan@example.com",
                            "phone": "",
                            "location": "Chicago",
                            "links": [],
                            "summary": "Builds systems.",
                            "skills": ["Python"],
                            "experience": [],
                            "education": [],
                            "projects": [],
                            "awards": ["Engineering Excellence Award"],
                            "publications": ["Streaming at Scale"],
                            "certifications": [],
                            "languages": [],
                        }
                    )
                }
            }
        ]
    }


def _client(tmp_path: Path) -> TestClient:
    app = create_app(
        parser_registry=ParserRegistry([RuleParser()]),
        extractor_registry=EmptyExtractors(),
        settings=Settings(
            llm_config_path=tmp_path / "llm.json",
            allow_plaintext_llm_keys=True,
        ),
    )
    return TestClient(app)


def test_registry_group_refresh_is_atomic_during_reads() -> None:
    registry = ParserRegistry([RuleParser()])
    config = validate_config(
        LLMConfig(
            slug="local",
            name="Openai-Compatible",
            provider="openai-compatible",
            enabled=True,
            base_url="https://1.1.1.1/v1",
            model="resume-model",
            api_key="secret-token",
            options={"temperature": 0.2, "max_tokens": 1200},
        )
    )
    parser = LLMResumeParser(config, 2, lambda _request, _timeout: _provider_response())
    failures: list[Exception] = []

    def reader() -> None:
        try:
            for _ in range(100):
                ids = [item["id"] for item in registry.descriptors()]
                assert "rules-v1" in ids
                registry.resolve()
        except Exception as error:
            failures.append(error)

    thread = threading.Thread(target=reader)
    thread.start()
    for _ in range(50):
        registry.replace_group("llm-", [parser])
        registry.replace_group("llm-", [])
    thread.join()
    assert not failures


def test_config_api_adds_parses_disables_and_removes_dynamic_parser(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "linearml_resume.parsers.llm._default_transport",
        lambda _request, _timeout: _provider_response(),
    )
    with _client(tmp_path) as client:
        assert [item["id"] for item in client.get("/api/parsers").json()["parsers"]] == ["rules-v1"]
        response = client.put(
            "/api/llm-configs/work",
            json={
                "name": "Work LLM",
                "provider": "openai-compatible",
                "enabled": True,
                "baseUrl": "https://1.1.1.1/v1",
                "model": "resume-model",
                "apiKey": "top-secret",
            },
        )
        assert response.status_code == 200
        config = response.json()["config"]
        assert config["parserId"] == "llm-work"
        assert config["hasCredential"] is True
        assert config["ready"] is True
        assert "top-secret" not in response.text
        catalog = client.get("/api/parsers").json()["parsers"]
        assert [item["id"] for item in catalog] == ["llm-work", "rules-v1"]

        parsed = client.post(
            "/api/parse",
            json={"text": "Jordan Lee resume", "parserIds": ["llm-work"]},
        )
        assert parsed.status_code == 200
        assert parsed.json()["results"][0]["resume"]["name"] == "Jordan Lee"
        assert client.post("/api/llm-configs/work/test").json() == {
            "ok": True,
            "message": "Connection succeeded",
        }

        retained = client.put(
            "/api/llm-configs/work",
            json={
                "name": "Work LLM",
                "provider": "openai-compatible",
                "enabled": False,
                "baseUrl": "https://1.1.1.1/v1",
                "model": "resume-model",
            },
        ).json()["config"]
        assert retained["hasCredential"] is True
        assert retained["ready"] is False
        assert [item["id"] for item in client.get("/api/parsers").json()["parsers"]] == ["rules-v1"]
        assert client.delete("/api/llm-configs/work").status_code == 204
        assert client.get("/api/llm-configs").json() == {"configs": []}


def test_api_rejects_invalid_config_and_never_registers_it(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = client.put(
            "/api/llm-configs/bad",
            json={
                "name": "Bad",
                "provider": "openai-compatible",
                "enabled": True,
                "baseUrl": "file:///tmp/provider",
                "model": "model",
                "apiKey": "secret",
            },
        )
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "invalid_llm_config"
        assert [item["id"] for item in client.get("/api/parsers").json()["parsers"]] == ["rules-v1"]


def test_api_returns_typed_llm_parse_and_connection_failures(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "linearml_resume.parsers.llm._default_transport",
        lambda _request, _timeout: {"choices": [{"message": {"content": "not-json"}}]},
    )
    with _client(tmp_path) as client:
        client.put(
            "/api/llm-configs/work",
            json={
                "name": "Work LLM",
                "provider": "openai-compatible",
                "enabled": True,
                "baseUrl": "https://1.1.1.1/v1",
                "model": "resume-model",
                "apiKey": "top-secret",
            },
        )
        parsed = client.post(
            "/api/parse",
            json={"text": "Jordan resume", "parserIds": ["llm-work"]},
        )
        assert parsed.status_code == 200
        assert parsed.json()["results"] == []
        assert parsed.json()["failures"][0]["error"] == {
            "code": "llm_response_invalid",
            "message": "LLM response is not valid JSON",
        }
        tested = client.post("/api/llm-configs/work/test")
        assert tested.status_code == 502
        assert tested.json()["error"] == {
            "code": "llm_response_invalid",
            "message": "LLM response is not valid JSON",
        }
        assert "top-secret" not in parsed.text + tested.text


def test_empty_credential_clears_secret_and_unregisters_parser(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        payload = {
            "name": "Work LLM",
            "provider": "openai-compatible",
            "enabled": True,
            "baseUrl": "https://1.1.1.1/v1",
            "model": "resume-model",
            "apiKey": "top-secret",
        }
        assert client.put("/api/llm-configs/work", json=payload).status_code == 200
        payload["apiKey"] = ""
        config = client.put("/api/llm-configs/work", json=payload).json()["config"]
        assert config["hasCredential"] is False
        assert config["ready"] is False
        assert [item["id"] for item in client.get("/api/parsers").json()["parsers"]] == ["rules-v1"]


def test_destination_change_requires_a_new_credential(tmp_path: Path) -> None:
    path = tmp_path / "llm.json"
    with _client(tmp_path) as client:
        response = client.put(
            "/api/llm-configs/work",
            json={
                "name": "Work LLM",
                "provider": "openai-compatible",
                "enabled": True,
                "baseUrl": "https://1.1.1.1/v1",
                "model": "resume-model",
                "apiKey": "top-secret",
            },
        )
        assert response.status_code == 200

        changed = client.put(
            "/api/llm-configs/work",
            json={
                "name": "Work LLM",
                "provider": "openai-compatible",
                "enabled": True,
                "baseUrl": "https://8.8.8.8/v1",
                "model": "resume-model",
            },
        ).json()["config"]

        assert changed["hasCredential"] is False
        assert changed["ready"] is False
        assert "top-secret" not in path.read_text(encoding="utf-8")


def test_connection_tests_are_single_flight_after_timeout(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    entered = threading.Event()
    release = threading.Event()

    def slow_transport(_request: Request, _timeout: float) -> dict[str, Any]:
        entered.set()
        release.wait(3)
        return _provider_response()

    monkeypatch.setattr(
        "linearml_resume.parsers.llm._default_transport",
        slow_transport,
    )
    app = create_app(
        parser_registry=ParserRegistry([RuleParser()]),
        extractor_registry=EmptyExtractors(),
        settings=Settings(
            llm_config_path=tmp_path / "llm.json",
            llm_timeout_seconds=0.01,
            allow_plaintext_llm_keys=True,
        ),
    )
    with TestClient(app) as client:
        assert (
            client.put(
                "/api/llm-configs/work",
                json={
                    "name": "Work LLM",
                    "provider": "openai-compatible",
                    "enabled": True,
                    "baseUrl": "https://1.1.1.1/v1",
                    "model": "resume-model",
                    "apiKey": "top-secret",
                },
            ).status_code
            == 200
        )
        responses: list[Any] = []
        request_thread = threading.Thread(
            target=lambda: responses.append(client.post("/api/llm-configs/work/test"))
        )
        request_thread.start()
        assert entered.wait(1)
        request_thread.join(2)
        assert responses and responses[0].status_code == 408

        busy = client.post("/api/llm-configs/work/test")
        assert busy.status_code == 409
        assert busy.json()["error"]["code"] == "llm_test_busy"
        release.set()


def test_settings_load_llm_path_and_enforce_timeout(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    path = tmp_path / "configs.json"
    monkeypatch.setenv("RESUME_PARSER_LLM_CONFIG_PATH", str(path))
    monkeypatch.setenv("RESUME_PARSER_LLM_TIMEOUT_SECONDS", "12.5")
    settings = Settings.from_env()
    assert settings.llm_config_path == path
    assert settings.llm_timeout_seconds == 12.5
    with pytest.raises(ValueError, match="60 second"):
        Settings(llm_timeout_seconds=61)


def test_no_configured_llm_keeps_only_rules_parser(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        assert client.get("/api/llm-configs").json() == {"configs": []}
        response = client.post(
            "/api/parse",
            json={"text": "Resume", "parserIds": ["llm-missing"]},
        )
        assert response.status_code == 400
        assert response.json()["error"]["code"] == "invalid_parser_ids"


def test_list_and_test_routes_offload_store_reads_to_worker_thread(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from linearml_resume import api_routes_llm

    offloaded: list[str] = []
    real_to_thread = api_routes_llm.asyncio.to_thread

    async def spy_to_thread(func: Any, *args: Any, **kwargs: Any) -> Any:
        offloaded.append(getattr(func, "__name__", str(func)))
        return await real_to_thread(func, *args, **kwargs)

    monkeypatch.setattr(api_routes_llm.asyncio, "to_thread", spy_to_thread)
    with _client(tmp_path) as client:
        assert client.get("/api/llm-configs").status_code == 200
        assert client.post("/api/llm-configs/missing/test").status_code == 404

    assert "list" in offloaded
    assert "get" in offloaded

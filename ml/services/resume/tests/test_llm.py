from __future__ import annotations

import json
import stat
from pathlib import Path
from typing import Any
from urllib.request import Request

import pytest
from llm_test_helpers import make_config, provider_response

from linearml_resume.parsers import llm as llm_module
from linearml_resume.parsers.llm import (
    LLMConfigStore,
    LLMResponseError,
    LLMResumeParser,
)


@pytest.mark.parametrize(
    ("provider", "path", "credential_header"),
    [
        ("openai-compatible", "/v1/chat/completions", "Authorization"),
        ("anthropic", "/v1/messages", "X-api-key"),
        ("gemini", "/v1beta/models/resume-model:generateContent", "X-goog-api-key"),
    ],
)
def test_provider_wire_contracts(
    provider: str,
    path: str,
    credential_header: str | None,
) -> None:
    captured: list[tuple[Request, float]] = []

    def transport(request: Request, timeout: float) -> dict[str, Any]:
        captured.append((request, timeout))
        return provider_response(provider)

    result = LLMResumeParser(make_config(provider), 7.5, transport).parse("Jordan resume")

    request, timeout = captured[0]
    payload = json.loads(request.data or b"")
    assert request.full_url.endswith(path)
    assert request.method == "POST"
    assert timeout == 7.5
    assert result["resume"]["name"] == "Jordan Lee"
    assert result["resume"]["awards"] == ["Engineering Excellence Award"]
    assert result["resume"]["publications"] == ["Streaming at Scale"]
    assert "Jordan resume" in json.dumps(payload)
    assert "Return JSON only" in json.dumps(payload)
    if credential_header:
        assert request.get_header(credential_header)
    else:
        assert not any("secret-token" in value for value in request.headers.values())
    if provider == "openai-compatible":
        assert payload["response_format"] == {"type": "json_object"}
    elif provider == "anthropic":
        assert request.get_header("Anthropic-version") == "2023-06-01"
    elif provider == "gemini":
        assert payload["generationConfig"]["responseMimeType"] == "application/json"


def test_store_persists_secret_with_restrictive_permissions_and_redacts(tmp_path: Path) -> None:
    path = tmp_path / "runtime" / "llm-configs.json"
    store = LLMConfigStore(path, allow_plaintext_keys=True)
    saved = store.upsert(make_config("openai-compatible", slug="work"))

    assert saved.sanitized()["hasCredential"] is True
    assert "apiKey" not in saved.sanitized()
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert stat.S_IMODE(path.parent.stat().st_mode) == 0o700
    assert "secret-token" in path.read_text(encoding="utf-8")
    reloaded = LLMConfigStore(path, allow_plaintext_keys=True).get("work")
    assert reloaded is not None and reloaded.api_key == "secret-token"
    path.chmod(0o644)
    LLMConfigStore(path, allow_plaintext_keys=True)
    assert stat.S_IMODE(path.stat().st_mode) == 0o600


def test_store_refuses_plaintext_api_key_without_allow_flag(tmp_path: Path) -> None:
    path = tmp_path / "runtime" / "llm-configs.json"
    store = LLMConfigStore(path, allow_plaintext_keys=False)
    with pytest.raises(PermissionError, match="ALLOW_PLAINTEXT_LLM_KEYS"):
        store.upsert(make_config("openai-compatible", slug="work"))


def test_llm_confidence_is_content_weighted() -> None:
    content = json.dumps(
        {
            "name": "Jordan Lee",
            "email": "jordan@example.com",
            "skills": ["Python"],
            "experience": [{"role": "Eng", "company": "Acme"}],
            "education": [],
            "summary": "",
        }
    )
    result = LLMResumeParser(
        make_config("openai-compatible"),
        2,
        lambda _request, _timeout: {"choices": [{"message": {"content": content}}]},
    ).parse("resume")
    # Field-fill ratio would be ~4/13≈0.31; content weights should score higher.
    assert result["diagnostics"]["confidence"] >= 0.45


def test_disabled_or_incomplete_configs_are_not_ready() -> None:
    assert not make_config("openai-compatible", enabled=False).ready
    assert not make_config("openai-compatible", api_key=None).ready
    assert make_config("openai-compatible").ready


def test_invalid_llm_json_is_a_typed_failure() -> None:
    parser = LLMResumeParser(
        make_config("openai-compatible"),
        2,
        lambda _request, _timeout: {"choices": [{"message": {"content": "not-json"}}]},
    )
    with pytest.raises(LLMResponseError) as error:
        parser.parse("resume")
    assert error.value.code == "llm_response_invalid"


def test_response_normalization_safely_ignores_wrong_field_types() -> None:
    content = json.dumps(
        {
            "name": 123,
            "skills": "Python",
            "experience": None,
            "education": {"degree": "BS"},
            "projects": [None, {"name": "Valid", "technologies": ["Python", 2]}],
        }
    )
    parser = LLMResumeParser(
        make_config("openai-compatible"),
        2,
        lambda _request, _timeout: {"choices": [{"message": {"content": content}}]},
    )
    resume = parser.parse("resume")["resume"]
    assert resume["name"] == ""
    assert resume["skills"] == []
    assert resume["experience"] == []
    assert resume["education"] == []
    assert resume["projects"][0]["technologies"] == ["Python"]


def test_response_normalization_preserves_education_location() -> None:
    content = json.dumps(
        {
            "education": [
                {
                    "institution": "University of Chicago",
                    "degree": "M.S.",
                    "field": "Computer Science",
                    "location": "Chicago, IL",
                    "startDate": "2020",
                    "endDate": "2022",
                }
            ]
        }
    )
    parser = LLMResumeParser(
        make_config("openai-compatible"),
        2,
        lambda _request, _timeout: {"choices": [{"message": {"content": content}}]},
    )

    assert parser.parse("resume")["resume"]["education"][0]["location"] == "Chicago, IL"


@pytest.mark.parametrize(
    ("provider", "response"),
    [
        (
            "openai-compatible",
            {"choices": [{"message": {"content": '{"name": "Jo'}, "finish_reason": "length"}]},
        ),
        (
            "anthropic",
            {"content": [{"type": "text", "text": '{"name": "Jo'}], "stop_reason": "max_tokens"},
        ),
        (
            "gemini",
            {
                "candidates": [
                    {"content": {"parts": [{"text": '{"name": "Jo'}]}, "finishReason": "MAX_TOKENS"}
                ]
            },
        ),
    ],
)
def test_truncated_llm_response_names_max_tokens(provider: str, response: dict[str, Any]) -> None:
    parser = LLMResumeParser(make_config(provider), 1, transport=lambda *_: response)
    with pytest.raises(LLMResponseError, match="max_tokens"):
        parser.parse("Jordan Lee")


def test_saved_providers_load_while_dns_is_down_but_new_ones_are_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = tmp_path / "llm.json"
    entry = {
        "slug": "work",
        "name": "Work",
        "provider": "openai-compatible",
        "enabled": True,
        "baseUrl": "https://api.example.com/v1",
        "model": "m",
        "options": {},
    }
    path.write_text(json.dumps([entry]), encoding="utf-8")

    def no_dns(*_args: Any, **_kwargs: Any) -> list[Any]:
        raise ValueError("baseUrl hostname could not be resolved")

    monkeypatch.setattr(llm_module, "_resolve_host_ips", no_dns)
    store = LLMConfigStore(path)
    saved = store.get("work")
    assert saved is not None
    with pytest.raises(ValueError, match="could not be resolved"):
        store.upsert(saved)

    entry["baseUrl"] = "https://169.254.169.254/latest"
    path.write_text(json.dumps([entry]), encoding="utf-8")
    monkeypatch.undo()
    with pytest.raises(ValueError, match="private, link-local"):
        LLMConfigStore(path)

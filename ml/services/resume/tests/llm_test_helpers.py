from __future__ import annotations

import json
from typing import Any

from linearml_resume.parsers.llm import LLMConfig, validate_config


def resume_payload(name: str = "Jordan Lee") -> dict[str, Any]:
    return {
        "name": name,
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


def make_config(provider: str, **changes: Any) -> LLMConfig:
    values: dict[str, Any] = {
        "slug": provider.replace("-compatible", ""),
        "name": provider.title(),
        "provider": provider,
        "enabled": True,
        "base_url": {
            # Public IP literals avoid DNS flakiness while still exercising SSRF IP checks.
            "openai-compatible": "https://1.1.1.1/v1",
            "anthropic": "https://1.1.1.1",
            "gemini": "https://1.1.1.1/v1beta",
        }[provider],
        "model": "resume-model",
        "api_key": "secret-token",
        "options": {"temperature": 0.2, "max_tokens": 1200},
    }
    values.update(changes)
    return validate_config(LLMConfig(**values))


def provider_response(provider: str) -> dict[str, Any]:
    content = json.dumps(resume_payload())
    if provider == "openai-compatible":
        return {"choices": [{"message": {"content": content}}]}
    if provider == "anthropic":
        return {"content": [{"type": "text", "text": content}]}
    if provider == "gemini":
        return {"candidates": [{"content": {"parts": [{"text": content}]}}]}
    raise ValueError(f"unsupported provider: {provider}")

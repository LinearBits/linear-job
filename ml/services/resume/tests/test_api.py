from __future__ import annotations

import io
from dataclasses import dataclass
from typing import Any

import pytest
from docx import Document
from fastapi.testclient import TestClient

from linearml_resume.api import create_app
from linearml_resume.config import Settings
from linearml_resume.extractors.office import DOCX_MEDIA_TYPE


def test_model_settings_cannot_change_deterministic_discovery(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "model.joblib").write_bytes(b"legacy artifact")
    monkeypatch.setenv("RESUME_PARSER_ARTIFACT_ROOT", str(tmp_path))
    monkeypatch.setenv("RESUME_PARSER_ENABLE_SPARK_NLP", "true")
    app = create_app(settings=Settings.from_env())

    with TestClient(app) as client:
        catalog = client.get("/api/parsers").json()["parsers"]
        health = client.get("/healthz").json()

    assert [entry["id"] for entry in catalog] == ["layout-v1", "unified-v1"]
    assert health["status"] == "ok"
    assert health["engines"]["unified-v1"]["status"] == "ready"


def test_parse_without_ids_runs_only_the_unified_parser() -> None:
    app = create_app(settings=Settings())

    with TestClient(app) as client:
        response = client.post(
            "/api/parse",
            json={"text": "Jordan Lee\nPlatform Engineer\njordan@example.com\n\nSKILLS\nPython"},
        )

    assert response.status_code == 200, response.text
    body = response.json()
    assert [result["parser"]["id"] for result in body["results"]] == ["unified-v1"]
    assert "failures" not in body


def test_parse_api_preserves_education_location() -> None:
    app = create_app(settings=Settings())

    with TestClient(app) as client:
        response = client.post(
            "/api/parse",
            json={
                "text": (
                    "Jordan Lee\n\nEDUCATION\n"
                    "M.S., Computer Science — University of Chicago, Chicago, IL (2022)"
                )
            },
        )

    assert response.status_code == 200
    education = response.json()["results"][0]["resume"]["education"]
    assert education[0]["location"] == "Chicago, IL"


def test_unified_api_splits_experience_header_before_separate_location() -> None:
    app = create_app(settings=Settings())

    with TestClient(app) as client:
        response = client.post(
            "/api/parse",
            json={
                "text": (
                    "Jordan Lee\nPlatform Engineer\njordan@example.com\n\n"
                    "EXPERIENCE\nPrincipal Engineer | Acme Systems\nRemote\n"
                    "2021 - Present\n- Built reliable systems."
                )
            },
        )

    assert response.status_code == 200
    experience = response.json()["results"][0]["resume"]["experience"][0]
    assert experience["role"] == "Principal Engineer"
    assert experience["company"] == "Acme Systems"
    assert experience["location"] == "Remote"


@pytest.mark.parametrize("tenure", ["2020-03-15 \u2013 2024-06-30", "03/15/2020 to 06/30/2024"])
def test_unified_api_preserves_employment_using_full_calendar_dates(tenure: str) -> None:
    with TestClient(create_app(settings=Settings())) as client:
        response = client.post(
            "/api/parse",
            json={
                "text": (
                    f"Jordan Lee\n\nEXPERIENCE\nEngineer | Bridge Systems\n{tenure}\n"
                    "- Built bridges."
                )
            },
        )
    assert response.status_code == 200
    job = response.json()["results"][0]["resume"]["experience"][0]
    assert (job["startDate"], job["endDate"]) == ("2020-03", "2024-06")
    assert job["company"] == "Bridge Systems"


@pytest.mark.parametrize("tenure", ["2015 - Present", ""])
def test_project_dates_in_achievements_do_not_create_another_employer(tenure: str) -> None:
    text = "Jordan Lee\n\nEXPERIENCE\nStaff Engineer | Bridge Systems\n"
    if tenure:
        text += tenure + "\n"
    text += "- Led the 2020 - 2022 modernization program.\n- Improved availability."
    with TestClient(create_app(settings=Settings())) as client:
        response = client.post("/api/parse", json={"text": text})
    assert response.status_code == 200
    jobs = response.json()["results"][0]["resume"]["experience"]
    assert len(jobs) == 1
    assert (jobs[0]["startDate"], jobs[0]["endDate"]) == (
        ("2015", "Present") if tenure else ("", "")
    )
    assert "Led the 2020 - 2022 modernization program." in jobs[0]["highlights"]


def test_unified_api_keeps_adjacent_dated_jobs_without_bullets_or_blank_lines() -> None:
    app = create_app(settings=Settings())
    with TestClient(app) as client:
        response = client.post(
            "/api/parse",
            json={
                "text": (
                    "Jordan Lee\nPlatform Engineer\njordan@example.com\n\nEXPERIENCE\n"
                    "Platform Engineer | Prairie Systems\n2018 - 2021\n"
                    "Staff Software Engineer\nBlue Lake Systems\n2021 - Present"
                ),
            },
        )
    assert response.status_code == 200, response.text
    experience = response.json()["results"][0]["resume"]["experience"]
    assert [(job["role"], job["company"], job["startDate"]) for job in experience] == [
        ("Platform Engineer", "Prairie Systems", "2018"),
        ("Staff Software Engineer", "Blue Lake Systems", "2021"),
    ]


def test_extract_to_parse_keeps_word_job_fields_in_their_original_paragraph_group() -> None:
    document = Document()
    section = document.sections[0]
    section.different_first_page_header_footer = True
    section.first_page_header.paragraphs[0].text = "Jordan Lee | jordan@example.com"
    document.add_heading("EXPERIENCE")
    document.add_paragraph("Principal Engineer")
    document.add_paragraph("Prairie Systems")
    document.add_paragraph("2021 - Present")
    document.add_paragraph("Led the database migration.", style="List Bullet")
    upload = io.BytesIO()
    document.save(upload)

    app = create_app(settings=Settings())
    with TestClient(app) as client:
        extracted = client.post(
            "/api/extract", files={"file": ("sample.docx", upload.getvalue(), DOCX_MEDIA_TYPE)}
        )
        assert extracted.status_code == 200, extracted.text
        parsed = client.post("/api/parse", json={"text": extracted.json()["text"]})
        assert parsed.status_code == 200, parsed.text

    resume = parsed.json()["results"][0]["resume"]
    assert resume["name"] == "Jordan Lee"
    assert resume["email"] == "jordan@example.com"
    assert resume["experience"] == [
        {
            "role": "Principal Engineer",
            "company": "Prairie Systems",
            "location": "",
            "startDate": "2021",
            "endDate": "Present",
            "current": True,
            "highlights": ["Led the database migration."],
        }
    ]


def test_unified_api_preserves_stacked_education_and_line_metadata_records() -> None:
    app = create_app(settings=Settings())

    with TestClient(app) as client:
        response = client.post(
            "/api/parse",
            json={
                "text": (
                    "Jordan Lee\nPlatform Engineer\njordan@example.com\n\n"
                    "EDUCATION\nUniversity of Illinois Urbana-Champaign\n"
                    "B.S. Computer Science | May 2017\nChampaign, IL\n\n"
                    "AWARDS\nEngineering Excellence Award | 2023\n\n"
                    "PUBLICATIONS\n"
                    "Practical Resume Parsing | Journal of Applied ML | 2022"
                )
            },
        )

    assert response.status_code == 200
    resume = response.json()["results"][0]["resume"]
    assert resume["education"][0]["institution"] == "University of Illinois Urbana-Champaign"
    assert resume["education"][0]["location"] == "Champaign, IL"
    assert resume["education"][0]["endDate"] == "2017-05"
    assert resume["awards"] == ["Engineering Excellence Award | 2023"]
    assert resume["publications"] == ["Practical Resume Parsing | Journal of Applied ML | 2022"]


class FakeParser:
    def __init__(self, parser_id: str) -> None:
        self.descriptor = {
            "id": parser_id,
            "name": parser_id.title(),
            "version": "1.0.0",
            "kind": "rules",
            "description": "Test parser",
            "capabilities": ["identity"],
        }

    def parse(self, _: str) -> dict[str, Any]:
        return {
            "resume": {
                "name": self.descriptor["name"],
                "headline": "Platform Engineer",
                "email": "jane@example.com",
                "phone": "312-555-0198",
                "location": "Chicago, IL",
                "links": ["https://example.com"],
                "summary": "Builds reliable platforms.",
                "skills": ["Python"],
                "experience": [],
                "education": [],
                "projects": [],
                "certifications": [],
                "languages": [],
            },
            "diagnostics": {
                "confidence": 0.8,
                "recognizedSections": ["skills"],
                "missingFields": [],
                "warnings": [],
                "metrics": {"characters": 20},
            },
        }


class FakeParserRegistry:
    def __init__(self, parsers: list[FakeParser]) -> None:
        self.parsers = parsers
        self.closed = 0

    def descriptors(self) -> list[dict[str, Any]]:
        return [dict(parser.descriptor) for parser in self.parsers]

    def resolve(self, ids: list[str] | None) -> list[FakeParser]:
        if not ids:
            return list(self.parsers)
        by_id = {parser.descriptor["id"]: parser for parser in self.parsers}
        return [by_id[parser_id] for parser_id in ids]

    def close(self) -> None:
        self.closed += 1


@dataclass(frozen=True)
class FakeFormat:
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


class FakeExtractorRegistry:
    def __init__(self) -> None:
        self.format = FakeFormat()

    def descriptors(self) -> tuple[FakeFormat, ...]:
        return (self.format,)


def app_for(
    parsers: list[FakeParser] | None = None,
    *,
    settings: Settings | None = None,
) -> tuple[Any, FakeParserRegistry, FakeExtractorRegistry]:
    parser_registry = FakeParserRegistry(parsers or [FakeParser("rules-v1")])
    extractor_registry = FakeExtractorRegistry()
    app = create_app(
        parser_registry=parser_registry,
        extractor_registry=extractor_registry,
        settings=settings or Settings(),
    )
    return app, parser_registry, extractor_registry


def test_defaults_health_discovery_and_graceful_shutdown() -> None:
    settings = Settings()
    assert settings.max_body_bytes == 2 << 20
    assert settings.max_text_characters == 400_000
    assert settings.max_upload_bytes == 25 << 20
    assert settings.parse_timeout_seconds == 30
    assert settings.health_timeout_seconds == 0.5
    with pytest.raises(ValueError, match="120 second"):
        Settings(parse_timeout_seconds=121)
    with pytest.raises(ValueError, match="5 second"):
        Settings(health_timeout_seconds=6)

    app, parser_registry, _ = app_for([FakeParser("rules-v1"), FakeParser("spacy-v1")])
    parser_registry.engines = {"spacy-v1": {"status": "ready", "loaded": True}}
    with TestClient(app) as client:
        health = client.get("/healthz")
        assert health.status_code == 200
        assert health.json() == {
            "status": "ok",
            "parsers": 2,
            "extractors": 1,
            "engines": {"spacy-v1": {"status": "ready", "loaded": True}},
        }

        response = client.get("/api/parsers")
        assert response.status_code == 200
        assert [value["id"] for value in response.json()["parsers"]] == [
            "rules-v1",
            "spacy-v1",
        ]
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["referrer-policy"] == "no-referrer"
    assert parser_registry.closed == 1


def test_manifest_describes_resume_service_and_is_read_only() -> None:
    app, _, _ = app_for()
    with TestClient(app) as client:
        first = client.get("/manifest")
        second = client.get("/manifest")

        assert first.status_code == 200
        assert first.json() == second.json()
        assert first.json()["schema_version"] == "1.0"
        assert first.json()["service"] == "linearml-resume"
        assert first.json()["application"] == "resume"
        assert first.json()["capabilities"] == [
            "resume.extract",
            "resume.parse",
            "resume.parser-catalog",
            "resume.llm-config-management",
        ]
        assert {
            "name": "extract",
            "method": "POST",
            "path": "/api/extract",
        } in first.json()["endpoints"]
        assert client.post("/manifest").status_code == 405
        assert client.get("/api/parsers").status_code == 200


def test_settings_uses_resume_parser_allowed_origins(monkeypatch: Any) -> None:
    monkeypatch.setenv(
        "RESUME_PARSER_ALLOWED_ORIGINS",
        "http://localhost:4331, https://preview.example/",
    )
    # Pad/shared CORS lists must not replace the resume canvas allowlist.
    monkeypatch.setenv("ALLOWED_ORIGINS", "http://localhost:4321")
    monkeypatch.setenv("RESUME_PARSER_ENVIRONMENT", "production")
    monkeypatch.setenv("RESUME_PARSER_ADMIN_API_KEY", "resume-secret")
    settings = Settings.from_env()
    assert settings.allowed_origins == (
        "http://localhost:4331",
        "https://preview.example",
    )
    assert settings.environment == "production"
    assert settings.admin_api_key == "resume-secret"


def test_settings_ignores_shared_allowed_origins_fallback(monkeypatch: Any) -> None:
    monkeypatch.delenv("RESUME_PARSER_ALLOWED_ORIGINS", raising=False)
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://other.example")
    settings = Settings.from_env()
    assert settings.allowed_origins == (
        "http://localhost:4321",
        "http://127.0.0.1:4321",
    )


def test_production_requires_admin_api_key() -> None:
    with pytest.raises(RuntimeError, match="RESUME_PARSER_ADMIN_API_KEY"):
        app_for(settings=Settings(environment="production"))


def test_non_development_requires_api_keys() -> None:
    with pytest.raises(RuntimeError, match="RESUME_PARSER_ADMIN_API_KEY"):
        app_for(settings=Settings(environment="staging"))
    with pytest.raises(RuntimeError, match="RESUME_PARSER_API_KEY"):
        app_for(settings=Settings(environment="staging", admin_api_key="admin-secret"))


def test_llm_config_admin_endpoints_require_configured_key(tmp_path: Any) -> None:
    app, _, _ = app_for(
        settings=Settings(
            admin_api_key="resume-secret",
            llm_config_path=tmp_path / "llm-configs.json",
        )
    )
    with TestClient(app) as client:
        unauthorized = (
            client.get("/api/llm-configs"),
            client.put(
                "/api/llm-configs/local",
                json={"name": "Local", "provider": "openai-compatible"},
            ),
            client.delete("/api/llm-configs/local"),
            client.post("/api/llm-configs/local/test"),
        )
        assert [response.status_code for response in unauthorized] == [401, 401, 401, 401]
        assert all(response.json()["error"]["code"] == "unauthorized" for response in unauthorized)

        bearer = client.get(
            "/api/llm-configs",
            headers={"Authorization": "Bearer resume-secret"},
        )
        api_key_header = client.get(
            "/api/llm-configs",
            headers={"X-API-Key": "resume-secret"},
        )
        assert bearer.status_code == 200
        assert api_key_header.status_code == 200

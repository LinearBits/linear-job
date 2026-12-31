from __future__ import annotations

import asyncio
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from tempfile import SpooledTemporaryFile
from typing import Any

import pytest
from fastapi import Request
from fastapi.testclient import TestClient

from linearml_resume.api import create_app
from linearml_resume.config import Settings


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


class CodedError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class FakeExtractorRegistry:
    def __init__(self) -> None:
        self.format = FakeFormat()
        self.failure: Exception | None = None
        self.result: dict[str, Any] = {
            "text": "Zoë Rivera\nPython engineer",
            "warnings": [],
            "metrics": {"characters": 26, "words": 4},
        }
        self.last_input: tuple[str, str, bytes, float | None] | None = None

    def descriptors(self) -> tuple[FakeFormat, ...]:
        return (self.format,)

    def extract(
        self,
        name: str,
        media_type: str,
        data: bytes,
        *,
        timeout_seconds: float | None = 10,
    ) -> tuple[FakeFormat, dict[str, Any]]:
        self.last_input = (name, media_type, data, timeout_seconds)
        if self.failure is not None:
            raise self.failure
        return self.format, dict(self.result)


class BlockingExtractorRegistry(FakeExtractorRegistry):
    def __init__(self) -> None:
        super().__init__()
        self.started = threading.Event()
        self.release = threading.Event()
        self.calls = 0
        self.guard = threading.Lock()

    def extract(
        self,
        name: str,
        media_type: str,
        data: bytes,
        *,
        timeout_seconds: float | None = 10,
    ) -> tuple[FakeFormat, dict[str, Any]]:
        with self.guard:
            self.calls += 1
        self.started.set()
        if not self.release.wait(timeout=2):
            raise RuntimeError("test extractor release timed out")
        return super().extract(
            name,
            media_type,
            data,
            timeout_seconds=timeout_seconds,
        )


class BlockingHealthRegistry(FakeParserRegistry):
    def __init__(self, parsers: list[FakeParser]) -> None:
        super().__init__(parsers)
        self.started = threading.Event()
        self.release = threading.Event()
        self.calls = 0

    def health(self) -> dict[str, dict[str, str]]:
        self.calls += 1
        self.started.set()
        if not self.release.wait(timeout=2):
            raise RuntimeError("test health release timed out")
        return {
            "spark-nlp-v1": {
                "status": "ready",
                "ivyCache": "/private/runtime/ivy",
            }
        }


class BlockingDescriptorParserRegistry(FakeParserRegistry):
    def __init__(self, parsers: list[FakeParser]) -> None:
        super().__init__(parsers)
        self.started = threading.Event()
        self.release = threading.Event()
        self.calls = 0

    def descriptors(self) -> list[dict[str, Any]]:
        self.calls += 1
        self.started.set()
        if not self.release.wait(timeout=2):
            raise RuntimeError("test parser descriptor release timed out")
        return super().descriptors()


class BlockingDescriptorExtractorRegistry(FakeExtractorRegistry):
    def __init__(self) -> None:
        super().__init__()
        self.started = threading.Event()
        self.release = threading.Event()
        self.calls = 0

    def descriptors(self) -> tuple[FakeFormat, ...]:
        self.calls += 1
        self.started.set()
        if not self.release.wait(timeout=2):
            raise RuntimeError("test extractor descriptor release timed out")
        return super().descriptors()


def app_for(
    *,
    extractors: FakeExtractorRegistry | None = None,
    settings: Settings | None = None,
) -> tuple[Any, FakeParserRegistry, FakeExtractorRegistry]:
    parser_registry = FakeParserRegistry([FakeParser("rules-v1")])
    extractor_registry = extractors or FakeExtractorRegistry()
    app = create_app(
        parser_registry=parser_registry,
        extractor_registry=extractor_registry,
        settings=settings or Settings(),
    )
    return app, parser_registry, extractor_registry


def test_extraction_timeout_keeps_admission_until_workers_finish() -> None:
    extractors = BlockingExtractorRegistry()
    app, _, _ = app_for(
        extractors=extractors,
        settings=Settings(extraction_timeout_seconds=0.05),
    )
    with TestClient(app) as client:
        timed_out = [
            client.post(
                "/api/extract",
                files={"file": (f"resume-{index}.txt", b"Jane Doe", "text/plain")},
            )
            for index in range(2)
        ]
        assert extractors.started.wait(timeout=1)
        assert all(
            (response.status_code, response.json()["error"]["code"]) == (408, "extraction_timeout")
            for response in timed_out
        )
        busy = client.post(
            "/api/extract",
            files={"file": ("busy.txt", b"Jane Doe", "text/plain")},
        )
        assert (busy.status_code, busy.json()["error"]["code"]) == (503, "extraction_busy")
        assert extractors.calls == 2

        extractors.release.set()
        retry = None
        for _ in range(100):
            candidate = client.post(
                "/api/extract",
                files={"file": ("recovered.txt", b"Jane Doe", "text/plain")},
            )
            if candidate.status_code == 200:
                retry = candidate
                break
            assert candidate.json()["error"]["code"] == "extraction_busy"
            time.sleep(0.002)

        assert retry is not None
        assert retry.json()["file"]["formatId"] == "txt"
        assert extractors.calls == 3


def test_extraction_admission_rejects_when_concurrency_slots_full() -> None:
    extractors = BlockingExtractorRegistry()
    app, _, _ = app_for(extractors=extractors)
    with TestClient(app) as client, ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(
            client.post,
            "/api/extract",
            files={"file": ("first.txt", b"First resume", "text/plain")},
        )
        second = pool.submit(
            client.post,
            "/api/extract",
            files={"file": ("second.txt", b"Second resume", "text/plain")},
        )
        deadline = time.perf_counter() + 2
        while extractors.calls < 2 and time.perf_counter() < deadline:
            time.sleep(0.005)
        assert extractors.calls == 2
        started = time.perf_counter()
        rejected = client.post(
            "/api/extract",
            files={"file": ("third.txt", b"Third resume", "text/plain")},
        )
        assert time.perf_counter() - started < 0.2
        assert (rejected.status_code, rejected.json()["error"]) == (
            503,
            {"code": "extraction_busy", "message": "document extractor is busy"},
        )
        extractors.release.set()
        assert first.result(timeout=1).status_code == 200
        assert second.result(timeout=1).status_code == 200


def test_slow_multipart_is_bounded_and_does_not_starve_extraction_admission(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    original_form = Request.form
    both_started = threading.Event()
    calls = 0
    calls_lock = threading.Lock()

    async def delayed_form(request: Request, *args: Any, **kwargs: Any) -> Any:
        nonlocal calls
        with calls_lock:
            calls += 1
            current = calls
            if current >= 2:
                both_started.set()
        if current <= 2:
            await asyncio.sleep(1)
        return await original_form(request, *args, **kwargs)

    monkeypatch.setattr(Request, "form", delayed_form)
    app, _, _ = app_for(settings=Settings(extraction_timeout_seconds=0.05))
    with TestClient(app) as client, ThreadPoolExecutor(max_workers=2) as pool:
        pending_a = pool.submit(
            client.post,
            "/api/extract",
            files={"file": ("slow-a.txt", b"Slow resume A", "text/plain")},
        )
        pending_b = pool.submit(
            client.post,
            "/api/extract",
            files={"file": ("slow-b.txt", b"Slow resume B", "text/plain")},
        )
        assert both_started.wait(timeout=1)
        # Slow uploads must not hold extraction permits, so a fast request still succeeds.
        fast = client.post(
            "/api/extract",
            files={"file": ("third.txt", b"Third resume", "text/plain")},
        )
        assert fast.status_code == 200, fast.text
        for pending in (pending_a, pending_b):
            timed_out = pending.result(timeout=2)
            assert (timed_out.status_code, timed_out.json()["error"]) == (
                408,
                {"code": "upload_timeout", "message": "resume upload timed out"},
            )
        recovered = client.post(
            "/api/extract",
            files={"file": ("recovered.txt", b"Recovered resume", "text/plain")},
        )
        assert recovered.status_code == 200


def test_extract_shares_overall_deadline_across_upload_and_extraction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    original_form = Request.form

    async def slow_form(request: Request, *args: Any, **kwargs: Any) -> Any:
        await asyncio.sleep(0.06)
        return await original_form(request, *args, **kwargs)

    monkeypatch.setattr(Request, "form", slow_form)
    extractors = FakeExtractorRegistry()
    app, _, _ = app_for(
        extractors=extractors,
        settings=Settings(extraction_timeout_seconds=0.2),
    )
    with TestClient(app) as client:
        response = client.post(
            "/api/extract",
            files={"file": ("resume.txt", b"Jane Doe", "text/plain")},
        )
    assert response.status_code == 200, response.text
    assert extractors.last_input is not None
    passed_timeout = extractors.last_input[3]
    assert passed_timeout is not None
    assert 0 < passed_timeout < 0.16


def test_health_timeout_is_bounded_non_accumulating_and_sanitizes_paths() -> None:
    parsers = BlockingHealthRegistry([FakeParser("spark-nlp-v1")])
    extractors = FakeExtractorRegistry()
    app = create_app(
        parser_registry=parsers,
        extractor_registry=extractors,
        settings=Settings(health_timeout_seconds=0.01),
    )
    with TestClient(app) as client:
        started = time.perf_counter()
        first = client.get("/healthz")
        first_duration = time.perf_counter() - started
        assert parsers.started.wait(timeout=1)
        assert first.status_code == 200
        assert first_duration < 0.2
        assert first.json()["status"] == "degraded"
        assert first.json()["engines"] == {
            "status": "unavailable",
            "reason": "health snapshot timed out",
        }

        second = client.get("/healthz")
        assert second.status_code == 200
        assert parsers.calls == 1

        parsers.release.set()
        sanitized = None
        for _ in range(100):
            candidate = client.get("/healthz")
            engines = candidate.json()["engines"]
            if "spark-nlp-v1" in engines:
                sanitized = candidate
                break
            time.sleep(0.002)

    assert sanitized is not None
    body = sanitized.json()
    assert body["engines"] == {"spark-nlp-v1": {"status": "ready"}}
    assert "/private/runtime/ivy" not in sanitized.text


@pytest.mark.parametrize("blocked_component", ["parsers", "extractors"])
def test_health_snapshot_bounds_blocking_descriptor_catalogs(blocked_component: str) -> None:
    parsers: FakeParserRegistry = FakeParserRegistry([FakeParser("rules-v1")])
    extractors: FakeExtractorRegistry = FakeExtractorRegistry()
    blocker: Any
    if blocked_component == "parsers":
        parsers = BlockingDescriptorParserRegistry([FakeParser("rules-v1")])
        blocker = parsers
    else:
        extractors = BlockingDescriptorExtractorRegistry()
        blocker = extractors
    app = create_app(
        parser_registry=parsers,
        extractor_registry=extractors,
        settings=Settings(health_timeout_seconds=0.01),
    )
    with TestClient(app) as client:
        first = client.get("/healthz")
        assert blocker.started.wait(timeout=1)
        assert first.json() == {
            "status": "degraded",
            "parsers": 0,
            "extractors": 0,
            "engines": {
                "status": "unavailable",
                "reason": "health snapshot timed out",
            },
        }
        second = client.get("/healthz")
        assert second.json() == first.json()
        assert blocker.calls == 1
        blocker.release.set()
        completed = None
        for _ in range(100):
            candidate = client.get("/healthz")
            if candidate.json()["parsers"] == 1 and candidate.json()["extractors"] == 1:
                completed = candidate
                break
            time.sleep(0.002)
    assert completed is not None


def test_format_catalog_and_extraction_contract() -> None:
    settings = Settings(max_upload_bytes=32)
    app, _, extractors = app_for(settings=settings)
    with TestClient(app) as client:
        catalog = client.get("/api/formats")
        assert catalog.status_code == 200
        assert catalog.json()["maxUploadBytes"] == 32
        assert catalog.json()["formats"][0]["maxBytes"] == 32

        response = client.post(
            "/api/extract",
            files={
                "file": (
                    "../../Zoë Resume.TXT",
                    "Zoë Rivera".encode(),
                    "text/plain",
                )
            },
        )

    assert response.status_code == 200, response.text
    assert response.json() == {
        "file": {
            "name": "Zoë Resume.TXT",
            "formatId": "txt",
            "mediaType": "text/plain",
            "sizeBytes": 11,
        },
        "text": "Zoë Rivera\nPython engineer",
        "warnings": [],
        "metrics": {"characters": 26.0, "words": 4.0},
    }
    assert extractors.last_input is not None
    assert extractors.last_input[:3] == (
        "Zoë Resume.TXT",
        "text/plain",
        "Zoë Rivera".encode(),
    )
    assert extractors.last_input[3] is not None
    assert 0 < extractors.last_input[3] <= 10.0


def test_extraction_validation_limits_and_typed_errors() -> None:
    settings = Settings(max_upload_bytes=8, max_text_characters=12)
    extractors = FakeExtractorRegistry()
    app, _, _ = app_for(extractors=extractors, settings=settings)
    with TestClient(app) as client:
        wrong_type = client.post(
            "/api/extract",
            content=b"resume",
            headers={"content-type": "text/plain"},
        )
        missing = client.post("/api/extract", files={"note": (None, "resume")})
        multiple = client.post(
            "/api/extract",
            files=[
                ("file", ("one.txt", b"one", "text/plain")),
                ("file", ("two.txt", b"two", "text/plain")),
            ],
        )
        oversized = client.post(
            "/api/extract",
            files={"file": ("resume.txt", b"123456789", "text/plain")},
        )

        extractors.failure = CodedError("spoofed_format", "file signature does not match")
        spoofed = client.post(
            "/api/extract",
            files={"file": ("resume.pdf", b"not pdf", "application/pdf")},
        )

        extractors.failure = None
        extractors.result["text"] = "x" * 13
        extracted_too_large = client.post(
            "/api/extract",
            files={"file": ("resume.txt", b"resume", "text/plain")},
        )

    assert (wrong_type.status_code, wrong_type.json()["error"]["code"]) == (
        415,
        "content_type",
    )
    assert (missing.status_code, missing.json()["error"]["code"]) == (400, "missing_file")
    assert (multiple.status_code, multiple.json()["error"]["code"]) == (
        400,
        "multiple_files",
    )
    assert (oversized.status_code, oversized.json()["error"]["code"]) == (
        413,
        "file_too_large",
    )
    assert (spoofed.status_code, spoofed.json()["error"]["code"]) == (
        415,
        "spoofed_format",
    )
    assert (extracted_too_large.status_code, extracted_too_large.json()["error"]["code"]) == (
        413,
        "text_too_large",
    )


def test_upload_larger_than_one_mib_stays_in_memory(monkeypatch: Any) -> None:
    created_files: list[Any] = []

    class TrackingSpooledFile(SpooledTemporaryFile):
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            super().__init__(*args, **kwargs)
            created_files.append(self)

    monkeypatch.setattr("starlette.formparsers.SpooledTemporaryFile", TrackingSpooledFile)
    app, _, _ = app_for(settings=Settings(max_upload_bytes=3 << 20))
    upload = b"x" * ((2 << 20) + 1)
    with TestClient(app) as client:
        response = client.post(
            "/api/extract",
            files={"file": ("resume.txt", upload, "text/plain")},
        )

    assert response.status_code == 200, response.text
    assert created_files
    assert all(not value._rolled for value in created_files)

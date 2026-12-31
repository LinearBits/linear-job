from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any

from fastapi.testclient import TestClient

from linearml_resume.api import create_app
from linearml_resume.config import Settings


def resume_payload(name: str) -> dict[str, Any]:
    return {
        "resume": {
            "name": name,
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


class FakeParser:
    def __init__(self, parser_id: str, *, failure: Exception | None = None) -> None:
        self.descriptor = {
            "id": parser_id,
            "name": parser_id.title(),
            "version": "1.0.0",
            "kind": "rules",
            "description": "Test parser",
            "capabilities": ["identity"],
        }
        self.failure = failure

    def parse(self, _: str) -> dict[str, Any]:
        if self.failure is not None:
            raise self.failure
        return resume_payload(self.descriptor["name"])


class ContextAwareParser(FakeParser):
    def __init__(
        self,
        parser_id: str,
        counter: list[int],
        counter_lock: threading.Lock,
    ) -> None:
        super().__init__(parser_id)
        self.counter = counter
        self.counter_lock = counter_lock

    def parse_with_context(self, text: str, context: Any) -> dict[str, Any]:
        def shared_analysis() -> str:
            with self.counter_lock:
                self.counter[0] += 1
            time.sleep(0.02)
            return text.casefold()

        context.get_or_compute(("base-spacy", text), shared_analysis)
        return super().parse(text)


class GateParser(FakeParser):
    def __init__(self, parser_id: str, barrier: threading.Barrier) -> None:
        super().__init__(parser_id)
        self.barrier = barrier

    def parse(self, text: str) -> dict[str, Any]:
        self.barrier.wait(timeout=1)
        return super().parse(text)


class SerialParser(FakeParser):
    def __init__(self, parser_id: str) -> None:
        super().__init__(parser_id)
        self.guard = threading.Lock()
        self.active = 0
        self.max_active = 0

    def parse(self, text: str) -> dict[str, Any]:
        with self.guard:
            self.active += 1
            self.max_active = max(self.max_active, self.active)
        time.sleep(0.03)
        try:
            return super().parse(text)
        finally:
            with self.guard:
                self.active -= 1


class SlowParser(FakeParser):
    def __init__(self, parser_id: str, delay_seconds: float) -> None:
        super().__init__(parser_id)
        self.delay_seconds = delay_seconds

    def parse(self, text: str) -> dict[str, Any]:
        time.sleep(self.delay_seconds)
        return super().parse(text)


class BlockingParser(FakeParser):
    def __init__(self, parser_id: str) -> None:
        super().__init__(parser_id)
        self.started = threading.Event()
        self.release = threading.Event()
        self.calls = 0
        self.guard = threading.Lock()

    def parse(self, text: str) -> dict[str, Any]:
        with self.guard:
            self.calls += 1
        self.started.set()
        if not self.release.wait(timeout=2):
            raise RuntimeError("test parser release timed out")
        return super().parse(text)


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
        try:
            return [by_id[parser_id] for parser_id in ids]
        except KeyError as error:
            raise ValueError("unknown parser") from error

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


def test_parse_runs_parsers_concurrently_and_preserves_requested_order() -> None:
    barrier = threading.Barrier(2)
    parsers = [GateParser("alpha-v1", barrier), GateParser("beta-v1", barrier)]
    app, _, _ = app_for(parsers)
    with TestClient(app) as client:
        response = client.post(
            "/api/parse",
            json={
                "text": "Jane Doe\nPlatform Engineer",
                "parserIds": ["beta-v1", "alpha-v1", "beta-v1"],
            },
        )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["requestId"].startswith("rp_")
    assert response.headers["x-request-id"] == body["requestId"]
    assert [value["parser"]["id"] for value in body["results"]] == [
        "beta-v1",
        "alpha-v1",
    ]
    assert "failures" not in body
    assert set(body["results"][0]["resume"]) == {
        "name",
        "headline",
        "email",
        "phone",
        "location",
        "links",
        "summary",
        "skills",
        "experience",
        "education",
        "projects",
        "awards",
        "publications",
        "certifications",
        "languages",
    }
    assert set(body["results"][0]["diagnostics"]) == {
        "confidence",
        "recognizedSections",
        "missingFields",
        "warnings",
        "metrics",
    }
    assert all(value["durationMs"] >= 0 for value in body["results"])


def test_same_parser_is_serialized_across_concurrent_requests() -> None:
    parser = SerialParser("spacy-v1")
    app, _, _ = app_for([parser])
    with TestClient(app) as client, ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(
            pool.map(
                lambda _: client.post("/api/parse", json={"text": "Jane Doe"}),
                range(4),
            )
        )

    assert all(response.status_code == 200 for response in responses)
    assert parser.max_active == 1
    assert len({response.json()["requestId"] for response in responses}) == 4


def test_parsers_share_one_request_scoped_base_analysis() -> None:
    counter = [0]
    counter_lock = threading.Lock()
    parsers = [
        ContextAwareParser("spacy-v1", counter, counter_lock),
        ContextAwareParser("education-ner-v1", counter, counter_lock),
    ]
    app, _, _ = app_for(parsers)

    with TestClient(app) as client:
        response = client.post(
            "/api/parse",
            json={"text": "Jane Doe", "parserIds": ["spacy-v1", "education-ner-v1"]},
        )

    assert response.status_code == 200
    assert len(response.json()["results"]) == 2
    assert counter == [1]


def test_parse_validation_and_body_limits_use_error_envelope() -> None:
    settings = Settings(max_body_bytes=128, max_text_characters=10, max_parser_ids=2)
    app, _, _ = app_for(settings=settings)
    with TestClient(app) as client:
        cases = [
            (
                client.post("/api/parse", content=b"{}", headers={"content-type": "text/plain"}),
                415,
                "content_type",
            ),
            (
                client.post(
                    "/api/parse",
                    content=b"{",
                    headers={"content-type": "application/json"},
                ),
                400,
                "invalid_json",
            ),
            (
                client.post(
                    "/api/parse",
                    content=b"null",
                    headers={"content-type": "application/json"},
                ),
                400,
                "invalid_json",
            ),
            (client.post("/api/parse", json={"text": "  "}), 422, "empty_text"),
            (
                client.post("/api/parse", json={"text": "12345678901"}),
                413,
                "text_too_large",
            ),
            (
                client.post(
                    "/api/parse",
                    json={"text": "resume", "parserIds": ["a", "b", "c"]},
                ),
                400,
                "invalid_parser_ids",
            ),
            (
                client.post(
                    "/api/parse",
                    json={"text": "resume", "parserIds": ["missing"]},
                ),
                400,
                "invalid_parser_ids",
            ),
            (
                client.post(
                    "/api/parse",
                    content=b'{"text":"' + (b"x" * 200) + b'"}',
                    headers={"content-type": "application/json"},
                ),
                413,
                "body_too_large",
            ),
        ]

    for response, status, code in cases:
        assert response.status_code == status
        assert response.json()["error"]["code"] == code
        assert set(response.json()) == {"error"}


def test_typed_parser_error_is_safe_and_available() -> None:
    unavailable = CodedError("engine_unavailable", "Spark NLP is not available")
    app, _, _ = app_for([FakeParser("spark-nlp-v1", failure=unavailable)])
    with TestClient(app) as client:
        response = client.post("/api/parse", json={"text": "Jane Doe"})
    assert response.status_code == 200
    assert response.json()["results"] == []
    assert response.json()["failures"][0]["error"] == {
        "code": "engine_unavailable",
        "message": "Spark NLP is not available",
    }

    app, _, _ = app_for([FakeParser("broken-v1", failure=RuntimeError("resume secret"))])
    with TestClient(app) as client:
        response = client.post("/api/parse", json={"text": "Jane Doe"})
    assert response.status_code == 200
    assert response.json()["results"] == []
    assert response.json()["failures"][0]["error"] == {
        "code": "parse_failed",
        "message": "resume parsing failed",
    }
    assert "secret" not in response.text


def test_partial_parser_failures_keep_successful_results_in_order() -> None:
    unavailable = CodedError("engine_unavailable", "Spark NLP is not available")
    parsers = [
        FakeParser("spark-nlp-v1", failure=unavailable),
        FakeParser("spacy-v1"),
        FakeParser("broken-v1", failure=RuntimeError("private resume text")),
    ]
    app, _, _ = app_for(parsers)
    with TestClient(app) as client:
        response = client.post(
            "/api/parse",
            json={
                "text": "Jane Doe",
                "parserIds": ["broken-v1", "spacy-v1", "spark-nlp-v1"],
            },
        )

    assert response.status_code == 200, response.text
    body = response.json()
    assert [value["parser"]["id"] for value in body["results"]] == ["spacy-v1"]
    assert [value["parser"]["id"] for value in body["failures"]] == [
        "broken-v1",
        "spark-nlp-v1",
    ]
    assert [value["error"]["code"] for value in body["failures"]] == [
        "parse_failed",
        "engine_unavailable",
    ]
    assert "private resume text" not in response.text


def test_all_selected_parser_failures_return_ordered_comparison_response() -> None:
    parsers = [
        FakeParser(
            "spark-nlp-v1",
            failure=CodedError("engine_unavailable", "Spark NLP is not available"),
        ),
        FakeParser("broken-v1", failure=RuntimeError("private resume text")),
    ]
    app, _, _ = app_for(parsers)
    with TestClient(app) as client:
        response = client.post(
            "/api/parse",
            json={
                "text": "Jane Doe",
                "parserIds": ["spark-nlp-v1", "broken-v1"],
            },
        )

    assert response.status_code == 200
    assert response.json()["results"] == []
    assert [failure["parser"]["id"] for failure in response.json()["failures"]] == [
        "spark-nlp-v1",
        "broken-v1",
    ]
    assert [failure["error"]["code"] for failure in response.json()["failures"]] == [
        "engine_unavailable",
        "parse_failed",
    ]
    assert "private resume text" not in response.text


def test_parser_timeout_isolated_as_ordered_failure() -> None:
    slow = BlockingParser("slow-v1")
    app, _, _ = app_for(
        [slow, FakeParser("fast-v1")],
        settings=Settings(parse_timeout_seconds=0.5),
    )
    with TestClient(app) as client:
        try:
            response = client.post(
                "/api/parse",
                json={"text": "Jane Doe", "parserIds": ["slow-v1", "fast-v1"]},
            )
        finally:
            slow.release.set()

    assert response.status_code == 200, response.text
    body = response.json()
    assert [value["parser"]["id"] for value in body["results"]] == ["fast-v1"]
    assert len(body["failures"]) == 1
    assert body["failures"][0]["parser"]["id"] == "slow-v1"
    assert body["failures"][0]["error"] == {
        "code": "parse_timeout",
        "message": "parser exceeded its execution time limit",
    }
    assert body["failures"][0]["durationMs"] >= 1


def test_timed_out_parser_retry_is_busy_until_worker_finishes() -> None:
    parser = BlockingParser("blocking-v1")
    app, _, _ = app_for(
        [parser],
        settings=Settings(parse_timeout_seconds=0.01),
    )
    with TestClient(app) as client:
        first = client.post("/api/parse", json={"text": "Jane Doe"})
        assert parser.started.wait(timeout=1)
        assert first.status_code == 200
        assert first.json()["results"] == []
        assert first.json()["failures"][0]["error"]["code"] == "parse_timeout"

        retry_while_running = client.post("/api/parse", json={"text": "Jane Doe"})
        assert retry_while_running.status_code == 200
        assert retry_while_running.json()["results"] == []
        assert retry_while_running.json()["failures"][0]["error"] == {
            "code": "parser_busy",
            "message": "parser is still finishing a previous timed-out request",
        }
        assert parser.calls == 1

        parser.release.set()
        completed_retry = None
        for _ in range(100):
            candidate = client.post("/api/parse", json={"text": "Jane Doe"})
            if candidate.json()["results"]:
                completed_retry = candidate
                break
            assert candidate.json()["failures"][0]["error"]["code"] == "parser_busy"
            time.sleep(0.002)

    assert completed_retry is not None
    assert completed_retry.status_code == 200
    assert completed_retry.json()["results"][0]["parser"]["id"] == "blocking-v1"
    assert "failures" not in completed_retry.json()
    assert parser.calls == 2


def test_timed_out_parse_workers_hold_admission_until_their_threads_finish() -> None:
    blocked = [BlockingParser("alpha-v1"), BlockingParser("beta-v1")]
    spare = FakeParser("gamma-v1")
    app, _, _ = app_for(
        [*blocked, spare],
        settings=Settings(parse_timeout_seconds=0.01, max_concurrent_parses=2),
    )
    with TestClient(app) as client:
        for parser in blocked:
            timed_out = client.post(
                "/api/parse",
                json={"text": "Jane Doe", "parserIds": [parser.descriptor["id"]]},
            )
            assert timed_out.json()["failures"][0]["error"]["code"] == "parse_timeout"
            assert parser.started.wait(timeout=1)

        # Both worker threads are still burning CPU, so the cap must shed the
        # next parse instead of oversubscribing the shared thread pool.
        started = time.perf_counter()
        shed = client.post("/api/parse", json={"text": "Jane Doe", "parserIds": ["gamma-v1"]})
        assert time.perf_counter() - started < 0.2
        assert shed.status_code == 200
        assert shed.json()["results"] == []
        assert shed.json()["failures"][0]["error"] == {
            "code": "parse_busy",
            "message": "parse capacity is exhausted; retry shortly",
        }

        for parser in blocked:
            parser.release.set()
        recovered = None
        for _ in range(200):
            candidate = client.post(
                "/api/parse",
                json={"text": "Jane Doe", "parserIds": ["gamma-v1"]},
            )
            if candidate.json()["results"]:
                recovered = candidate
                break
            assert candidate.json()["failures"][0]["error"]["code"] in {
                "parse_busy",
                "parse_timeout",
            }
            time.sleep(0.005)

    assert recovered is not None
    assert recovered.json()["results"][0]["parser"]["id"] == "gamma-v1"


def test_parse_admission_is_released_when_a_parser_raises() -> None:
    parsers = [
        FakeParser("broken-v1", failure=RuntimeError("private resume text")),
        FakeParser("healthy-v1"),
    ]
    app, _, _ = app_for(parsers, settings=Settings(max_concurrent_parses=1))
    with TestClient(app) as client:
        for _ in range(3):
            failed = client.post(
                "/api/parse",
                json={"text": "Jane Doe", "parserIds": ["broken-v1"]},
            )
            assert failed.json()["failures"][0]["error"]["code"] == "parse_failed"
        healthy = client.post("/api/parse", json={"text": "Jane Doe", "parserIds": ["healthy-v1"]})

    assert healthy.json()["results"][0]["parser"]["id"] == "healthy-v1"

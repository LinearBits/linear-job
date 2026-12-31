from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Callable, Hashable, Mapping
from threading import Event, Lock
from typing import Any, TypedDict, TypeVar, cast

T = TypeVar("T")


class ParseRequestContext:
    """Thread-safe, request-scoped cache for shared parser work."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._values: dict[Hashable, object] = {}
        self._errors: dict[Hashable, BaseException] = {}
        self._pending: dict[Hashable, Event] = {}

    def get_or_compute(self, key: Hashable, factory: Callable[[], T]) -> T:
        with self._lock:
            if key in self._values:
                return cast(T, self._values[key])
            if key in self._errors:
                raise self._errors[key]
            ready = self._pending.get(key)
            owner = ready is None
            if ready is None:
                ready = Event()
                self._pending[key] = ready

        if not owner:
            ready.wait()
            with self._lock:
                if key in self._errors:
                    raise self._errors[key]
                return cast(T, self._values[key])

        try:
            value = factory()
        except BaseException as error:
            with self._lock:
                self._errors[key] = error
                self._pending.pop(key).set()
            raise
        with self._lock:
            self._values[key] = value
            self._pending.pop(key).set()
        return value


class ParserDescriptor(TypedDict):
    id: str
    name: str
    version: str
    kind: str
    description: str
    capabilities: list[str]


class ResumeExperience(TypedDict):
    company: str
    role: str
    location: str
    startDate: str
    endDate: str
    current: bool
    highlights: list[str]


class ResumeEducation(TypedDict):
    institution: str
    degree: str
    field: str
    location: str
    startDate: str
    endDate: str


class ResumeProject(TypedDict):
    name: str
    description: str
    technologies: list[str]
    link: str


class ResumeData(TypedDict):
    name: str
    headline: str
    email: str
    phone: str
    location: str
    links: list[str]
    summary: str
    skills: list[str]
    experience: list[ResumeExperience]
    education: list[ResumeEducation]
    projects: list[ResumeProject]
    awards: list[str]
    publications: list[str]
    certifications: list[str]
    languages: list[str]


class ParseDiagnostics(TypedDict):
    confidence: float
    recognizedSections: list[str]
    missingFields: list[str]
    warnings: list[str]
    metrics: dict[str, float]


class ParserResult(TypedDict):
    resume: ResumeData
    diagnostics: ParseDiagnostics


class ParserError(RuntimeError):
    code = "parser_error"

    def __init__(self, message: str, *, parser_id: str = "") -> None:
        super().__init__(message)
        self.message = message
        self.parser_id = parser_id

    def to_dict(self) -> dict[str, str]:
        return {
            "code": self.code,
            "message": str(self),
            "parserId": self.parser_id,
        }


class EmptyResumeError(ParserError):
    code = "invalid_input"


class InvalidParserError(ParserError):
    code = "invalid_parser"


class DuplicateParserError(ParserError):
    code = "duplicate_parser"


class UnknownParserError(ParserError):
    code = "unknown_parser"


class RetiredParserError(UnknownParserError):
    pass


class EngineUnavailableError(ParserError):
    code = "engine_unavailable"

    def __init__(
        self,
        engine_id: str,
        message: str,
        *,
        cause: BaseException | None = None,
    ) -> None:
        super().__init__(message, parser_id=engine_id)
        self.engine_id = engine_id
        self.__cause__ = cause

    def to_dict(self) -> dict[str, str]:
        result = super().to_dict()
        result["engineId"] = self.engine_id
        return result


class ResumeParser(ABC):
    @property
    @abstractmethod
    def descriptor(self) -> ParserDescriptor:
        raise NotImplementedError

    @abstractmethod
    def parse(self, text: str) -> ParserResult:
        raise NotImplementedError

    def close(self) -> None:
        return None

    def health(self) -> dict[str, str | bool]:
        return {"status": "ready"}


def descriptor_copy(descriptor: Mapping[str, Any]) -> ParserDescriptor:
    return {
        "id": str(descriptor["id"]),
        "name": str(descriptor["name"]),
        "version": str(descriptor["version"]),
        "kind": str(descriptor["kind"]),
        "description": str(descriptor["description"]),
        "capabilities": [str(value) for value in descriptor["capabilities"]],
    }

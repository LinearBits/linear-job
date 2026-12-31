from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Final, Protocol

MAX_UPLOAD_BYTES: Final = 25 * 1024 * 1024
MAX_EXTRACTED_CHARACTERS: Final = 400_000
DEFAULT_EXTRACTION_TIMEOUT_SECONDS: Final = 10.0

UNSUPPORTED_FORMAT: Final = "unsupported_format"
SPOOFED_FORMAT: Final = "spoofed_format"
CORRUPT_FILE: Final = "corrupt_file"
ENCRYPTED_FILE: Final = "encrypted_file"
NO_TEXT: Final = "no_text"
FILE_TOO_LARGE: Final = "file_too_large"
EXTRACTED_TEXT_TOO_LARGE: Final = "extracted_text_too_large"
INVALID_ENCODING: Final = "invalid_encoding"
EXTRACTION_TIMEOUT: Final = "extraction_timeout"


class ExtractionError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True, slots=True)
class FormatDescriptor:
    id: str
    label: str
    extensions: tuple[str, ...]
    mime_types: tuple[str, ...]
    max_bytes: int = MAX_UPLOAD_BYTES
    description: str = ""
    limitations: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "label": self.label,
            "extensions": list(self.extensions),
            "mimeTypes": list(self.mime_types),
            "maxBytes": self.max_bytes,
            "description": self.description,
            "limitations": list(self.limitations),
        }


@dataclass(frozen=True, slots=True)
class ExtractInput:
    name: str
    media_type: str
    data: bytes


@dataclass(slots=True)
class ExtractResult:
    text: str
    warnings: list[str] = field(default_factory=list)
    metrics: dict[str, int] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "text": self.text,
            "warnings": list(self.warnings),
            "metrics": dict(self.metrics),
        }


class ExtractionContextProtocol(Protocol):
    def check(self) -> None: ...


class Extractor(Protocol):
    descriptor: FormatDescriptor

    def validate(self, source: ExtractInput, context: ExtractionContextProtocol) -> None: ...

    def extract(
        self, source: ExtractInput, context: ExtractionContextProtocol
    ) -> ExtractResult: ...

from __future__ import annotations

import re
import time
from collections.abc import Iterable
from dataclasses import dataclass

from .types import (
    EXTRACTED_TEXT_TOO_LARGE,
    EXTRACTION_TIMEOUT,
    INVALID_ENCODING,
    MAX_EXTRACTED_CHARACTERS,
    NO_TEXT,
    SPOOFED_FORMAT,
    ExtractionError,
    ExtractResult,
)

_HTML_SIGNATURE = re.compile(
    rb"^\s*(?:\xef\xbb\xbf)?\s*(?:<!doctype\s+html\b|<\s*(?:html|head|body|title|h[1-6]|p|div|section|article|ul|ol|li|table)\b)",
    re.IGNORECASE,
)
_RTF_SIGNATURE = re.compile(rb"^\s*\{\\rtf(?:1)?\b", re.IGNORECASE)
_ALLOWED_TEXT_CONTROLS = frozenset((9, 10, 12, 13))


@dataclass(slots=True)
class ExtractionContext:
    deadline: float | None

    @classmethod
    def from_timeout(cls, timeout_seconds: float | None) -> ExtractionContext:
        if timeout_seconds is None:
            return cls(None)
        return cls(time.monotonic() + max(0.0, timeout_seconds))

    def check(self) -> None:
        if self.deadline is not None and time.monotonic() >= self.deadline:
            raise ExtractionError(EXTRACTION_TIMEOUT, "document extraction timed out")


def detect_signature(data: bytes) -> str | None:
    if data.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        return "compound"
    if data.lstrip().startswith(b"%PDF-"):
        return "pdf"
    if data.startswith((b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")):
        return "zip"
    if _RTF_SIGNATURE.match(data[:256]):
        return "rtf"
    if _HTML_SIGNATURE.match(data[:4096]):
        return "html"
    return None


def reject_foreign_signature(data: bytes, expected: str | tuple[str, ...] | None) -> None:
    found = detect_signature(data)
    expected_values = (expected,) if isinstance(expected, str) else expected
    if found is not None and (expected_values is None or found not in expected_values):
        raise ExtractionError(
            SPOOFED_FORMAT,
            f"file content is {found} data and does not match the selected format",
        )


def decode_utf8(data: bytes, *, allowed_signatures: tuple[str, ...] = ()) -> str:
    reject_foreign_signature(data, allowed_signatures)
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ExtractionError(INVALID_ENCODING, "text files must use UTF-8 encoding") from exc
    controls = sum(
        1
        for character in text
        if ord(character) < 32 and ord(character) not in _ALLOWED_TEXT_CONTROLS
    )
    if "\x00" in text or (text and controls / len(text) > 0.01):
        raise ExtractionError(SPOOFED_FORMAT, "file contains binary data instead of readable text")
    return text


def normalize_text(value: str) -> str:
    value = value.replace("\r\n", "\n").replace("\r", "\n").replace("\u00a0", " ")
    lines: list[str] = []
    blank = False
    for raw_line in value.split("\n"):
        line = raw_line.strip(" \t")
        if line:
            lines.append(line)
            blank = False
        elif lines and not blank:
            lines.append("")
            blank = True
    while lines and not lines[-1]:
        lines.pop()
    return "\n".join(lines)


def unique_warnings(values: Iterable[str]) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for value in values:
        warning = value.strip()
        if warning and warning not in seen:
            seen.add(warning)
            result.append(warning)
    return result


def finalize_result(
    text: str,
    *,
    warnings: Iterable[str] = (),
    metrics: dict[str, int] | None = None,
) -> ExtractResult:
    normalized = normalize_text(text)
    characters = len(normalized)
    if characters > MAX_EXTRACTED_CHARACTERS:
        raise ExtractionError(
            EXTRACTED_TEXT_TOO_LARGE,
            f"extracted text exceeds {MAX_EXTRACTED_CHARACTERS} characters",
        )
    if not normalized.strip():
        raise ExtractionError(NO_TEXT, "no readable text was found in the document")
    result_metrics = dict(metrics or {})
    result_metrics["characters"] = characters
    result_metrics["words"] = len(re.findall(r"\S+", normalized, flags=re.UNICODE))
    result_warnings = list(warnings)
    if characters < 80:
        result_warnings.append(
            "Very little text was extracted; verify the result against the source document."
        )
    return ExtractResult(normalized, unique_warnings(result_warnings), result_metrics)


def append_bounded(parts: list[str], value: str, character_count: int) -> int:
    character_count += len(value)
    if character_count > MAX_EXTRACTED_CHARACTERS:
        raise ExtractionError(
            EXTRACTED_TEXT_TOO_LARGE,
            f"extracted text exceeds {MAX_EXTRACTED_CHARACTERS} characters",
        )
    parts.append(value)
    return character_count

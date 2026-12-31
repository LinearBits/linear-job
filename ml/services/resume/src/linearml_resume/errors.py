from __future__ import annotations

from dataclasses import dataclass


@dataclass(slots=True)
class ServiceError(Exception):
    code: str
    message: str
    status_code: int

    def __str__(self) -> str:
        return self.message


class RequestLimitExceeded(ServiceError):
    pass


EXTRACTION_STATUS_BY_CODE: dict[str, int] = {
    "file_too_large": 413,
    "text_too_large": 413,
    "extracted_text_too_large": 413,
    "unsupported_format": 415,
    "spoofed_format": 415,
    "corrupt_file": 422,
    "encrypted_file": 422,
    "no_text": 422,
    "invalid_encoding": 422,
    "extraction_timeout": 408,
    "extraction_busy": 503,
    "timeout": 408,
}

PARSER_STATUS_BY_CODE: dict[str, int] = {
    "engine_unavailable": 503,
    "model_unavailable": 503,
    "parser_busy": 503,
    "parse_timeout": 408,
    "invalid_input": 422,
    "llm_provider_error": 502,
    "llm_response_invalid": 502,
}


def extraction_service_error(error: Exception) -> ServiceError:
    code = _error_code(error)
    if code in EXTRACTION_STATUS_BY_CODE:
        return ServiceError(
            code,
            _error_message(error, "document extraction failed"),
            EXTRACTION_STATUS_BY_CODE[code],
        )
    return ServiceError("extraction_failed", "document extraction failed", 500)


def parser_service_error(error: Exception) -> ServiceError:
    code = _error_code(error)
    if code in PARSER_STATUS_BY_CODE:
        return ServiceError(
            code,
            _error_message(error, "resume parser is unavailable"),
            PARSER_STATUS_BY_CODE[code],
        )
    return ServiceError("parse_failed", "resume parsing failed", 500)


def _error_code(error: Exception) -> str:
    value = getattr(error, "code", "")
    return value.strip().lower() if isinstance(value, str) else ""


def _error_message(error: Exception, fallback: str) -> str:
    value = getattr(error, "message", "")
    if isinstance(value, str) and value.strip():
        return value.strip()
    return fallback

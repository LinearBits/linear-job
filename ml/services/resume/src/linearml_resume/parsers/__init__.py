from __future__ import annotations

from .base import (
    DuplicateParserError,
    EmptyResumeError,
    EngineUnavailableError,
    InvalidParserError,
    ParseDiagnostics,
    ParserDescriptor,
    ParseRequestContext,
    ParserError,
    ParserResult,
    ResumeData,
    ResumeParser,
    UnknownParserError,
)
from .layout_parser import LayoutResumeParser
from .llm import (
    LLM_PROVIDERS,
    LLMConfig,
    LLMConfigStore,
    LLMProviderError,
    LLMResponseError,
    LLMResumeParser,
)
from .registry import ParserRegistry
from .unified_parser import UnifiedResumeParser


def default_parsers(*, default_phone_region: str = "US") -> ParserRegistry:
    return ParserRegistry(
        [
            UnifiedResumeParser(default_phone_region=default_phone_region),
            LayoutResumeParser(default_phone_region=default_phone_region),
        ]
    )


__all__ = [
    "LLM_PROVIDERS",
    "DuplicateParserError",
    "EmptyResumeError",
    "EngineUnavailableError",
    "InvalidParserError",
    "LLMConfig",
    "LLMConfigStore",
    "LLMProviderError",
    "LLMResponseError",
    "LLMResumeParser",
    "LayoutResumeParser",
    "ParseDiagnostics",
    "ParseRequestContext",
    "ParserDescriptor",
    "ParserError",
    "ParserRegistry",
    "ParserResult",
    "ResumeData",
    "ResumeParser",
    "UnifiedResumeParser",
    "UnknownParserError",
    "default_parsers",
]

from __future__ import annotations

import re
from typing import ClassVar

from linearml_core.resume_text import reflow_layout

from .base import ParserDescriptor, ParseRequestContext, ParserResult, ResumeParser
from .common import Entity, NLPAnnotations, understand_resume
from .education_gazetteer import scan_education_entities

_SENTENCE_BOUNDARY = re.compile(r"(?<=[.!?])\s+|\n+")


class UnifiedResumeParser(ResumeParser):
    _descriptor: ClassVar[ParserDescriptor] = {
        "id": "unified-v1",
        "name": "Unified Resume Parser",
        "version": "1.1.0",
        "kind": "nlp",
        "description": (
            "Deterministic resume extraction using reading-order repair, "
            "section headings, education vocabulary, and normalization rules."
        ),
        "capabilities": [
            "reading-order-repair",
            "contact-normalization",
            "date-normalization",
            "education-gazetteer",
            "fuzzy-headings",
            "deterministic",
        ],
    }
    _use_education_gazetteer = True

    def __init__(self, *, default_phone_region: str = "US") -> None:
        self._default_phone_region = default_phone_region

    @property
    def descriptor(self) -> ParserDescriptor:
        return self._descriptor

    def parse(self, text: str) -> ParserResult:
        return self._parse_prepared(reflow_layout(text))

    def parse_with_context(self, text: str, context: ParseRequestContext) -> ParserResult:
        prepared = context.get_or_compute((reflow_layout, text), lambda: reflow_layout(text))
        return self._parse_prepared(prepared)

    def _parse_prepared(self, text: str) -> ParserResult:
        entities: tuple[Entity, ...] = ()
        if self._use_education_gazetteer:
            entities = tuple(Entity(value, label) for value, label in scan_education_entities(text))
        annotations = NLPAnnotations(
            engine_id=self.descriptor["id"],
            tokens=tuple(text.split()),
            sentences=tuple(part for part in _SENTENCE_BOUNDARY.split(text) if part),
            entities=entities,
            metrics={"layoutReflowApplied": 1.0},
        )
        return understand_resume(
            text,
            annotations,
            default_phone_region=self._default_phone_region,
        )

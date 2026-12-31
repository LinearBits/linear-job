from __future__ import annotations

from typing import ClassVar

from linearml_core.resume_text import reflow_layout

from .base import ParserDescriptor
from .unified_parser import UnifiedResumeParser

__all__ = ["LayoutResumeParser", "reflow_layout"]


class LayoutResumeParser(UnifiedResumeParser):
    _descriptor: ClassVar[ParserDescriptor] = {
        "id": "layout-v1",
        "name": "Layout-Aware Resume Parser",
        "version": "1.1.0",
        "kind": "nlp",
        "description": (
            "Repairs reading order by joining hyphenated words and wrapped lines, "
            "then extracts fields with section and normalization rules."
        ),
        "capabilities": [
            "reading-order-repair",
            "dehyphenation",
            "continuation-folding",
            "deterministic",
        ],
    }
    _use_education_gazetteer = False

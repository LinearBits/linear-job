"""Curated education vocabulary for deterministic resume extraction."""

from __future__ import annotations

import re
from bisect import bisect_left

DEGREE_PHRASES: tuple[str, ...] = (
    "Associate of Arts",
    "Associate of Science",
    "Associate",
    "Bachelor of Science",
    "Bachelor of Arts",
    "Bachelor of Engineering",
    "Bachelor of Technology",
    "Bachelor of Business Administration",
    "Bachelor of Laws",
    "Bachelor",
    "Master of Science",
    "Master of Arts",
    "Master of Engineering",
    "Master of Business Administration",
    "Master of Laws",
    "Master",
    "Doctor of Philosophy",
    "Doctorate",
    "B.S.",
    "B.A.",
    "B.Sc.",
    "B.Sc",
    "BSc",
    "B.Eng.",
    "B.Tech.",
    "B.B.A.",
    "BBA",
    "M.S.",
    "M.A.",
    "M.Sc.",
    "M.Sc",
    "MSc",
    "M.Eng.",
    "M.B.A.",
    "MBA",
    "Ph.D.",
    "PhD",
    "LL.B.",
    "LL.M.",
    "Higher Diploma",
    "Postgraduate Diploma",
    "Diploma",
    "Nanodegree",
)

FIELD_PHRASES: tuple[str, ...] = (
    "Computer Science",
    "Computer Engineering",
    "Software Engineering",
    "Information Technology",
    "Information Systems",
    "Data Science",
    "Electrical Engineering",
    "Mechanical Engineering",
    "Civil Engineering",
    "Telecommunications",
    "Telecom Applications Development",
    "Business Administration",
    "Mathematics",
    "Statistics",
    "Physics",
    "Economics",
    "Finance",
    "Accounting",
    "Marketing",
    "Management",
)

INSTITUTION_KEYWORDS: tuple[str, ...] = (
    "university",
    "college",
    "institute",
    "academy",
    "school",
    "conservatory",
    "polytechnic",
)


def _phrase_patterns(phrases: tuple[str, ...]) -> tuple[re.Pattern[str], ...]:
    return tuple(
        re.compile(rf"(?i)(?<![\w.]){re.escape(phrase)}(?![\w])")
        for phrase in sorted(phrases, key=len, reverse=True)
    )


_INSTITUTION_KEYWORD_GROUP = "|".join(INSTITUTION_KEYWORDS)
_GAZETTEER_PATTERNS: tuple[tuple[str, tuple[re.Pattern[str], ...]], ...] = (
    ("DEGREE", _phrase_patterns(DEGREE_PHRASES)),
    (
        "INSTITUTION",
        (
            re.compile(
                rf"(?i)\b(?:[A-Z][\w&.'-]+[ \t]+){{0,4}}(?:{_INSTITUTION_KEYWORD_GROUP})\b"
                rf"(?:[ \t]+(?:of|for)[ \t]+(?:[A-Z][\w&.'-]+[ \t]*){{1,4}})?"
            ),
        ),
    ),
    ("FIELD", _phrase_patterns(FIELD_PHRASES)),
)


def scan_education_entities(text: str) -> list[tuple[str, str]]:
    """Find disjoint degree, field, and institution spans using the curated vocabulary."""
    taken: list[tuple[int, int]] = []
    found: list[tuple[int, int, str, str]] = []

    def _claim(start: int, end: int) -> bool:
        index = bisect_left(taken, (start, end))
        if index > 0 and taken[index - 1][1] > start:
            return False
        if index < len(taken) and taken[index][0] < end:
            return False
        taken.insert(index, (start, end))
        return True

    for label, patterns in _GAZETTEER_PATTERNS:
        for pattern in patterns:
            for match in pattern.finditer(text):
                value = match.group(0).rstrip()
                end = match.start() + len(value)
                if _claim(match.start(), end):
                    found.append((match.start(), end, value, label))

    found.sort(key=lambda item: item[0])
    return [(value, label) for _, _, value, label in found]

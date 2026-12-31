from __future__ import annotations

from .base import ResumeEducation
from .patterns import (
    _DATE_VALUE_FULL_RE,
    _DEGREE,
    _DEGREE_FIELD_SPLIT_RE,
    _EDUCATION_DATE_PREFIX_RE,
    _GRADE_CUE_RE,
    _INSTITUTION,
    _LOCATION,
    _SEPARATOR,
    _TRAILING_YEAR,
    _YEAR_ONLY,
    NLPAnnotations,
    _clean_line,
    _dates_and_residual,
    _is_bullet,
    _normalize_date,
    _unique,
)

MAX_EDUCATION_BLOCKS = 200


def _parse_education(
    lines: list[str], annotations: NLPAnnotations | None = None
) -> tuple[list[ResumeEducation], list[str]]:
    entities = annotations.entities if annotations else ()
    degree_entities = _unique([entity.text for entity in entities if entity.label == "DEGREE"])
    field_entities = _unique([entity.text for entity in entities if entity.label == "FIELD"])
    institution_entities = _unique(
        [entity.text for entity in entities if entity.label in {"INSTITUTION", "ORG"}]
    )
    location_entities = _unique(
        [entity.text for entity in entities if entity.label in {"GPE", "LOC"}]
    )

    entries: list[ResumeEducation] = []
    for block in _education_blocks(lines)[:MAX_EDUCATION_BLOCKS]:
        start_date, end_date, _, without_dates = _dates_and_residual(block)
        values = [_clean_line(line) for line in without_dates if _clean_line(line)]
        if not values:
            continue
        if not end_date:
            end_date = _block_year(block)

        block_text = "\n".join(values)
        degree_line = next((value for value in values if _DEGREE.search(value)), "")
        degree = field = institution = location = ""
        if degree_line:
            left, right = _split_on_separator(degree_line)
            split_degree, split_field = _split_degree_field(left)
            degree = _best_degree_entity(degree_entities, degree_line, left) or split_degree
            field = (
                _best_field_entity(field_entities, degree_line, left, split_field) or split_field
            )
            if right:
                graduation_date = _education_date(right)
                if graduation_date:
                    if not end_date or len(graduation_date) > len(end_date):
                        end_date = graduation_date
                else:
                    institution = _institution_from_right(right)
        if not institution:
            institution = _first_contained(institution_entities, block_text)
        if not institution:
            institution = next(
                (value for value in values if _INSTITUTION.search(value) and value != degree_line),
                "",
            )
        if not institution:
            institution = next(
                (
                    candidate
                    for value in values
                    if (candidate := _education_institution_candidate(value, degree_line))
                ),
                "",
            )
        if institution:
            location = _education_location(values, institution)
        if not location:
            location = next(
                (value for value in values if value != institution and _LOCATION.fullmatch(value)),
                "",
            )
        if not location:
            location = ", ".join(_unique_contained(location_entities, block_text))
        entry: ResumeEducation = {
            "institution": institution,
            "degree": degree,
            "field": field,
            "location": location,
            "startDate": start_date,
            "endDate": end_date,
        }
        if institution or degree or field:
            entries.append(entry)

    warnings: list[str] = []
    if not entries and any(_DEGREE.search(line) for line in lines if line.strip()):
        warnings.append(
            "A degree was detected but the education section could not be structured into entries."
        )
    return entries, warnings


def _education_blocks(lines: list[str]) -> list[list[str]]:
    """Split an education section so every degree keeps its own entry.

    A new block begins on a bullet line or when a degree-led line follows a
    block that already carries a degree; continuation lines (a bare graduation
    year, a GPA, a wrapped institution) attach to the block above.
    """
    blocks: list[list[str]] = []
    current: list[str] = []
    has_degree = False
    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            if current:
                blocks.append(current)
                current = []
                has_degree = False
            continue
        starts_degree = bool(_DEGREE.match(_clean_line(raw_line)))
        if current and (_is_bullet(raw_line) or (starts_degree and has_degree)):
            blocks.append(current)
            current = []
            has_degree = False
        current.append(raw_line)
        if _DEGREE.search(line):
            has_degree = True
    if current:
        blocks.append(current)
    return blocks


def _block_year(block: list[str]) -> str:
    for line in reversed(block):
        found = _YEAR_ONLY.findall(line)
        if found:
            return found[-1]
    return ""


def _first_contained(candidates: list[str], text: str) -> str:
    folded = text.casefold()
    for candidate in candidates:
        cleaned = candidate.strip()
        if cleaned and "\n" not in cleaned and cleaned.casefold() in folded:
            return cleaned
    return ""


def _is_meaningful_span(value: str) -> bool:
    """Reject punctuation/slash-only NER junk that substring-matches degree lines."""
    cleaned = value.strip()
    if len(cleaned) < 2 or "\n" in cleaned:
        return False
    return any(char.isalpha() for char in cleaned)


def _longest_contained(candidates: list[str], text: str) -> str:
    """Prefer the longest meaningful candidate contained in ``text``."""
    folded = text.casefold()
    best = ""
    for candidate in candidates:
        cleaned = candidate.strip()
        if not _is_meaningful_span(cleaned):
            continue
        if cleaned.casefold() in folded and len(cleaned) > len(best):
            best = cleaned
    return best


def _best_degree_entity(candidates: list[str], degree_line: str, left: str) -> str:
    """Pick a DEGREE span only when it looks like a real degree token."""
    search_in = left or degree_line
    best = ""
    folded = search_in.casefold()
    for candidate in candidates:
        cleaned = candidate.strip()
        if not _is_meaningful_span(cleaned):
            continue
        if cleaned.casefold() not in folded:
            continue
        if not _DEGREE.search(cleaned):
            continue
        if len(cleaned) > len(best):
            best = cleaned
    return best


def _best_field_entity(
    candidates: list[str],
    degree_line: str,
    left: str,
    split_field: str,
) -> str:
    """Pick a FIELD span from the degree side; ignore institution/location junk."""
    # Only accept spans that appear on the left of the institution separator.
    # That blocks "/" from "ITI / Ministry..." and "Egypt" from the location tail.
    search_in = left or degree_line
    best = _longest_contained(candidates, search_in)
    if not best:
        return ""
    if split_field and len(split_field) > len(best) and best.casefold() in split_field.casefold():
        # Prefer the fuller regex split when NER only recovered a substring.
        return ""
    if _LOCATION.match(best.strip()):
        return ""
    return best


def _split_on_separator(value: str) -> tuple[str, str]:
    parts = _SEPARATOR.split(value, maxsplit=1)
    if len(parts) == 2:
        return parts[0].strip(), parts[1].strip()
    return value.strip(), ""


def _institution_from_right(value: str) -> str:
    cleaned = _TRAILING_YEAR.sub("", value).strip(" ,-")
    if "," in cleaned:
        return cleaned.split(",", 1)[0].strip(" ,-")
    return cleaned


def _education_date(value: str) -> str:
    cleaned = _EDUCATION_DATE_PREFIX_RE.sub("", value.strip(" ,|-\u2013\u2014"))
    if not _DATE_VALUE_FULL_RE.fullmatch(cleaned):
        return ""
    return _normalize_date(cleaned, is_end=True)


def _education_institution_candidate(value: str, degree_line: str) -> str:
    if value == degree_line or _LOCATION.fullmatch(value) or _education_date(value):
        return ""
    candidate = _institution_from_right(value)
    if not candidate or _DEGREE.search(candidate):
        return ""
    return candidate


def _education_location(values: list[str], institution: str) -> str:
    for value in values:
        cleaned = _TRAILING_YEAR.sub("", value).strip()
        start = cleaned.casefold().find(institution.casefold())
        if start < 0:
            continue
        tail = cleaned[start + len(institution) :].strip(" ,|-\u2013\u2014")
        if (
            tail
            and len(tail) <= 120
            and _LOCATION.fullmatch(tail)
            and not _GRADE_CUE_RE.search(tail)
        ):
            return tail
    return ""


def _unique_contained(candidates: list[str], text: str) -> list[str]:
    folded = text.casefold()
    return _unique(
        value.strip()
        for value in candidates
        if value.strip() and value.strip().casefold() in folded
    )


def _split_degree_field(value: str) -> tuple[str, str]:
    if not value:
        return "", ""
    if "," in value:
        degree, field = value.split(",", 1)
        return degree.strip(" ,-"), field.strip(" ,-")
    match = _DEGREE_FIELD_SPLIT_RE.search(value)
    if match:
        return value[: match.start()].strip(" ,-"), match.group(1).strip(" ,-")
    return value.strip(" ,-"), ""

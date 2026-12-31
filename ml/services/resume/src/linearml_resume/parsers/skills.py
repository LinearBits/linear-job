from __future__ import annotations

from rapidfuzz import fuzz, process

from .patterns import (
    _SKILL_ALIAS_PRIORITY,
    _SKILL_ALIASES,
    _SKILL_COMBINED_RE,
    _SKILL_SPLIT_RE,
    Entity,
    _clean_line,
    _non_empty,
    _normalize_phrase,
    _unique,
)


def _skills_from_entities(entities: tuple[Entity, ...], skill_section: str = "") -> list[str]:
    """Keep open-vocabulary NER spans only when supported by a skills section."""
    seen: set[str] = set()
    skills: list[str] = []
    section_folded = skill_section.casefold()
    for entity in entities:
        if entity.label != "SKILL":
            continue
        raw_value = entity.text.strip()
        normalized = _normalize_phrase(raw_value)
        if normalized not in _SKILL_ALIASES and raw_value.casefold() not in section_folded:
            continue
        normalized = _canonical_skill(entity.text)
        if not normalized or normalized.casefold() in seen:
            continue
        seen.add(normalized.casefold())
        skills.append(normalized)
    return skills


def _parse_skills(lines: list[str]) -> list[str]:
    values: list[str] = []
    for line in _non_empty(lines):
        if ":" in line and len(line.split(":", 1)[0]) < 42:
            line = line.split(":", 1)[1]
        for value in _SKILL_SPLIT_RE.split(line):
            value = _clean_line(value)
            if value and len(value) <= 64:
                values.append(_canonical_skill(value))
    return _unique(value for value in values if value)[:80]


def _canonical_skill(value: str) -> str:
    normalized = _normalize_phrase(value)
    exact = _SKILL_ALIASES.get(normalized)
    if exact:
        return exact
    if len(normalized.replace(" ", "")) < 4:
        return value.strip()
    match = process.extractOne(
        normalized,
        _SKILL_ALIASES.keys(),
        scorer=fuzz.WRatio,
        score_cutoff=94,
    )
    if match and abs(len(match[0]) - len(normalized)) <= 4:
        return _SKILL_ALIASES[match[0]]
    return value.strip()


def _infer_skills(text: str) -> list[str]:
    normalized = _normalize_phrase(text)
    if not normalized:
        return []
    padded = f" {normalized} "
    matched = {
        _SKILL_ALIAS_PRIORITY[match.group(0)] for match in _SKILL_COMBINED_RE.finditer(padded)
    }
    if not matched:
        return []
    ordered = [canonical for _, canonical in sorted(matched)]
    return _unique(ordered)[:80]

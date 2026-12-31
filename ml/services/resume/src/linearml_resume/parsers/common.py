from __future__ import annotations

import re
from dataclasses import dataclass

import phonenumbers
from rapidfuzz import fuzz, process

from .base import (
    EmptyResumeError,
    ParseDiagnostics,
    ParserResult,
    ResumeData,
    ResumeExperience,
    ResumeProject,
)
from .education import _parse_education
from .patterns import (
    _ALIAS_TO_SECTION,
    _CONTACT_LABEL_RE,
    _CONTACT_SPLIT_RE,
    _DATE_RANGE,
    _EMAIL,
    _LOCATION,
    _LOCATION_PREFIX_RE,
    _PHONE_CANDIDATE,
    _ROLE_WORDS,
    _SECTION_ALIASES,
    _URL,
    Entity,
    NLPAnnotations,
    _clean_line,
    _clean_url,
    _dates_and_residual,
    _entry_blocks,
    _expand_header,
    _is_bullet,
    _non_empty,
    _normalize_phrase,
    _truncate,
    _unique,
)
from .skills import _infer_skills, _parse_skills, _skills_from_entities

__all__ = ["Entity", "NLPAnnotations", "understand_resume"]


@dataclass(slots=True)
class _DocumentSections:
    header: list[str]
    sections: dict[str, list[str]]
    recognized: list[str]
    unmatched_lines: int


def understand_resume(
    text: str,
    annotations: NLPAnnotations,
    *,
    default_phone_region: str = "US",
) -> ParserResult:
    normalized_text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized_text:
        raise EmptyResumeError("Resume text cannot be empty.", parser_id=annotations.engine_id)

    document = _split_sections(normalized_text)
    name, headline, email, phone, location, links = _parse_contact(
        document, annotations, default_phone_region
    )
    summary = _parse_summary(document.sections["summary"])
    section_skills = _parse_skills(document.sections["skills"])
    entity_skills = _skills_from_entities(
        annotations.entities,
        "\n".join(document.sections["skills"]),
    )
    inferred_skills = _infer_skills(normalized_text)
    skills = _unique([*section_skills, *entity_skills, *inferred_skills])[:80]
    warnings: list[str] = []
    if entity_skills:
        warnings.append("Trained SKILL NER entities contributed to normalized skills.")
    if not section_skills and inferred_skills:
        warnings.append(
            "No skills section was found; skills were inferred from normalized NLP matches."
        )
    if not summary:
        summary = _fallback_summary(document.header, {name, headline, location})
        if summary:
            warnings.append("No summary section was found; a header paragraph was used.")

    experience = _parse_experience(document.sections["experience"], annotations)
    education, education_warnings = _parse_education(document.sections["education"], annotations)
    warnings.extend(education_warnings)
    projects = _parse_projects(document.sections["projects"])
    awards = _parse_line_records(document.sections["awards"])
    publications = _parse_line_records(document.sections["publications"])
    certifications = _parse_simple_list(document.sections["certifications"])
    languages = _parse_simple_list(document.sections["languages"])

    resume: ResumeData = {
        "name": name,
        "headline": headline,
        "email": email,
        "phone": phone,
        "location": location,
        "links": links,
        "summary": summary,
        "skills": skills,
        "experience": experience,
        "education": education,
        "projects": projects,
        "awards": awards,
        "publications": publications,
        "certifications": certifications,
        "languages": languages,
    }
    diagnostics = _diagnostics(
        normalized_text,
        resume,
        document,
        annotations,
        warnings,
    )
    return {"resume": resume, "diagnostics": diagnostics}


def _split_sections(text: str) -> _DocumentSections:
    sections: dict[str, list[str]] = {section: [] for section in _SECTION_ALIASES}
    header: list[str] = []
    recognized: list[str] = []
    current = ""
    seen_section = False
    unmatched = 0

    for raw_line in text.splitlines():
        line = raw_line.strip()
        heading = _section_heading(line)
        if (
            heading
            and current == "projects"
            and heading[0] == "skills"
            and heading[1]
            and _normalize_phrase(line.split(":", 1)[0])
            in {"skills", "technical skills", "technologies", "tech stack", "tools"}
        ):
            sections[current].append(raw_line)
            continue
        if heading:
            section, remainder = heading
            current = section
            seen_section = True
            if section not in recognized:
                recognized.append(section)
            if remainder:
                sections[section].append(remainder)
            continue
        if current:
            sections[current].append(raw_line)
        elif not seen_section:
            header.append(raw_line)
        elif line:
            unmatched += 1

    return _DocumentSections(header, sections, recognized, unmatched)


def _section_heading(line: str) -> tuple[str, str] | None:
    if not line or len(line) > 120:
        return None
    candidate = line
    remainder = ""
    if ":" in line:
        left, right = line.split(":", 1)
        if len(left) <= 42:
            candidate, remainder = left, right.strip()
    normalized = _normalize_phrase(candidate.rstrip(":|\u2014\u2013-"))
    exact = _ALIAS_TO_SECTION.get(normalized)
    if exact:
        return exact, remainder

    words = normalized.split()
    visually_heading = (
        line.endswith(":")
        or (candidate.isupper() and any(character.isalpha() for character in candidate))
        or (len(words) <= 4 and candidate.istitle())
    )
    if not visually_heading or len(words) > 5:
        return None
    # Require a minimum token length before fuzzy heading match to avoid
    # short false positives (e.g. "ED" ≈ "Education").
    if len(normalized.replace(" ", "")) < 4:
        return None
    match = process.extractOne(
        normalized,
        _ALIAS_TO_SECTION.keys(),
        scorer=fuzz.WRatio,
        score_cutoff=92,
    )
    if match is None:
        return None
    return _ALIAS_TO_SECTION[match[0]], remainder


def _parse_contact(
    document: _DocumentSections,
    annotations: NLPAnnotations,
    default_phone_region: str,
) -> tuple[str, str, str, str, str, list[str]]:
    contact_lines = _contact_zone(document.header) + _contact_zone(document.sections["contact"])
    contact_text = "\n".join(contact_lines)
    email_match = _EMAIL.search(contact_text)
    email = email_match.group(0) if email_match else ""
    phone = _extract_phone(contact_text, default_phone_region)
    links = _unique(_clean_url(match) for match in _URL.findall(contact_text))

    residual_lines: list[str] = []
    for raw_line in contact_lines:
        line = _EMAIL.sub("", raw_line)
        line = _URL.sub("", line)
        line = _PHONE_CANDIDATE.sub("", line)
        for part in _CONTACT_SPLIT_RE.split(line):
            cleaned = _clean_line(part)
            if cleaned:
                residual_lines.append(cleaned)

    location = ""
    for line in residual_lines:
        if _LOCATION.fullmatch(line):
            location = _LOCATION_PREFIX_RE.sub("", line).strip()
            break
    if not location:
        location = _entity_in_zone(annotations.entities, contact_text, {"GPE", "LOC", "FAC"})

    name = next((line for line in residual_lines if _looks_like_name(line)), "")
    if not name:
        entity_name = _entity_in_zone(annotations.entities, contact_text, {"PERSON"})
        if _looks_like_name(entity_name):
            name = entity_name

    headline = ""
    consumed = {name.casefold(), location.casefold()}
    for line in residual_lines:
        lower = line.casefold()
        if lower in consumed or _looks_like_contact_label(line):
            continue
        if len(line) <= 120:
            headline = line
            break
    return name, headline, email, phone, location, links


def _contact_zone(lines: list[str]) -> list[str]:
    zone: list[str] = []
    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            continue
        if zone and (_is_bullet(raw_line) or _DATE_RANGE.search(line)):
            break
        zone.append(line)
        if len(zone) == 10:
            break
    return zone


def _extract_phone(text: str, default_region: str) -> str:
    for match in phonenumbers.PhoneNumberMatcher(text, default_region):
        if phonenumbers.is_valid_number(match.number):
            return phonenumbers.format_number(
                match.number, phonenumbers.PhoneNumberFormat.INTERNATIONAL
            )
    for candidate in _PHONE_CANDIDATE.findall(text):
        try:
            number = phonenumbers.parse(candidate, default_region)
        except phonenumbers.NumberParseException:
            continue
        if phonenumbers.is_possible_number(number):
            return phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.INTERNATIONAL)
    return ""


def _entity_in_zone(entities: tuple[Entity, ...], zone: str, labels: set[str]) -> str:
    zone_folded = zone.casefold()
    for entity in entities:
        value = entity.text.strip()
        if "\n" in value or "\r" in value:
            continue
        if entity.label in labels and value.casefold() in zone_folded:
            return value
    return ""


def _looks_like_name(line: str) -> bool:
    if (
        not line
        or len(line) > 70
        or any(character in line for character in "|@/:0123456789\n\r")
        or _ROLE_WORDS.search(line)
    ):
        return False
    words = line.replace(".", "").split()
    if not 2 <= len(words) <= 5:
        return False
    return all(word[:1].isupper() for word in words if word)


def _looks_like_contact_label(line: str) -> bool:
    return bool(_CONTACT_LABEL_RE.match(line))


def _parse_summary(lines: list[str]) -> str:
    return _truncate(" ".join(_non_empty(lines)), 1600)


def _fallback_summary(lines: list[str], excluded: set[str]) -> str:
    folded = {value.casefold() for value in excluded if value}
    for line in _non_empty(lines):
        if (
            line.casefold() not in folded
            and len(line) >= 45
            and not _EMAIL.search(line)
            and not _PHONE_CANDIDATE.search(line)
            and not _URL.search(line)
        ):
            return _truncate(line, 1600)
    return ""


MAX_EXPERIENCE_BLOCKS = 200


def _parse_experience(lines: list[str], annotations: NLPAnnotations) -> list[ResumeExperience]:
    entries: list[ResumeExperience] = []
    organizations = [
        org.casefold()
        for org in _unique(entity.text for entity in annotations.entities if entity.label == "ORG")
    ]
    for block in _entry_blocks(lines)[:MAX_EXPERIENCE_BLOCKS]:
        start_date, end_date, current, without_dates = _dates_and_residual(block)
        highlights = [_clean_line(line) for line in without_dates if _is_bullet(line)]
        headers = [
            _clean_line(line)
            for line in without_dates
            if not _is_bullet(line) and _clean_line(line)
        ]
        headers = _expand_header(headers)

        location = ""
        for candidate in list(headers):
            if _LOCATION.fullmatch(candidate):
                location = _LOCATION_PREFIX_RE.sub("", candidate).strip()
                headers.remove(candidate)
                break

        role = next((value for value in headers if _ROLE_WORDS.search(value)), "")
        company = ""
        if organizations:
            for value in headers:
                if value == role:
                    continue
                value_folded = value.casefold()
                if any(
                    org_folded in value_folded or value_folded in org_folded
                    for org_folded in organizations
                ):
                    company = value
                    break
        if not company:
            company = next((value for value in headers if value != role), "")
        if not role and headers:
            role = headers[0]
            if role == company and len(headers) > 1:
                role = headers[1]

        entry: ResumeExperience = {
            "company": company,
            "role": role,
            "location": location,
            "startDate": start_date,
            "endDate": end_date,
            "current": current,
            "highlights": _unique(highlights),
        }
        if role or company or highlights:
            entries.append(entry)
    return entries


def _project_blocks(lines: list[str]) -> list[list[str]]:
    """Split a projects section so each project title starts a new entry.

    A new block begins on a blank line or on a fresh title line; bullets and
    lower-cased wrapped lines attach to the project above them.
    """
    blocks: list[list[str]] = []
    current: list[str] = []
    has_bullet = False
    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            if current:
                blocks.append(current)
                current = []
                has_bullet = False
            continue
        is_bullet = _is_bullet(raw_line)
        looks_like_new_title = (
            not is_bullet and not line.endswith((".", ":", ";")) and len(line.split()) <= 12
        )
        if current and has_bullet and looks_like_new_title:
            blocks.append(current)
            current = []
            has_bullet = False
        if current and is_bullet:
            has_bullet = True
        current.append(raw_line)
    if current:
        blocks.append(current)
    return blocks


MAX_PROJECT_BLOCKS = 200


def _parse_projects(lines: list[str]) -> list[ResumeProject]:
    projects: list[ResumeProject] = []
    for block in _project_blocks(lines)[:MAX_PROJECT_BLOCKS]:
        values = [_clean_line(line) for line in block if _clean_line(line)]
        if not values:
            continue
        links = [_clean_url(match) for match in _URL.findall("\n".join(block))]
        name = _URL.sub("", values[0]).strip(" |-")
        description_values: list[str] = []
        for value in values[1:]:
            if ":" in value:
                prefix, _ = value.split(":", 1)
                if _normalize_phrase(prefix) in {
                    "skills",
                    "technical skills",
                    "technologies",
                    "tech stack",
                    "tools",
                }:
                    continue
            description_values.append(_URL.sub("", value).strip(" |-"))
        description = _truncate(" ".join(value for value in description_values if value), 1200)
        technologies = _infer_skills("\n".join(block))
        project: ResumeProject = {
            "name": name,
            "description": description,
            "technologies": technologies,
            "link": links[0] if links else "",
        }
        if name or description:
            projects.append(project)
    return projects


def _parse_simple_list(lines: list[str]) -> list[str]:
    values: list[str] = []
    for line in _non_empty(lines):
        values.extend(_clean_line(value) for value in re.split(r"[,;|•·]", line))
    return _unique(value for value in values if value)[:80]


def _parse_line_records(lines: list[str]) -> list[str]:
    return _unique(_clean_line(line) for line in _non_empty(lines) if _clean_line(line))[:80]


def _diagnostics(
    text: str,
    resume: ResumeData,
    document: _DocumentSections,
    annotations: NLPAnnotations,
    initial_warnings: list[str],
) -> ParseDiagnostics:
    missing: list[str] = []
    for field_name in (
        "name",
        "email",
        "summary",
        "skills",
        "experience",
        "education",
    ):
        if not resume[field_name]:
            missing.append(field_name)

    warnings = list(initial_warnings)
    if not document.recognized:
        warnings.append("No recognized section headings were found.")
    if document.unmatched_lines:
        warnings.append(
            f"{document.unmatched_lines} non-empty lines were outside recognized sections."
        )

    confidence_flags: tuple[tuple[object, float], ...] = (
        (resume["name"], 0.12),
        (resume["email"], 0.10),
        (resume["phone"], 0.04),
        (resume["location"], 0.04),
        (resume["summary"], 0.12),
        (resume["skills"], 0.14),
        (resume["experience"], 0.22),
        (resume["education"], 0.10),
        (resume["projects"], 0.04),
    )
    confidence = sum((weight for value, weight in confidence_flags if value), 0.0)
    confidence += min(0.08, len(document.recognized) * 0.01)

    metrics: dict[str, float] = {
        "inputCharacters": float(len(text)),
        "inputLines": float(len(text.splitlines())),
        "recognizedSectionCount": float(len(document.recognized)),
        "unmatchedLines": float(document.unmatched_lines),
        "skillCount": float(len(resume["skills"])),
        "experienceCount": float(len(resume["experience"])),
        "educationCount": float(len(resume["education"])),
        "projectCount": float(len(resume["projects"])),
        "awardCount": float(len(resume["awards"])),
        "publicationCount": float(len(resume["publications"])),
        "certificationCount": float(len(resume["certifications"])),
        "languageCount": float(len(resume["languages"])),
        "tokenCount": float(len(annotations.tokens)),
        "sentenceCount": float(len(annotations.sentences)),
        "entityCount": float(len(annotations.entities)),
    }
    metrics.update({key: float(value) for key, value in annotations.metrics.items()})
    return {
        "confidence": round(min(1.0, confidence), 2),
        "recognizedSections": list(document.recognized),
        "missingFields": missing,
        "warnings": _unique(warnings),
        "metrics": metrics,
    }

from __future__ import annotations

import functools
import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Final

import dateparser


@dataclass(frozen=True, slots=True)
class Entity:
    text: str
    label: str


@dataclass(frozen=True, slots=True)
class NLPAnnotations:
    engine_id: str
    tokens: tuple[str, ...] = ()
    sentences: tuple[str, ...] = ()
    entities: tuple[Entity, ...] = ()
    metrics: dict[str, float] = field(default_factory=dict)


_SECTION_ALIASES: Final[dict[str, tuple[str, ...]]] = {
    "contact": (
        "contact",
        "contact information",
        "contact details",
        "personal details",
    ),
    "summary": (
        "summary",
        "professional summary",
        "executive summary",
        "profile",
        "about me",
        "objective",
        "career objective",
    ),
    "skills": (
        "skills",
        "technical skills",
        "core skills",
        "key skills",
        "technologies",
        "tech stack",
        "expertise",
        "competencies",
        "tools",
    ),
    "experience": (
        "experience",
        "work experience",
        "professional experience",
        "employment",
        "employment history",
        "work history",
        "career history",
    ),
    "education": (
        "education",
        "academic background",
        "academics",
        "qualifications",
        "training",
    ),
    "projects": (
        "projects",
        "personal projects",
        "selected projects",
        "key projects",
        "open source",
    ),
    "awards": (
        "awards",
        "honors",
        "honours",
        "awards and honors",
        "awards honors",
        "recognition",
    ),
    "publications": (
        "publications",
        "selected publications",
        "research publications",
        "papers",
        "articles",
    ),
    "certifications": (
        "certifications",
        "certificates",
        "licenses",
        "licenses and certifications",
        "credentials",
    ),
    "languages": (
        "languages",
        "language skills",
        "spoken languages",
    ),
}

_ALIAS_TO_SECTION: Final[dict[str, str]] = {
    alias: section for section, aliases in _SECTION_ALIASES.items() for alias in aliases
}

_SKILL_ALIASES: Final[dict[str, str]] = {
    "amazon web services": "AWS",
    "angular": "Angular",
    "apache hadoop": "Hadoop",
    "apache kafka": "Kafka",
    "apache spark": "Apache Spark",
    "aws": "AWS",
    "azure": "Azure",
    "c sharp": "C#",
    "c#": "C#",
    "c plus plus": "C++",
    "c++": "C++",
    "cascading style sheets": "CSS",
    "css": "CSS",
    "django": "Django",
    "docker": "Docker",
    "dotnet": ".NET",
    ".net": ".NET",
    "fastapi": "FastAPI",
    "figma": "Figma",
    "flask": "Flask",
    "gcp": "GCP",
    "git": "Git",
    "github actions": "GitHub Actions",
    "go": "Go",
    "golang": "Go",
    "google cloud platform": "GCP",
    "graphql": "GraphQL",
    "hadoop": "Hadoop",
    "html": "HTML",
    "java": "Java",
    "javascript": "JavaScript",
    "js": "JavaScript",
    "kafka": "Kafka",
    "kotlin": "Kotlin",
    "kubernetes": "Kubernetes",
    "linux": "Linux",
    "machine learning": "Machine Learning",
    "mongodb": "MongoDB",
    "mysql": "MySQL",
    "next js": "Next.js",
    "next.js": "Next.js",
    "node": "Node.js",
    "node js": "Node.js",
    "node.js": "Node.js",
    "numpy": "NumPy",
    "pandas": "pandas",
    "php": "PHP",
    "postgres": "PostgreSQL",
    "postgresql": "PostgreSQL",
    "power bi": "Power BI",
    "pyspark": "PySpark",
    "python": "Python",
    "pytorch": "PyTorch",
    "rapidfuzz": "RapidFuzz",
    "react": "React",
    "redis": "Redis",
    "rest": "REST",
    "rest api": "REST",
    "ruby": "Ruby",
    "rust": "Rust",
    "scala": "Scala",
    "scikit learn": "scikit-learn",
    "scikit-learn": "scikit-learn",
    "spark": "Apache Spark",
    "spark nlp": "Spark NLP",
    "spacy": "spaCy",
    "sql": "SQL",
    "swift": "Swift",
    "tableau": "Tableau",
    "tensorflow": "TensorFlow",
    "terraform": "Terraform",
    "typescript": "TypeScript",
    "ts": "TypeScript",
    "vue": "Vue",
}

_SORTED_SKILL_ALIASES: Final[tuple[tuple[str, str], ...]] = tuple(
    sorted(
        _SKILL_ALIASES.items(),
        key=lambda item: len(item[0]),
        reverse=True,
    )
)

_SKILL_ALIAS_PRIORITY: Final[dict[str, tuple[int, str]]] = {
    alias: (index, canonical) for index, (alias, canonical) in enumerate(_SORTED_SKILL_ALIASES)
}

_SKILL_COMBINED_RE: Final[re.Pattern[str]] = re.compile(
    r"(?<![\w+#])(?:"
    + "|".join(re.escape(alias) for alias, _ in _SORTED_SKILL_ALIASES)
    + r")(?![\w+#])"
)

_EMAIL = re.compile(r"(?i)\b[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}\b")
_URL = re.compile(r"(?i)(?:https?://|www\.)[^\s<>\"']+|(?:linkedin|github)\.com/[^\s<>\"']+")
_PHONE_CANDIDATE = re.compile(r"(?:\+?\d[\d().\s\-]{7,}\d)")
_MONTH = (
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|"
    r"jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|"
    r"nov(?:ember)?|dec(?:ember)?)"
)
_NUMERIC_MONTH = r"(?:0?[1-9]|1[0-2])"
_NUMERIC_DAY = r"(?:0?[1-9]|[12]\d|3[01])"
_DATE_VALUE = (
    rf"(?:(?:19|20)\d{{2}}-{_NUMERIC_MONTH}-{_NUMERIC_DAY}|"
    rf"{_NUMERIC_MONTH}/{_NUMERIC_DAY}/(?:19|20)\d{{2}}|"
    rf"{_MONTH}\.?\s+(?:19|20)\d{{2}}|"
    rf"(?:0?[1-9]|1[0-2])[/.-](?:19|20)\d{{2}}|"
    rf"(?:19|20)\d{{2}}[/.-](?:0?[1-9]|1[0-2])|"
    rf"(?:19|20)\d{{2}})"
)
_DATE_RANGE = re.compile(
    rf"(?i)\b(?P<start>{_DATE_VALUE})\s*(?:-|\u2013|\u2014|to|until)\s*"
    rf"(?P<end>{_DATE_VALUE}|present|current|now|ongoing)\b"
)
_BULLET = re.compile(r"^\s*(?:[-*•▪◦‣]|\d+[.)])\s+")
_ROLE_WORDS = re.compile(
    r"(?i)\b(?:architect|analyst|consultant|designer|developer|director|engineer|"
    r"founder|intern|lead|manager|officer|owner|president|product|professor|"
    r"researcher|scientist|specialist|supervisor|technician|vice president)\b"
)
_DEGREE = re.compile(
    r"(?i)\b(?:associate(?:'s)?|bachelor(?:'s)?|master(?:'s)?|doctorate|ph\.?d\.?|"
    r"m\.?b\.?a\.?|b\.?b\.?a\.?|b\.?s\.?c?\.?|b\.?a\.?|m\.?s\.?c?\.?|m\.?a\.?|"
    r"b\.?eng\.?|m\.?eng\.?|b\.?tech\.?|m\.?tech\.?|ll\.?b\.?|ll\.?m\.?|"
    r"higher diploma|postgraduate diploma|diploma|nanodegree)\b"
)
_INSTITUTION = re.compile(r"(?i)\b(?:academy|college|conservatory|institute|school|university)\b")
_SEPARATOR = re.compile(r"\s*[\u2014\u2013]\s*|\s+\|\s+|\s+-\s+")
_YEAR_ONLY = re.compile(r"\b(?:19|20)\d{2}\b")
_TRAILING_YEAR = re.compile(r"\s*\((?:19|20)\d{2}\)\s*$")
_LOCATION = re.compile(
    r"^(?:location\s*:\s*)?(?:[\w.' -]+,\s*[A-Z]{2}(?:\s+\d{5})?|"
    r"[\w.' -]+,\s*[\w.' -]+|remote)$",
    re.IGNORECASE,
)
_CONTACT_SPLIT_RE = re.compile(r"\s+(?:\||•|·|\u2014|\u2013)\s+|;")
_LOCATION_PREFIX_RE = re.compile(r"^location\s*:\s*", re.IGNORECASE)
_CONTACT_LABEL_RE = re.compile(
    r"^(?:email|phone|mobile|website|linkedin|github|location)\s*:?$",
    re.IGNORECASE,
)
_SKILL_SPLIT_RE = re.compile(r"[,;|•·]")
_EDUCATION_DATE_PREFIX_RE = re.compile(
    r"^(?:expected(?:\s+graduation)?|graduated|graduation)\s*:?[ ]*",
    re.IGNORECASE,
)
_DATE_VALUE_FULL_RE = re.compile(_DATE_VALUE, re.IGNORECASE)
_GRADE_CUE_RE = re.compile(r"\b(?:gpa|grade|honou?rs?|cum laude)\b", re.IGNORECASE)
_DEGREE_FIELD_SPLIT_RE = re.compile(r"\s+(?:in|of)\s+(.+)$", re.IGNORECASE)
_PURE_YEAR_RE = re.compile(r"(?:19|20)\d{2}")
_HEADER_AT_RE = re.compile(r"^(.+?)\s+(?:at|@)\s+(.+)$", re.IGNORECASE)
_HEADER_PIPE_SPLIT_RE = re.compile(r"\s*\|\s*|\s+(?:\u2014|\u2013|-)\s+")
_PHRASE_PUNCT_RE = re.compile(r"[^\w+#.]+")


def _entry_blocks(lines: list[str]) -> list[list[str]]:
    blocks: list[list[str]] = []
    current: list[str] = []
    has_date = False
    previous_was_bullet = False
    for index, raw_line in enumerate(lines):
        line = raw_line.strip()
        if not line:
            if current:
                blocks.append(current)
                current = []
                has_date = False
                previous_was_bullet = False
            continue
        line_has_date = not _is_bullet(raw_line) and bool(_DATE_RANGE.search(line))
        starts_new_after_bullets = (
            current and has_date and previous_was_bullet and not _is_bullet(raw_line)
        )
        starts_next_dated_job = (
            has_date
            and not line_has_date
            and not _is_bullet(raw_line)
            and len(line) <= 120
            and _ROLE_WORDS.search(line)
            and (not line.endswith((".", "!", "?")) or _HEADER_PIPE_SPLIT_RE.search(line))
            and _date_in_next_header_lines(lines[index + 1 : index + 3])
        )
        if current and (
            (has_date and line_has_date) or starts_new_after_bullets or starts_next_dated_job
        ):
            blocks.append(current)
            current = []
            has_date = False
        current.append(raw_line)
        has_date = has_date or line_has_date
        previous_was_bullet = _is_bullet(raw_line)
    if current:
        blocks.append(current)
    return blocks


def _date_in_next_header_lines(lines: list[str]) -> bool:
    for line in lines:
        if not line.strip() or _is_bullet(line):
            return False
        if _DATE_RANGE.search(line):
            return True
    return False


def _dates_and_residual(
    lines: list[str],
) -> tuple[str, str, bool, list[str]]:
    start_date = ""
    end_date = ""
    current = False
    residual: list[str] = []
    for line in lines:
        match = None if _is_bullet(line) else _DATE_RANGE.search(line)
        if match and not start_date:
            start_date = _normalize_date(match.group("start"))
            end_date = _normalize_date(match.group("end"), is_end=True)
            current = end_date == "Present"
            cleaned = _clean_line(_DATE_RANGE.sub("", line))
            if cleaned:
                prefix = "- " if _is_bullet(line) else ""
                residual.append(prefix + cleaned)
        else:
            residual.append(line)
    return start_date, end_date, current, residual


@functools.lru_cache(maxsize=2048)
def _parse_date_cached(cleaned: str, is_end: bool) -> str:
    parsed = dateparser.parse(
        cleaned,
        languages=["en"],
        settings={
            "PREFER_DAY_OF_MONTH": "last" if is_end else "first",
            "PREFER_DATES_FROM": "past",
            "RELATIVE_BASE": datetime(2000, 1, 1),
        },
    )
    if parsed is None:
        return cleaned
    return parsed.strftime("%Y-%m")


def _normalize_date(value: str, *, is_end: bool = False) -> str:
    cleaned = value.strip().rstrip(".")
    if cleaned.casefold() in {"present", "current", "now", "ongoing"}:
        return "Present"
    if _PURE_YEAR_RE.fullmatch(cleaned):
        return cleaned
    return _parse_date_cached(cleaned, is_end)


def _expand_header(headers: list[str]) -> list[str]:
    expanded: list[str] = []
    single_header = len(headers) == 1
    for header in headers:
        at_match = _HEADER_AT_RE.match(header)
        if at_match and (single_header or _ROLE_WORDS.search(at_match.group(1))):
            expanded.extend((at_match.group(1).strip(), at_match.group(2).strip()))
            continue
        parts = [part.strip() for part in _HEADER_PIPE_SPLIT_RE.split(header) if part.strip()]
        if len(parts) > 1 and (single_header or any(_ROLE_WORDS.search(part) for part in parts)):
            expanded.extend(parts)
        else:
            expanded.append(header)
    return expanded


def _normalize_phrase(value: str) -> str:
    folded = unicodedata.normalize("NFKC", value).casefold()
    folded = _PHRASE_PUNCT_RE.sub(" ", folded)
    return " ".join(folded.split())


def _is_bullet(value: str) -> bool:
    return bool(_BULLET.match(value))


def _clean_line(value: str) -> str:
    return _BULLET.sub("", value).strip(" \t|\u2014\u2013-·•,")


def _clean_url(value: str) -> str:
    return value.strip().rstrip(".,;)")


def _non_empty(lines: list[str]) -> list[str]:
    return [cleaned for line in lines if (cleaned := _clean_line(line))]


def _unique(values: Iterable[object]) -> list[str]:
    output: list[str] = []
    seen: set[str] = set()
    for raw_value in values:
        value = str(raw_value).strip()
        key = value.casefold()
        if value and key not in seen:
            seen.add(key)
            output.append(value)
    return output


def _truncate(value: str, limit: int) -> str:
    return value if len(value) <= limit else value[: limit - 1].rstrip() + "…"

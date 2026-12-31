from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest

from linearml_resume.parsers import (
    DuplicateParserError,
    LayoutResumeParser,
    ParseRequestContext,
    ParserRegistry,
    UnifiedResumeParser,
    UnknownParserError,
)
from linearml_resume.parsers.education_gazetteer import scan_education_entities
from linearml_resume.parsers.layout_parser import reflow_layout

RESUME_TEXT = """Alex Morgan
Staff Software Engineer
Chicago, IL | alex.morgan@example.com | +1 312-555-0187 | github.com/alexm

PROFESSIONAL SUMMARY
Staff engineer building reliable data platforms for global products and mentoring engineering teams.

TECHNICAL SKILLS
Python, React, TypeScript, Postgres, Kubernetes, Apache Spark, spaCy

EXPERIENCE
Staff Software Engineer | Acme Labs
January 2021 - Present
- Built a Python data platform serving 10 million events daily.
- Led six engineers across platform initiatives.

Software Engineer | Beta Corp
2018 - 2020
- Shipped React applications.

EDUCATION
University of Illinois
B.S. in Computer Science
2014 - 2018

PROJECTS
Resume Intelligence | github.com/alexm/resume
- Parsed resumes with FastAPI and Spark NLP.

CERTIFICATIONS
AWS Certified Solutions Architect

LANGUAGES
English, Spanish
"""


MULTI_DEGREE_RESUME_TEXT = """Ahmed Abdelmaaboud
Software Engineer
ahmed@example.com

EDUCATION
M.S., Computer Science — Maharishi University of Management, Fairfield, IA (2017)
• Diploma, Telecom Applications Development — ITI / Ministry of Communication, Giza, Egypt (2012)
• B.S., Computer Science — Cairo University, Cairo, Egypt (2010)
"""


def test_education_section_keeps_every_degree_in_em_dash_layout() -> None:
    parser = UnifiedResumeParser()

    resume = parser.parse(MULTI_DEGREE_RESUME_TEXT)["resume"]
    education = resume["education"]

    assert len(education) == 3
    by_degree = {entry["degree"]: entry for entry in education}
    assert set(by_degree) == {"M.S.", "Diploma", "B.S."}

    assert by_degree["M.S."]["institution"] == "Maharishi University of Management"
    assert by_degree["M.S."]["field"] == "Computer Science"
    assert by_degree["M.S."]["endDate"] == "2017"

    assert by_degree["Diploma"]["institution"] == "ITI / Ministry of Communication"
    assert by_degree["Diploma"]["field"] == "Telecom Applications Development"
    assert by_degree["Diploma"]["endDate"] == "2012"

    assert by_degree["B.S."]["institution"] == "Cairo University"
    assert by_degree["B.S."]["field"] == "Computer Science"
    assert by_degree["B.S."]["endDate"] == "2010"


def test_reflow_layout_repairs_hyphenation_and_wrapped_lines() -> None:
    text = "Built a Comp-\nuter vision pipeline\nand shipped it to production\nNEXT SECTION"

    reflowed = reflow_layout(text)

    assert "Computer vision pipeline and shipped it to production" in reflowed
    assert "NEXT SECTION" in reflowed.splitlines()


def test_layout_parser_appears_and_parses_every_degree() -> None:
    parser = LayoutResumeParser()

    assert parser.descriptor["id"] == "layout-v1"
    result = parser.parse(MULTI_DEGREE_RESUME_TEXT)

    assert result["diagnostics"]["metrics"]["layoutReflowApplied"] == 1.0
    assert len(result["resume"]["education"]) == 3


def test_gazetteer_emits_non_overlapping_education_entities() -> None:
    entities = scan_education_entities(
        "M.S., Computer Science — Maharishi University of Management (2017)"
    )

    assert ("M.S.", "DEGREE") in entities
    assert ("Computer Science", "FIELD") in entities
    assert ("Maharishi University of Management", "INSTITUTION") in entities


class StubParser:
    def __init__(self, parser_id: str) -> None:
        self.descriptor = {
            "id": parser_id,
            "name": parser_id,
            "version": "1.0.0",
            "kind": "nlp",
            "description": "test parser",
            "capabilities": ["test"],
        }
        self.closed = False

    def parse(self, text: str) -> dict[str, Any]:
        return {"resume": {"summary": text}, "diagnostics": {}}

    def close(self) -> None:
        self.closed = True

    def health(self) -> dict[str, str]:
        return {"status": "ready"}


def test_registry_is_expandable_sorted_and_preserves_requested_order() -> None:
    second = StubParser("parser-v2")
    first = StubParser("parser-v1")
    registry = ParserRegistry([second, first])  # type: ignore[list-item]

    descriptors = registry.descriptors()
    assert [descriptor["id"] for descriptor in descriptors] == [
        "parser-v1",
        "parser-v2",
    ]
    descriptors[0]["capabilities"].append("mutated")
    assert registry.descriptors()[0]["capabilities"] == ["test"]
    assert [
        parser.descriptor["id"]
        for parser in registry.resolve(["parser-v2", "parser-v1", "parser-v2"])
    ] == ["parser-v2", "parser-v1"]
    assert registry.health() == {
        "parser-v1": {"status": "ready"},
        "parser-v2": {"status": "ready"},
    }

    with pytest.raises(DuplicateParserError):
        registry.register(first)  # type: ignore[arg-type]
    with pytest.raises(UnknownParserError):
        registry.resolve(["missing"])

    registry.close()
    assert first.closed and second.closed


def test_deterministic_parser_recovers_structured_resume_fields() -> None:
    parser = UnifiedResumeParser()

    result = parser.parse(RESUME_TEXT)
    resume = result["resume"]
    diagnostics = result["diagnostics"]

    assert parser.health()["status"] == "ready"
    assert resume["name"] == "Alex Morgan"
    assert resume["headline"] == "Staff Software Engineer"
    assert resume["email"] == "alex.morgan@example.com"
    assert resume["phone"] == "+1 312-555-0187"
    assert resume["location"] == "Chicago, IL"
    assert resume["links"] == ["github.com/alexm"]
    assert resume["summary"].startswith("Staff engineer")
    assert {"Python", "PostgreSQL", "Apache Spark", "spaCy"}.issubset(resume["skills"])
    assert resume["experience"][0] == {
        "company": "Acme Labs",
        "role": "Staff Software Engineer",
        "location": "",
        "startDate": "2021-01",
        "endDate": "Present",
        "current": True,
        "highlights": [
            "Built a Python data platform serving 10 million events daily.",
            "Led six engineers across platform initiatives.",
        ],
    }
    assert resume["education"][0]["institution"] == "University of Illinois"
    assert resume["education"][0]["degree"] == "B.S."
    assert resume["education"][0]["field"] == "Computer Science"
    assert resume["projects"][0]["link"] == "github.com/alexm/resume"
    assert resume["certifications"] == ["AWS Certified Solutions Architect"]
    assert resume["languages"] == ["English", "Spanish"]
    assert diagnostics["recognizedSections"] == [
        "summary",
        "skills",
        "experience",
        "education",
        "projects",
        "certifications",
        "languages",
    ]
    assert diagnostics["missingFields"] == []
    assert diagnostics["metrics"]["tokenCount"] > 100
    assert diagnostics["metrics"]["sentenceCount"] > 0
    assert diagnostics["metrics"]["layoutReflowApplied"] == 1


def test_deterministic_parser_keeps_name_and_headline_distinct() -> None:
    parser = UnifiedResumeParser()

    result = parser.parse(
        "Jordan Lee\nPlatform Engineer\njordan@example.com | Chicago, IL\n\n"
        "SKILLS\nPython, Apache Spark"
    )

    assert result["resume"]["name"] == "Jordan Lee"
    assert result["resume"]["headline"] == "Platform Engineer"


def test_optional_awards_and_publications_sections_are_preserved() -> None:
    parser = UnifiedResumeParser()
    result = parser.parse(
        "Jordan Lee\nPlatform Engineer\njordan@example.com\n\n"
        "AWARDS\nEngineering Excellence Award\n\n"
        "PUBLICATIONS\nStreaming at Scale - ACM Queue 2024"
    )

    assert result["resume"]["awards"] == ["Engineering Excellence Award"]
    assert result["resume"]["publications"] == ["Streaming at Scale - ACM Queue 2024"]
    assert result["diagnostics"]["metrics"]["awardCount"] == 1
    assert result["diagnostics"]["metrics"]["publicationCount"] == 1


def test_award_and_publication_pipe_metadata_stays_in_one_record_per_line() -> None:
    parser = UnifiedResumeParser()
    result = parser.parse(
        "Jordan Lee\nPlatform Engineer\njordan@example.com\n\n"
        "AWARDS\nEngineering Excellence Award | 2023\n\n"
        "PUBLICATIONS\nPractical Resume Parsing | Journal of Applied ML | 2022"
    )

    assert result["resume"]["awards"] == ["Engineering Excellence Award | 2023"]
    assert result["resume"]["publications"] == [
        "Practical Resume Parsing | Journal of Applied ML | 2022"
    ]


def test_numeric_month_year_ranges_do_not_leak_into_experience_headers() -> None:
    parser = UnifiedResumeParser()
    experience = parser.parse(
        "Jordan Lee\nPlatform Engineer\njordan@example.com\n\n"
        "EXPERIENCE\nPrincipal Data Engineer | Northstar Analytics\n"
        "01/2021 - Present\n- Built reliable systems."
    )["resume"]["experience"][0]

    assert experience["role"] == "Principal Data Engineer"
    assert experience["company"] == "Northstar Analytics"
    assert experience["startDate"] == "2021-01"
    assert experience["endDate"] == "Present"


@pytest.mark.parametrize(
    "header",
    [
        "Principal Engineer | Acme Systems",
        "Principal Engineer|Acme Systems",
        "Principal Engineer — Acme Systems",
        "Principal Engineer - Acme Systems",
        "Principal Engineer at Acme Systems",
        "Acme Systems | Principal Engineer",
    ],
)
def test_experience_role_company_header_splits_with_separate_location(header: str) -> None:
    parser = UnifiedResumeParser()
    experience = parser.parse(
        "Jordan Lee\nPlatform Engineer\njordan@example.com\n\n"
        f"EXPERIENCE\n{header}\nRemote\n2021 - Present\n- Built reliable systems."
    )["resume"]["experience"][0]

    assert experience["role"] == "Principal Engineer"
    assert experience["company"] == "Acme Systems"
    assert experience["location"] == "Remote"


def test_project_description_and_technologies_stay_in_one_project() -> None:
    parser = UnifiedResumeParser()
    result = parser.parse(
        "Jordan Lee\nPlatform Engineer\njordan@example.com\n\n"
        "PROJECTS\nTalent Graph\nBuilt a FastAPI service with PostgreSQL and React.\n"
        "Technologies: Python, FastAPI, PostgreSQL, React"
    )

    assert result["resume"]["projects"] == [
        {
            "name": "Talent Graph",
            "description": "Built a FastAPI service with PostgreSQL and React.",
            "technologies": ["PostgreSQL", "FastAPI", "Python", "React"],
            "link": "",
        }
    ]
    assert {"Python", "FastAPI", "PostgreSQL", "React"}.issubset(result["resume"]["skills"])


def test_skill_inference_accepts_normal_sentence_punctuation() -> None:
    parser = UnifiedResumeParser()
    skills = parser.parse(
        "Jordan Lee\nPlatform Engineer\njordan@example.com\n\n"
        "SUMMARY\nBuilt reliable platforms with Kubernetes."
    )["resume"]["skills"]

    assert "Kubernetes" in skills


def test_deterministic_parsers_share_reading_order_repair(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from linearml_resume.parsers import unified_parser

    calls = 0

    def counted_reflow(text: str) -> str:
        nonlocal calls
        calls += 1
        return reflow_layout(text)

    monkeypatch.setattr(unified_parser, "reflow_layout", counted_reflow)
    context = ParseRequestContext()
    parsers = [UnifiedResumeParser(), LayoutResumeParser()]

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(
            executor.map(lambda parser: parser.parse_with_context(RESUME_TEXT, context), parsers)
        )

    assert calls == 1
    assert [result["resume"]["name"] for result in results] == ["Alex Morgan", "Alex Morgan"]

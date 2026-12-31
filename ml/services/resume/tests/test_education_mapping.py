"""Regression: junk Education NER spans must not override regex degree/field splits."""

from __future__ import annotations

from linearml_resume.parsers.common import Entity, NLPAnnotations, understand_resume

MULTI_DEGREE_RESUME_TEXT = """Ahmed Abdelmaaboud
Software Engineer
ahmed@example.com

EDUCATION
M.S., Computer Science — Maharishi University of Management, Fairfield, IA (2017)
• Diploma, Telecom Applications Development — ITI / Ministry of Communication, Giza, Egypt (2012)
• B.S., Computer Science — Cairo University, Cairo, Egypt (2010)
"""


def test_junk_ner_spans_do_not_corrupt_degree_and_field() -> None:
    """Mirrors the trained-model failure mode: DEGREE='.' / FIELD='/' / FIELD='Egypt'."""
    annotations = NLPAnnotations(
        engine_id="education-ner-v1",
        entities=(
            Entity(".", "DEGREE"),
            Entity("/", "FIELD"),
            Entity("Egypt", "FIELD"),
            Entity("Computer Science", "FIELD"),
            Entity("Diploma", "DEGREE"),
            Entity("Telecom Applications Development", "FIELD"),
            Entity("Maharishi University of Management", "INSTITUTION"),
            Entity("ITI / Ministry of Communication", "INSTITUTION"),
            Entity("Cairo University", "INSTITUTION"),
        ),
    )

    education = understand_resume(MULTI_DEGREE_RESUME_TEXT, annotations)["resume"]["education"]
    by_degree = {entry["degree"]: entry for entry in education}

    assert set(by_degree) == {"M.S.", "Diploma", "B.S."}

    assert by_degree["M.S."]["field"] == "Computer Science"
    assert by_degree["M.S."]["institution"] == "Maharishi University of Management"
    assert by_degree["M.S."]["location"] == "Fairfield, IA"

    assert by_degree["Diploma"]["field"] == "Telecom Applications Development"
    assert by_degree["Diploma"]["institution"] == "ITI / Ministry of Communication"
    assert by_degree["Diploma"]["location"] == "Giza, Egypt"

    assert by_degree["B.S."]["field"] == "Computer Science"
    assert by_degree["B.S."]["institution"] == "Cairo University"
    assert by_degree["B.S."]["location"] == "Cairo, Egypt"


def test_longest_meaningful_degree_beats_short_junk() -> None:
    annotations = NLPAnnotations(
        engine_id="education-ner-v1",
        entities=(
            Entity(".", "DEGREE"),
            Entity("M.S.", "DEGREE"),
            Entity("Computer Science", "FIELD"),
        ),
    )
    text = "EDUCATION\nM.S., Computer Science — Maharishi University of Management (2017)\n"
    education = understand_resume(text, annotations)["resume"]["education"]
    assert len(education) == 1
    assert education[0]["degree"] == "M.S."
    assert education[0]["field"] == "Computer Science"


def test_short_ner_field_defers_to_fuller_regex_split() -> None:
    annotations = NLPAnnotations(
        engine_id="education-ner-v1",
        entities=(
            Entity("Diploma", "DEGREE"),
            Entity("Telecom", "FIELD"),
        ),
    )
    text = (
        "EDUCATION\n"
        "Diploma, Telecom Applications Development — ITI / Ministry of Communication (2012)\n"
    )
    education = understand_resume(text, annotations)["resume"]["education"]
    assert len(education) == 1
    assert education[0]["degree"] == "Diploma"
    assert education[0]["field"] == "Telecom Applications Development"


def test_academic_field_after_institution_is_not_mislabeled_as_location() -> None:
    text = "EDUCATION\nBSc — Harvard University, Computer Science (2020)\n"

    education = understand_resume(text, NLPAnnotations(engine_id="spacy-v1"))["resume"]["education"]

    assert len(education) == 1
    assert education[0]["institution"] == "Harvard University"
    assert education[0]["location"] == ""


def test_stacked_education_recovers_institution_graduation_date_and_location() -> None:
    text = (
        "EDUCATION\nUniversity of Illinois Urbana-Champaign\n"
        "B.S. Computer Science | May 2017\nChampaign, IL\n"
    )

    education = understand_resume(text, NLPAnnotations(engine_id="spacy-v1"))["resume"]["education"]

    assert len(education) == 1
    assert education[0]["institution"] == "University of Illinois Urbana-Champaign"
    assert education[0]["location"] == "Champaign, IL"
    assert education[0]["endDate"] == "2017-05"

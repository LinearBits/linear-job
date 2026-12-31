from __future__ import annotations

from pathlib import Path

import pytest

from linearml_resume.evaluation import EDUCATION_FIELDS, load_fixtures, score_fixtures
from linearml_resume.parsers import LayoutResumeParser, UnifiedResumeParser

_FIXTURES = Path(__file__).parent / "fixtures" / "education_gold.json"


@pytest.fixture(scope="module")
def gold() -> list[dict]:
    return load_fixtures(_FIXTURES)


@pytest.mark.parametrize("factory", [UnifiedResumeParser, LayoutResumeParser])
def test_every_field_is_fully_recovered_on_gold(factory, gold) -> None:
    report = score_fixtures(factory(), gold)

    for field in EDUCATION_FIELDS:
        scores = report["by_field"][field]
        assert scores["recall"] == 1.0, f"{field} recall regressed: {scores}"
        assert scores["precision"] >= 0.9, f"{field} precision regressed: {scores}"


def test_scoring_reports_per_document_breakdown(gold) -> None:
    report = score_fixtures(UnifiedResumeParser(), gold)

    names = {doc["name"] for doc in report["per_doc"]}
    assert {"multi-degree-em-dash", "single-degree-two-line", "bulleted-bsc-variant"} <= names

from __future__ import annotations

import time

from linearml_resume.extractors.common import ExtractionContext
from linearml_resume.extractors.textual import RTFExtractor
from linearml_resume.extractors.types import ExtractInput
from linearml_resume.parsers.common import _parse_experience, _project_blocks
from linearml_resume.parsers.education import _parse_education
from linearml_resume.parsers.patterns import Entity, NLPAnnotations


def test_parse_education_deduplicates_entities_and_caps_blocks() -> None:
    lines = ["MBA"] * 2000
    annotations = NLPAnnotations(
        engine_id="test",
        entities=tuple(Entity(text="MBA", label="DEGREE") for _ in range(2000)),
    )
    started = time.monotonic()
    entries, _ = _parse_education(lines, annotations)
    elapsed = time.monotonic() - started
    assert len(entries) <= 200
    assert elapsed < 0.5


def test_project_blocks_is_linear_on_large_non_bullet_sections() -> None:
    lines = ["Project title line"] * 3000
    started = time.monotonic()
    blocks = _project_blocks(lines)
    elapsed = time.monotonic() - started
    assert len(blocks) == 1
    assert elapsed < 0.25


def test_rtf_extractor_deduplicates_many_hyperlinks_linearly() -> None:
    link = r'{\field{\*\fldinst{HYPERLINK "https://example.com/a"}}{\fldrslt{a}}}'
    raw = (r"{\rtf1\ansi Hello " + (link * 5000) + "}").encode("latin-1")
    extractor = RTFExtractor()
    context = ExtractionContext.from_timeout(5.0)
    source = ExtractInput(name="resume.rtf", media_type="application/rtf", data=raw)
    started = time.monotonic()
    result = extractor.extract(source, context)
    elapsed = time.monotonic() - started
    assert "https://example.com/a" in result.text
    assert result.metrics["links"] == 1
    assert elapsed < 1.0


def test_parse_experience_deduplicates_orgs_and_caps_blocks() -> None:
    lines = [
        line
        for index in range(400)
        for line in (
            f"Software Engineer | Acme Labs {index % 3}",
            "2020 - 2022",
            "- Shipped APIs",
            "",
        )
    ]
    annotations = NLPAnnotations(
        engine_id="test",
        entities=tuple(Entity(text="Acme Labs", label="ORG") for _ in range(2500)),
    )
    started = time.monotonic()
    entries = _parse_experience(lines, annotations)
    elapsed = time.monotonic() - started
    assert len(entries) == 200
    assert entries[0]["company"] == "Acme Labs 0"
    assert entries[0]["role"] == "Software Engineer"
    assert elapsed < 0.5


def test_resume_dev_aliases_allow_unset_keys_and_staging_fails_closed(tmp_path) -> None:
    import pytest

    from linearml_resume.api import create_app
    from linearml_resume.config import Settings

    for dev_env in ("dev", "development", "local", "test"):
        app = create_app(
            parser_registry=type("R", (), {"descriptors": lambda self: []})(),
            extractor_registry=type("E", (), {"descriptors": lambda self: []})(),
            settings=Settings(environment=dev_env, llm_config_path=tmp_path / "llm.json"),
        )
        assert app is not None

    with pytest.raises(RuntimeError, match="RESUME_PARSER_ADMIN_API_KEY"):
        create_app(
            parser_registry=type("R", (), {"descriptors": lambda self: []})(),
            extractor_registry=type("E", (), {"descriptors": lambda self: []})(),
            settings=Settings(environment="staging", llm_config_path=tmp_path / "llm.json"),
        )

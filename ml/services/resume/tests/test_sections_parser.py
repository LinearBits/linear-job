from linearml_resume.parsers import UnifiedResumeParser


def test_deterministic_parser_recognizes_common_section_aliases() -> None:
    result = UnifiedResumeParser().parse(
        "Jordan Lee\n\n"
        "TECH STACK\nPython, SQL\n\n"
        "ACADEMIC BACKGROUND\nUniversity of Chicago\nM.S., Computer Science (2022)"
    )

    assert result["diagnostics"]["recognizedSections"] == ["skills", "education"]
    assert result["resume"]["skills"][:2] == ["Python", "SQL"]
    assert result["resume"]["education"][0]["degree"] == "M.S."

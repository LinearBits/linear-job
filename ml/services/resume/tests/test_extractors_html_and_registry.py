from __future__ import annotations

import io
import zipfile
from collections.abc import Iterable

import pytest

from linearml_resume.extractors import (
    CORRUPT_FILE,
    FILE_TOO_LARGE,
    ExtractionError,
    ExtractorRegistry,
    ExtractResult,
    FormatDescriptor,
    default_extractors,
)
from linearml_resume.extractors.archive import MAX_ARCHIVE_ENTRY_BYTES
from linearml_resume.extractors.office import DOCX_MEDIA_TYPE
from linearml_resume.extractors.textual import MAX_HTML_DEPTH


def _zip_bytes(entries: Iterable[tuple[str, bytes]], *, stored: set[str] | None = None) -> bytes:
    output = io.BytesIO()
    stored = stored or set()
    with zipfile.ZipFile(output, "w") as archive:
        for name, data in entries:
            compression = zipfile.ZIP_STORED if name in stored else zipfile.ZIP_DEFLATED
            archive.writestr(name, data, compress_type=compression)
    return output.getvalue()


def _assert_error(code: str, operation: object) -> None:
    with pytest.raises(ExtractionError) as raised:
        operation()  # type: ignore[operator]
    assert raised.value.code == code
    assert raised.value.message


def test_archive_expansion_and_paths_are_bounded() -> None:
    oversized = _zip_bytes(
        [
            ("[Content_Types].xml", b"x" * (MAX_ARCHIVE_ENTRY_BYTES + 1)),
            ("word/document.xml", b"<w:document/>"),
        ]
    )
    _assert_error(
        FILE_TOO_LARGE,
        lambda: default_extractors().extract("resume.docx", DOCX_MEDIA_TYPE, oversized),
    )

    unsafe = _zip_bytes(
        [
            (
                "[Content_Types].xml",
                b"<Types>wordprocessingml.document.main+xml</Types>",
            ),
            ("word/document.xml", b"<w:document/>"),
            ("../payload", b"unsafe"),
        ]
    )
    _assert_error(
        CORRUPT_FILE,
        lambda: default_extractors().extract("resume.docx", DOCX_MEDIA_TYPE, unsafe),
    )


def test_html_ignores_hidden_and_executable_content() -> None:
    html = b"""<!doctype html><html><body>
    <h1>Jane Doe</h1><p>Visible engineer</p>
    <script>script@example.com</script><style>.secret { display:block }</style>
    <p hidden>hidden@example.com</p><p aria-hidden="true">aria@example.com</p>
    <p style="display: none !important">style@example.com</p>
    <a href="javascript:alert(1)">Unsafe action</a>
    </body></html>"""
    _, result = default_extractors().extract("resume.html", "text/html", html)
    assert "Jane Doe" in result.text
    assert "Visible engineer" in result.text
    assert "@example.com" not in result.text
    assert "javascript:" not in result.text


def test_html_nesting_boundary_is_typed_and_renderable_below_limit() -> None:
    safe_depth = MAX_HTML_DEPTH - 4
    safe = ("<!doctype html>" + "<div>" * safe_depth + "Jane Doe" + "</div>" * safe_depth).encode()
    _, result = default_extractors().extract("resume.html", "text/html", safe)
    assert result.text == "Jane Doe"

    too_deep = (
        "<!doctype html>"
        + "<div>" * (MAX_HTML_DEPTH + 1)
        + "Jane Doe"
        + "</div>" * (MAX_HTML_DEPTH + 1)
    ).encode()
    _assert_error(
        FILE_TOO_LARGE,
        lambda: default_extractors().extract("resume.html", "text/html", too_deep),
    )


def test_registry_can_be_extended_without_modifying_core() -> None:
    class JSONResumeExtractor:
        descriptor = FormatDescriptor(
            id="json-resume",
            label="JSON Resume",
            extensions=(".json",),
            mime_types=("application/json",),
            description="Test plugin.",
            limitations=("Test only.",),
        )

        def validate(self, source: object, context: object) -> None:
            context.check()  # type: ignore[attr-defined]

        def extract(self, source: object, context: object) -> ExtractResult:
            return ExtractResult("Jane Doe, Python engineer", metrics={"fields": 2})

    registry = ExtractorRegistry()
    registry.register(JSONResumeExtractor())
    descriptor, result = registry.extract("resume.json", "application/json", b"{}")
    assert descriptor.id == "json-resume"
    assert result.text == "Jane Doe, Python engineer"

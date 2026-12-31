from __future__ import annotations

import base64
import io
import multiprocessing
import zipfile
import zlib
from collections.abc import Iterable
from types import SimpleNamespace

import pytest
from docx import Document
from docx.opc.constants import RELATIONSHIP_TYPE
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from odf.opendocument import OpenDocumentText
from odf.table import Table, TableCell, TableRow
from odf.text import A, H, List, ListItem, P
from pypdf import PdfWriter
from pypdf.annotations import Link
from pypdf.generic import (
    ArrayObject,
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
    NumberObject,
)

from linearml_resume.extractors import (
    CORRUPT_FILE,
    ENCRYPTED_FILE,
    EXTRACTED_TEXT_TOO_LARGE,
    EXTRACTION_TIMEOUT,
    FILE_TOO_LARGE,
    INVALID_ENCODING,
    MAX_EXTRACTED_CHARACTERS,
    MAX_UPLOAD_BYTES,
    NO_TEXT,
    SPOOFED_FORMAT,
    UNSUPPORTED_FORMAT,
    ExtractionError,
    default_extractors,
)
from linearml_resume.extractors import pdf as pdf_module
from linearml_resume.extractors.office import DOCX_MEDIA_TYPE, ODT_MEDIA_TYPE
from linearml_resume.extractors.pdf import (
    MAX_PDF_CONTENT_STREAM_BYTES,
    MAX_PDF_FONT_MAP_BYTES,
    MAX_PDF_FORM_STREAM_BYTES,
    MAX_PDF_PAGES,
)


def _zip_bytes(entries: Iterable[tuple[str, bytes]], *, stored: set[str] | None = None) -> bytes:
    output = io.BytesIO()
    stored = stored or set()
    with zipfile.ZipFile(output, "w") as archive:
        for name, data in entries:
            compression = zipfile.ZIP_STORED if name in stored else zipfile.ZIP_DEFLATED
            archive.writestr(name, data, compress_type=compression)
    return output.getvalue()


def _pdf_bytes(*lines: str, ascii85_flate: bool = False) -> bytes:
    if not lines:
        lines = (
            "Zo\\353 Rivera",
            "Built resume parsing",
            "Skills | Python",
            "https://example.com/zoe",
        )
    content = ["BT /F1 12 Tf 72 720 Td"]
    for index, line in enumerate(lines):
        if index:
            content.append("0 -18 Td")
        content.append(f"({line}) Tj")
    content.append("ET")
    stream = " ".join(content).encode()
    filters = b""
    if ascii85_flate:
        # ReportLab wraps its compressed page text in PDF ASCII85 (no leading <~).
        stream = base64.a85encode(zlib.compress(stream), wrapcol=32) + b"~>"
        filters = b"/Filter [ /ASCII85Decode /FlateDecode ] "
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            b"/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>"
        ),
        b"<< " + filters + f"/Length {len(stream)} >>\nstream\n".encode() + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    ]
    output = io.BytesIO()
    output.write(b"%PDF-1.4\n")
    offsets = [0]
    for number, value in enumerate(objects, 1):
        offsets.append(output.tell())
        output.write(f"{number} 0 obj\n".encode())
        output.write(value)
        output.write(b"\nendobj\n")
    xref = output.tell()
    output.write(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets[1:]:
        output.write(f"{offset:010d} 00000 n \n".encode())
    output.write(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    )
    return output.getvalue()


def _compressed_pdf_bomb_bytes() -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(width=612, height=792)
    stream = DecodedStreamObject()
    stream.set_data(b"q\n" + b" " * (MAX_PDF_CONTENT_STREAM_BYTES + 1) + b"\nQ")
    page[NameObject("/Contents")] = writer._add_object(stream.flate_encode())
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def _compressed_pdf_resource_bomb_bytes(kind: str) -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(width=612, height=792)
    resources = DictionaryObject()
    if kind == "form":
        stream = DecodedStreamObject()
        stream.set_data(b"q\n" + b" " * (MAX_PDF_FORM_STREAM_BYTES + 1) + b"\nQ")
        stream.update(
            {
                NameObject("/Type"): NameObject("/XObject"),
                NameObject("/Subtype"): NameObject("/Form"),
                NameObject("/BBox"): ArrayObject(
                    [NumberObject(0), NumberObject(0), NumberObject(10), NumberObject(10)]
                ),
            }
        )
        resources[NameObject("/XObject")] = DictionaryObject(
            {NameObject("/Fm1"): writer._add_object(stream.flate_encode())}
        )
    else:
        font_map = DecodedStreamObject()
        font_map.set_data(b" " * (MAX_PDF_FONT_MAP_BYTES + 1))
        font = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
                NameObject("/ToUnicode"): writer._add_object(font_map.flate_encode()),
            }
        )
        resources[NameObject("/Font")] = DictionaryObject(
            {NameObject("/F1"): writer._add_object(font)}
        )
    page[NameObject("/Resources")] = resources
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def _docx_bytes() -> bytes:
    document = Document()
    document.add_heading("Zoë Rivera", level=1)
    document.add_paragraph("Built résumé intelligence", style="List Bullet")
    paragraph = document.add_paragraph()
    _add_hyperlink(paragraph, "Portfolio", "https://example.com/zoe")
    table = document.add_table(rows=1, cols=2)
    table.cell(0, 0).text = "Skills"
    table.cell(0, 1).text = "Python"
    document.sections[0].header.paragraphs[0].text = "zoe@example.com"
    output = io.BytesIO()
    document.save(output)
    return output.getvalue()


def _add_hyperlink(paragraph: object, label: str, url: str) -> None:
    relationship_id = paragraph.part.relate_to(  # type: ignore[attr-defined]
        url, RELATIONSHIP_TYPE.HYPERLINK, is_external=True
    )
    hyperlink = OxmlElement("w:hyperlink")
    hyperlink.set(qn("r:id"), relationship_id)
    run = OxmlElement("w:r")
    text = OxmlElement("w:t")
    text.text = label
    run.append(text)
    hyperlink.append(run)
    paragraph._p.append(hyperlink)  # type: ignore[attr-defined]


def _odt_bytes() -> bytes:
    document = OpenDocumentText()
    document.text.addElement(H(outlinelevel=1, text="Zoë Rivera"))
    document.text.addElement(P(text="Senior   résumé engineer"))
    items = List()
    item = ListItem()
    item.addElement(P(text="Built parser intelligence"))
    items.addElement(item)
    document.text.addElement(items)
    link_paragraph = P()
    link_paragraph.addElement(A(href="https://example.com/zoe", text="Portfolio"))
    document.text.addElement(link_paragraph)
    table = Table()
    row = TableRow()
    for value in ("Skills", "Python"):
        cell = TableCell()
        cell.addElement(P(text=value))
        row.addElement(cell)
    table.addElement(row)
    document.text.addElement(table)
    output = io.BytesIO()
    document.write(output)
    return output.getvalue()


@pytest.mark.parametrize(
    ("name", "media_type", "data", "expected"),
    [
        (
            "resume.TXT",
            "text/plain; charset=utf-8",
            "Zoë Rivera\n\n• Built résumé intelligence\nSkills\tPython".encode(),
            ("Zoë Rivera", "• Built résumé intelligence", "Skills\tPython"),
        ),
        (
            "resume.MARKDOWN",
            "text/markdown",
            (
                "# Zoë Rivera\n\n- Built résumé intelligence\n\n"
                "| Skills | Python |\n| --- | --- |\n\n"
                "[Portfolio](https://example.com/zoe)"
            ).encode(),
            ("Zoë Rivera", "• Built résumé intelligence", "Skills\tPython", "Portfolio"),
        ),
        (
            "resume.HTM",
            "text/html",
            (
                "<!doctype html><h1>Zoë Rivera</h1><ul><li>Built résumé intelligence</li></ul>"
                "<table><tr><th>Skills</th><td>Python</td></tr></table>"
                '<a href="https://example.com/zoe">Portfolio</a>'
            ).encode(),
            ("Zoë Rivera", "• Built résumé intelligence", "Skills\tPython", "Portfolio"),
        ),
        (
            "resume.RTF",
            "application/rtf",
            (
                r"{\rtf1\ansi\ansicpg1252\uc1 Zo\u235? Rivera\par "
                r"\bullet Built r\'e9sum\'e9 intelligence\par Skills\tab Python\par}"
            ).encode("latin-1"),
            ("Zoë Rivera", "• Built résumé intelligence", "Skills\tPython"),
        ),
        (
            "resume.DOCX",
            DOCX_MEDIA_TYPE,
            _docx_bytes(),
            (
                "Zoë Rivera",
                "• Built résumé intelligence",
                "Portfolio (https://example.com/zoe)",
                "Skills\tPython",
                "zoe@example.com",
            ),
        ),
        (
            "resume.ODT",
            ODT_MEDIA_TYPE,
            _odt_bytes(),
            (
                "Zoë Rivera",
                "Senior   résumé engineer",
                "• Built parser intelligence",
                "Portfolio (https://example.com/zoe)",
                "Skills\tPython",
            ),
        ),
        (
            "resume.PDF",
            "application/pdf",
            _pdf_bytes(),
            ("Zoë Rivera", "Built resume parsing", "Skills | Python", "https://example.com/zoe"),
        ),
    ],
)
def test_golden_formats(name: str, media_type: str, data: bytes, expected: tuple[str, ...]) -> None:
    descriptor, result = default_extractors().extract(name, media_type, data)
    assert descriptor.id
    for value in expected:
        assert value in result.text
    assert result.metrics["characters"] == len(result.text)
    assert result.metrics["words"] > 0


def test_descriptors_are_dynamic_complete_and_serializable() -> None:
    descriptors = default_extractors().descriptors()
    assert [descriptor.id for descriptor in descriptors] == [
        "docx",
        "html",
        "markdown",
        "odt",
        "pdf",
        "rtf",
        "txt",
    ]
    assert {extension for item in descriptors for extension in item.extensions} == {
        ".docx",
        ".htm",
        ".html",
        ".markdown",
        ".md",
        ".odt",
        ".pdf",
        ".rtf",
        ".txt",
    }
    for descriptor in descriptors:
        payload = descriptor.to_dict()
        assert payload["id"] == descriptor.id
        assert payload["maxBytes"] == MAX_UPLOAD_BYTES
        assert payload["mimeTypes"]
        assert payload["limitations"]


def test_extensionless_specific_media_type_and_mime_advisory() -> None:
    descriptor, result = default_extractors().extract(
        "resume", "application/pdf", _pdf_bytes("Jane Doe")
    )
    assert descriptor.id == "pdf"
    assert "Jane Doe" in result.text

    _, mismatched = default_extractors().extract("resume.pdf", "text/plain", _pdf_bytes("Jane Doe"))
    assert any("media type" in warning for warning in mismatched.warnings)


@pytest.mark.parametrize(
    ("name", "media_type", "data", "code"),
    [
        ("resume.txt", "text/plain", _pdf_bytes("Jane Doe"), SPOOFED_FORMAT),
        ("resume.pdf", "application/pdf", b"Jane Doe", SPOOFED_FORMAT),
        ("resume.rtf", "application/rtf", b"Jane Doe", SPOOFED_FORMAT),
        ("resume.html", "text/html", b"Jane Doe", SPOOFED_FORMAT),
        ("resume.doc", "application/msword", b"legacy", UNSUPPORTED_FORMAT),
        ("resume.txt", "text/plain", b"\xff\xfe", INVALID_ENCODING),
        ("resume.docx", DOCX_MEDIA_TYPE, b"PK\x03\x04broken", CORRUPT_FILE),
        ("resume.odt", ODT_MEDIA_TYPE, _docx_bytes(), SPOOFED_FORMAT),
        ("resume.docx", DOCX_MEDIA_TYPE, _odt_bytes(), SPOOFED_FORMAT),
        ("resume.rtf", "application/rtf", b"{\\rtf1 unbalanced", CORRUPT_FILE),
    ],
)
def test_spoofed_corrupt_unsupported_and_encoding_errors(
    name: str, media_type: str, data: bytes, code: str
) -> None:
    _assert_error(code, lambda: default_extractors().extract(name, media_type, data))


def test_encrypted_documents_are_rejected() -> None:
    encrypted_pdf = io.BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=612, height=792)
    writer.encrypt("secret")
    writer.write(encrypted_pdf)
    _assert_error(
        ENCRYPTED_FILE,
        lambda: default_extractors().extract(
            "resume.pdf", "application/pdf", encrypted_pdf.getvalue()
        ),
    )

    compound = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"encrypted"
    _assert_error(
        ENCRYPTED_FILE,
        lambda: default_extractors().extract("resume.docx", DOCX_MEDIA_TYPE, compound),
    )

    encrypted_odt = _zip_bytes(
        [
            ("mimetype", ODT_MEDIA_TYPE.encode()),
            ("content.xml", b"<office:document-content/>"),
            (
                "META-INF/manifest.xml",
                b"<manifest:manifest><manifest:encryption-data/></manifest:manifest>",
            ),
        ],
        stored={"mimetype"},
    )
    _assert_error(
        ENCRYPTED_FILE,
        lambda: default_extractors().extract("resume.odt", ODT_MEDIA_TYPE, encrypted_odt),
    )


@pytest.mark.parametrize("embedded_link", [False, True])
def test_no_text_pdf_reports_scan_guidance(embedded_link: bool) -> None:
    output = io.BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=612, height=792)
    if embedded_link:
        writer.add_annotation(
            page_number=0, annotation=Link(rect=(30, 30, 70, 50), url="https://example.com")
        )
    writer.write(output)
    with pytest.raises(ExtractionError) as raised:
        default_extractors().extract("resume.pdf", "application/pdf", output.getvalue())
    assert raised.value.code == NO_TEXT
    assert "image-only scan" in raised.value.message


def test_resource_limits_and_timeout() -> None:
    _assert_error(
        FILE_TOO_LARGE,
        lambda: default_extractors().extract(
            "resume.txt", "text/plain", b"x" * (MAX_UPLOAD_BYTES + 1)
        ),
    )
    _assert_error(
        EXTRACTED_TEXT_TOO_LARGE,
        lambda: default_extractors().extract(
            "resume.txt", "text/plain", b"x" * (MAX_EXTRACTED_CHARACTERS + 1)
        ),
    )
    _assert_error(
        EXTRACTION_TIMEOUT,
        lambda: default_extractors().extract(
            "resume.txt", "text/plain", b"Jane Doe", timeout_seconds=0
        ),
    )


def test_pdf_compressed_content_bomb_is_rejected_before_text_decoding() -> None:
    payload = _compressed_pdf_bomb_bytes()
    assert len(payload) < MAX_UPLOAD_BYTES
    # Darwin uses a lower soft page cap; bomb fixtures must exceed either limit.
    assert MAX_PDF_PAGES in {60, 100}
    _assert_error(
        FILE_TOO_LARGE,
        lambda: default_extractors().extract("resume.pdf", "application/pdf", payload),
    )


@pytest.mark.parametrize("ascii85_flate", [False, True])
def test_pdf_normal_extraction_reaps_child_process(ascii85_flate: bool) -> None:
    existing_children = {child.pid for child in multiprocessing.active_children()}
    descriptor, result = default_extractors().extract(
        "resume.pdf",
        "application/pdf",
        _pdf_bytes("Jane Doe", "Python engineer", ascii85_flate=ascii85_flate),
    )
    assert descriptor.id == "pdf"
    assert result.text == "Jane Doe\nPython engineer"
    assert result.metrics["decodedContentBytes"] == len(
        b"BT /F1 12 Tf 72 720 Td (Jane Doe) Tj 0 -18 Td (Python engineer) Tj ET"
    )
    assert {
        child.pid for child in multiprocessing.active_children() if child.is_alive()
    } <= existing_children


def test_darwin_pdf_worker_limit_allows_normal_spawn_rss(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    under_limit_kib = (pdf_module.MAX_PDF_WORKER_MEMORY_BYTES // 1024) - (16 * 1024)
    over_limit_kib = (pdf_module.MAX_PDF_WORKER_MEMORY_BYTES // 1024) + (16 * 1024)
    rss_kib = under_limit_kib
    monkeypatch.setattr(pdf_module, "sys", SimpleNamespace(platform="darwin"))
    monkeypatch.setattr(
        pdf_module.subprocess,
        "run",
        lambda *_args, **_kwargs: SimpleNamespace(stdout=str(rss_kib)),
    )

    assert pdf_module._pdf_worker_memory_exceeded(SimpleNamespace(pid=1234)) is False

    rss_kib = over_limit_kib
    assert pdf_module._pdf_worker_memory_exceeded(SimpleNamespace(pid=1234)) is True


def test_pdf_deadline_terminates_child_process() -> None:
    existing_children = {child.pid for child in multiprocessing.active_children()}
    _assert_error(
        EXTRACTION_TIMEOUT,
        lambda: default_extractors().extract(
            "resume.pdf",
            "application/pdf",
            _pdf_bytes("Jane Doe"),
            timeout_seconds=0.001,
        ),
    )
    assert {
        child.pid for child in multiprocessing.active_children() if child.is_alive()
    } <= existing_children


@pytest.mark.parametrize("kind", ["form", "font"])
def test_pdf_compressed_resource_bombs_are_bounded_in_terminated_child(kind: str) -> None:
    payload = _compressed_pdf_resource_bomb_bytes(kind)
    assert len(payload) < MAX_UPLOAD_BYTES
    existing_children = {child.pid for child in multiprocessing.active_children()}
    _assert_error(
        FILE_TOO_LARGE,
        lambda: default_extractors().extract("resume.pdf", "application/pdf", payload),
    )
    assert {
        child.pid for child in multiprocessing.active_children() if child.is_alive()
    } <= existing_children


def _assert_error(code: str, operation: object) -> None:
    with pytest.raises(ExtractionError) as raised:
        operation()  # type: ignore[operator]
    assert raised.value.code == code
    assert raised.value.message

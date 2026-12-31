from __future__ import annotations

import base64
import io
import zlib

import pytest
from docx import Document
from docx.oxml import OxmlElement
from odf.opendocument import OpenDocumentText
from odf.table import Table, TableCell, TableRow
from odf.text import List, ListItem, P, S
from pypdf import PdfWriter
from pypdf.generic import (
    ArrayObject,
    DecodedStreamObject,
    DictionaryObject,
    EncodedStreamObject,
    NameObject,
    NumberObject,
)

from linearml_resume.extractors import (
    CORRUPT_FILE,
    EXTRACTED_TEXT_TOO_LARGE,
    FILE_TOO_LARGE,
    MAX_EXTRACTED_CHARACTERS,
    MAX_UPLOAD_BYTES,
    UNSUPPORTED_FORMAT,
    ExtractionError,
    default_extractors,
)
from linearml_resume.extractors import pdf as pdf_module
from linearml_resume.extractors.office import DOCX_MEDIA_TYPE, ODT_MEDIA_TYPE
from linearml_resume.extractors.pdf import MAX_PDF_FONT_MAP_BYTES, MAX_PDF_FORM_STREAM_BYTES


def _assert_error(code: str, operation: object) -> None:
    with pytest.raises(ExtractionError) as raised:
        operation()  # type: ignore[operator]
    assert raised.value.code == code
    assert raised.value.message


def test_pdf_ascii85_preflight_bounds_both_decoding_steps() -> None:
    stream = EncodedStreamObject()
    stream[NameObject("/Filter")] = ArrayObject([NameObject("/A85"), NameObject("/Fl")])
    stream._data = base64.a85encode(zlib.compress(b"x" * 1024)) + b"~>"
    assert pdf_module._bounded_stream_size(stream, 1024, "too large") == 1024
    _assert_error(
        FILE_TOO_LARGE, lambda: pdf_module._bounded_stream_size(stream, 1023, "too large")
    )

    stream[NameObject("/Filter")] = NameObject("/ASCII85Decode")
    stream._data = b"zz~>"
    assert pdf_module._bounded_stream_size(stream, 8, "too large") == 8
    _assert_error(FILE_TOO_LARGE, lambda: pdf_module._bounded_stream_size(stream, 7, "too large"))


@pytest.mark.parametrize("data", [b"zz", b"!~>", b"!!z~>", b"uuuuu~>"])
def test_pdf_ascii85_bad_stream_is_corrupt(data: bytes) -> None:
    _assert_error(CORRUPT_FILE, lambda: pdf_module._bounded_ascii85_decode(data, 1024, "too large"))


def test_pdf_unhandled_filter_chain_is_not_a_size_error() -> None:
    stream = EncodedStreamObject()
    stream[NameObject("/Filter")] = ArrayObject(
        [NameObject("/FlateDecode"), NameObject("/ASCII85Decode")]
    )
    stream._data = b"example"
    _assert_error(
        UNSUPPORTED_FORMAT, lambda: pdf_module._bounded_stream_size(stream, 1024, "too large")
    )


@pytest.mark.parametrize("kind", ["form", "font"])
def test_pdf_inherited_parent_pages_resource_bomb_is_rejected_in_preflight(kind: str) -> None:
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
    # Place /Resources only on the ancestor /Pages node so /Page inherits it via /Parent.
    page.pop(NameObject("/Resources"), None)
    parent = page[NameObject("/Parent")].get_object()
    parent[NameObject("/Resources")] = writer._add_object(resources)
    output = io.BytesIO()
    writer.write(output)
    payload = output.getvalue()
    assert len(payload) < MAX_UPLOAD_BYTES
    _assert_error(
        FILE_TOO_LARGE,
        lambda: default_extractors().extract("resume.pdf", "application/pdf", payload),
    )


def test_odt_space_expansion_and_oversized_text_are_bounded() -> None:
    document = OpenDocumentText()
    paragraph = P()
    for _ in range((MAX_EXTRACTED_CHARACTERS // 1_000) + 50):
        paragraph.addElement(S(c=1_000))
    document.text.addElement(paragraph)
    output = io.BytesIO()
    document.write(output)
    _assert_error(
        EXTRACTED_TEXT_TOO_LARGE,
        lambda: default_extractors().extract("resume.odt", ODT_MEDIA_TYPE, output.getvalue()),
    )


def test_odt_nested_tables_are_not_reextracted_exponentially() -> None:
    document = OpenDocumentText()
    outer = Table()
    current = outer
    for depth in range(12):
        row = TableRow()
        cell = TableCell()
        cell.addElement(P(text=f"level-{depth:02d}"))
        nested = Table()
        cell.addElement(nested)
        row.addElement(cell)
        current.addElement(row)
        current = nested
    leaf_row = TableRow()
    leaf_cell = TableCell()
    leaf_cell.addElement(P(text="leaf-marker"))
    leaf_row.addElement(leaf_cell)
    current.addElement(leaf_row)
    document.text.addElement(outer)
    output = io.BytesIO()
    document.write(output)

    _, result = default_extractors().extract("resume.odt", ODT_MEDIA_TYPE, output.getvalue())
    assert result.text.count("leaf-marker") == 1
    for depth in range(12):
        assert result.text.count(f"level-{depth:02d}") == 1


def test_deeply_nested_odt_and_docx_raise_extraction_error_instead_of_recursion_error() -> None:
    odt_doc = OpenDocumentText()
    root_list = List()
    current_list = root_list
    for _ in range(80):
        item = ListItem()
        child_list = List()
        item.addElement(child_list)
        current_list.addElement(item)
        current_list = child_list
    leaf_item = ListItem()
    leaf_item.addElement(P(text="deep"))
    current_list.addElement(leaf_item)
    odt_doc.text.addElement(root_list)
    odt_out = io.BytesIO()
    odt_doc.write(odt_out)
    _assert_error(
        CORRUPT_FILE,
        lambda: default_extractors().extract("resume.odt", ODT_MEDIA_TYPE, odt_out.getvalue()),
    )

    docx_doc = Document()
    root_sdt = OxmlElement("w:sdt")
    cursor = root_sdt
    for _ in range(80):
        content = OxmlElement("w:sdtContent")
        inner = OxmlElement("w:sdt")
        content.append(inner)
        cursor.append(content)
        cursor = inner
    leaf_content = OxmlElement("w:sdtContent")
    leaf_p = OxmlElement("w:p")
    leaf_r = OxmlElement("w:r")
    leaf_t = OxmlElement("w:t")
    leaf_t.text = "deep"
    leaf_r.append(leaf_t)
    leaf_p.append(leaf_r)
    leaf_content.append(leaf_p)
    cursor.append(leaf_content)
    docx_doc.element.body.append(root_sdt)
    docx_out = io.BytesIO()
    docx_doc.save(docx_out)
    _assert_error(
        CORRUPT_FILE,
        lambda: default_extractors().extract("resume.docx", DOCX_MEDIA_TYPE, docx_out.getvalue()),
    )


def test_utf16_doctype_and_uppercase_xml_entries_are_rejected() -> None:
    import zipfile

    from linearml_resume.extractors.archive import reject_unsafe_xml

    utf16_xxe = (
        '<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE foo [<!ENTITY xxe "boom">]><a/>'
    ).encode("utf-16-le")
    _assert_error(CORRUPT_FILE, lambda: reject_unsafe_xml(utf16_xxe, "utf16"))

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "[Content_Types].xml",
            '<Types><Override ContentType="application/vnd.openxmlformats-officedocument.'
            'wordprocessingml.document.main+xml"/></Types>',
        )
        zf.writestr("word/document.xml", "<w:document/>")
        zf.writestr("word/CUSTOM.XML", b"\xff\xfe" + utf16_xxe)
    _assert_error(
        CORRUPT_FILE,
        lambda: default_extractors().extract("resume.docx", DOCX_MEDIA_TYPE, buf.getvalue()),
    )


def test_spoofed_header_zip_bomb_in_non_xml_entry_is_rejected() -> None:
    import struct
    import zipfile

    from linearml_resume.extractors.archive import (
        MAX_ARCHIVE_ENTRY_BYTES,
        SafeZipArchive,
    )
    from linearml_resume.extractors.office import ODT_MEDIA_TYPE
    from linearml_resume.extractors.types import FILE_TOO_LARGE

    # Build a DOCX/ODT containing a non-XML member whose real uncompressed size
    # exceeds MAX_ARCHIVE_ENTRY_BYTES while its ZIP header file_size is spoofed
    # below the limit (30 MiB < 40 MiB). open() allows it, and verify_all_entries()
    # hits MAX_ARCHIVE_ENTRY_BYTES before ZipExtFile reaches EOF/CRC -> FILE_TOO_LARGE.
    spoofed_size = 30 * 1024 * 1024
    raw_payload = b"A" * (MAX_ARCHIVE_ENTRY_BYTES + 1024)

    def patch_header_sizes(raw_zip: bytes, member_name: str) -> bytes:
        patched = bytearray(raw_zip)
        marker = member_name.encode("utf-8")
        pos = 0
        while True:
            idx = patched.find(marker, pos)
            if idx < 0:
                break
            if idx >= 30 and patched[idx - 30 : idx - 26] == b"PK\x03\x04":
                struct.pack_into("<I", patched, idx - 8, spoofed_size)
            if idx >= 46 and patched[idx - 46 : idx - 42] == b"PK\x01\x02":
                struct.pack_into("<I", patched, idx - 22, spoofed_size)
            pos = idx + len(marker)
        return bytes(patched)

    docx_buf = io.BytesIO()
    with zipfile.ZipFile(docx_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "[Content_Types].xml",
            '<Types><Override ContentType="application/vnd.openxmlformats-officedocument.'
            'wordprocessingml.document.main+xml"/></Types>',
        )
        zf.writestr("word/document.xml", "<w:document/>")
        zf.writestr("word/media/bomb.bin", raw_payload)
    spoofed_docx = patch_header_sizes(docx_buf.getvalue(), "word/media/bomb.bin")

    with SafeZipArchive.open(spoofed_docx, _NoopContext()) as archive:
        with pytest.raises(ExtractionError) as raised:
            archive.verify_all_entries()
        assert raised.value.code in {FILE_TOO_LARGE, CORRUPT_FILE}
    with pytest.raises(ExtractionError) as raised:
        default_extractors().extract("resume.docx", DOCX_MEDIA_TYPE, spoofed_docx)
    assert raised.value.code in {FILE_TOO_LARGE, CORRUPT_FILE}

    odt_buf = io.BytesIO()
    with zipfile.ZipFile(odt_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("mimetype", ODT_MEDIA_TYPE)
        zf.writestr("content.xml", "<office:document-content/>")
        zf.writestr("Pictures/bomb.bin", raw_payload)
    spoofed_odt = patch_header_sizes(odt_buf.getvalue(), "Pictures/bomb.bin")

    with SafeZipArchive.open(spoofed_odt, _NoopContext()) as archive:
        with pytest.raises(ExtractionError) as raised:
            archive.verify_all_entries()
        assert raised.value.code in {FILE_TOO_LARGE, CORRUPT_FILE}
    with pytest.raises(ExtractionError) as raised:
        default_extractors().extract("resume.odt", ODT_MEDIA_TYPE, spoofed_odt)
    assert raised.value.code in {FILE_TOO_LARGE, CORRUPT_FILE}


class _NoopContext:
    def check(self) -> None:
        return None

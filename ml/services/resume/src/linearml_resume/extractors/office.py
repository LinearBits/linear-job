from __future__ import annotations

import io
import xml.etree.ElementTree as std_et
import xml.sax
import zipfile
from collections.abc import Iterable, Iterator
from typing import Any
from xml.dom import Node

from docx import Document
from docx.opc.exceptions import PackageNotFoundError
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph
from lxml import etree as lxml_etree
from odf.namespaces import TABLENS, TEXTNS
from odf.opendocument import load as load_odf

from .archive import SafeZipArchive, reject_unsafe_xml
from .common import append_bounded, detect_signature, finalize_result
from .types import (
    CORRUPT_FILE,
    ENCRYPTED_FILE,
    SPOOFED_FORMAT,
    ExtractInput,
    ExtractionContextProtocol,
    ExtractionError,
    ExtractResult,
    FormatDescriptor,
)

DOCX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
ODT_MEDIA_TYPE = "application/vnd.oasis.opendocument.text"
MAX_XML_DEPTH = 64


class DOCXExtractor:
    descriptor = FormatDescriptor(
        id="docx",
        label="Word document",
        extensions=(".docx",),
        mime_types=(DOCX_MEDIA_TYPE,),
        description="Modern Microsoft Word document with paragraphs, lists, links, and tables.",
        limitations=(
            "Legacy .doc files must be converted to .docx first.",
            "Text inside drawings and images may not be available.",
            "Password-protected documents are rejected.",
        ),
    )

    def validate(self, source: ExtractInput, context: ExtractionContextProtocol) -> None:
        if detect_signature(source.data) == "compound":
            raise ExtractionError(
                ENCRYPTED_FILE,
                "encrypted or legacy Word containers are not supported; "
                "upload an unprotected .docx",
            )
        with SafeZipArchive.open(source.data, context) as archive:
            names = set(archive.names())
            if any(name.lower() in {"encryptioninfo", "encryptedpackage"} for name in names):
                raise ExtractionError(
                    ENCRYPTED_FILE, "password-protected DOCX files are not supported"
                )
            if archive.has("mimetype"):
                mimetype = archive.read("mimetype", limit=512).decode("ascii", "ignore").strip()
                if mimetype == ODT_MEDIA_TYPE:
                    raise ExtractionError(SPOOFED_FORMAT, "file content is ODT data, not DOCX")
            if not archive.has("[Content_Types].xml") or not archive.has("word/document.xml"):
                raise ExtractionError(SPOOFED_FORMAT, "ZIP container is not a DOCX document")
            content_types = archive.read("[Content_Types].xml", limit=2 * 1024 * 1024)
            reject_unsafe_xml(content_types, "DOCX content types")
            if b"wordprocessingml.document.main+xml" not in content_types:
                raise ExtractionError(SPOOFED_FORMAT, "ZIP container is not a Word document")
            archive.verify_all_entries()
            xml_names = {n for n in names if n.lower().endswith((".xml", ".rels"))}
            try:
                ct_root = std_et.fromstring(content_types)
                for elem in ct_root.iter():
                    if not elem.tag.endswith("Override"):
                        continue
                    ct = (elem.attrib.get("ContentType") or "").lower()
                    part = (elem.attrib.get("PartName") or "").lstrip("/")
                    if part in names and (
                        ct.endswith("+xml") or ct in {"text/xml", "application/xml"}
                    ):
                        xml_names.add(part)
            except std_et.ParseError as exc:
                raise ExtractionError(CORRUPT_FILE, "DOCX content types XML is corrupt") from exc
            for name in sorted(xml_names):
                reject_unsafe_xml(archive.read(name), f"DOCX entry {name}")

    def extract(self, source: ExtractInput, context: ExtractionContextProtocol) -> ExtractResult:
        try:
            document = Document(io.BytesIO(source.data))
            context.check()
        except ExtractionError:
            raise
        except RecursionError as exc:
            raise ExtractionError(CORRUPT_FILE, "DOCX structure is too deeply nested") from exc
        except (
            PackageNotFoundError,
            lxml_etree.LxmlError,
            KeyError,
            OSError,
            TypeError,
            ValueError,
        ) as exc:
            raise ExtractionError(CORRUPT_FILE, "DOCX structure is corrupt") from exc

        parts: list[str] = []
        character_count = 0
        paragraph_count = 0
        table_count = 0

        def collect(items: Iterable[Paragraph | Table]) -> None:
            nonlocal character_count, paragraph_count, table_count
            for item in items:
                context.check()
                if isinstance(item, Paragraph):
                    value = _docx_paragraph_text(item)
                    if value:
                        paragraph_count += 1
                        character_count = append_bounded(parts, value, character_count)
                    elif parts and parts[-1]:
                        parts.append("")
                else:
                    table_count += 1
                    for value in _docx_table_rows(item, context):
                        character_count = append_bounded(parts, value, character_count)

        try:
            collect(_docx_story_items(document, "header"))
            collect(_docx_blocks(document, document.element.body))
            collect(_docx_story_items(document, "footer"))
            context.check()
        except ExtractionError:
            raise
        except RecursionError as exc:
            raise ExtractionError(CORRUPT_FILE, "DOCX structure is too deeply nested") from exc
        except (AttributeError, KeyError, TypeError, ValueError) as exc:
            raise ExtractionError(CORRUPT_FILE, "DOCX content is malformed") from exc
        return finalize_result(
            "\n".join(parts),
            metrics={"paragraphs": paragraph_count, "tables": table_count},
        )


class ODTExtractor:
    descriptor = FormatDescriptor(
        id="odt",
        label="OpenDocument text",
        extensions=(".odt",),
        mime_types=(ODT_MEDIA_TYPE,),
        description="OpenDocument text with paragraphs, lists, links, and tables.",
        limitations=(
            "Text inside drawings and images may not be available.",
            "Password-protected documents are rejected.",
            "Tracked changes may be flattened into visible text.",
        ),
    )

    def validate(self, source: ExtractInput, context: ExtractionContextProtocol) -> None:
        with SafeZipArchive.open(source.data, context) as archive:
            if not archive.has("mimetype") or not archive.has("content.xml"):
                raise ExtractionError(SPOOFED_FORMAT, "ZIP container is not an ODT document")
            try:
                mimetype = archive.read("mimetype", limit=512).decode("ascii").strip()
            except UnicodeDecodeError as exc:
                raise ExtractionError(CORRUPT_FILE, "ODT mimetype is invalid") from exc
            if mimetype != ODT_MEDIA_TYPE:
                raise ExtractionError(SPOOFED_FORMAT, "ZIP container is not an ODT document")
            names = set(archive.names())
            if "META-INF/manifest.xml" in names:
                manifest = archive.read("META-INF/manifest.xml", limit=2 * 1024 * 1024)
                reject_unsafe_xml(manifest, "ODT manifest")
                if b"encryption-data" in manifest.lower():
                    raise ExtractionError(
                        ENCRYPTED_FILE, "password-protected ODT files are not supported"
                    )
            archive.verify_all_entries()
            for name in names:
                if name.lower().endswith(".xml"):
                    reject_unsafe_xml(archive.read(name), f"ODT entry {name}")

    def extract(self, source: ExtractInput, context: ExtractionContextProtocol) -> ExtractResult:
        try:
            document = load_odf(io.BytesIO(source.data))
            context.check()
            root = document.text
            if root is None:
                raise ExtractionError(CORRUPT_FILE, "ODT document has no text body")
            state = _ODTAccumulator()
            _render_odt_blocks(root, state, context, depth=0)
            context.check()
        except ExtractionError:
            raise
        except RecursionError as exc:
            raise ExtractionError(CORRUPT_FILE, "ODT structure is too deeply nested") from exc
        except (
            xml.sax.SAXException,
            zipfile.BadZipFile,
            KeyError,
            OSError,
            TypeError,
            ValueError,
            AttributeError,
        ) as exc:
            raise ExtractionError(CORRUPT_FILE, "ODT structure is corrupt") from exc
        return finalize_result("\n\n".join(state.parts), metrics=state.metrics)


def _docx_story_items(document: object, kind: str) -> Iterator[Paragraph | Table]:
    seen_parts: set[object] = set()
    for section in document.sections:  # type: ignore[attr-defined]
        story_names = [kind]
        if section.different_first_page_header_footer:
            story_names.insert(0, f"first_page_{kind}")
        if document.settings.odd_and_even_pages_header_footer:  # type: ignore[attr-defined]
            story_names.append(f"even_page_{kind}")
        for name in story_names:
            story = getattr(section, name)
            if story.is_linked_to_previous or story.part in seen_parts:
                continue
            seen_parts.add(story.part)
            yield from _docx_blocks(story, story._element)


_MC_NS = "http://schemas.openxmlformats.org/markup-compatibility/2006"
_MC_ALT = f"{{{_MC_NS}}}AlternateContent"
_MC_CHOICE = f"{{{_MC_NS}}}Choice"
_MC_FALLBACK = f"{{{_MC_NS}}}Fallback"
_TXBX_CONTENT = qn("w:txbxContent")
_DOCX_CONTENT_WRAPPERS = {qn(f"w:{tag}") for tag in ("sdt", "sdtContent", "customXml", "ins")}
_DOCX_DRAWING_WRAPPERS = {qn(f"w:{tag}") for tag in ("drawing", "pict")} | {
    _TXBX_CONTENT,
    "{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}inline",
    "{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}anchor",
    "{http://schemas.openxmlformats.org/drawingml/2006/main}graphic",
    "{http://schemas.openxmlformats.org/drawingml/2006/main}graphicData",
    "{http://schemas.microsoft.com/office/word/2010/wordprocessingShape}wsp",
    "{http://schemas.microsoft.com/office/word/2010/wordprocessingShape}txbx",
    "{urn:schemas-microsoft-com:vml}group",
    "{urn:schemas-microsoft-com:vml}shape",
    "{urn:schemas-microsoft-com:vml}rect",
    "{urn:schemas-microsoft-com:vml}roundrect",
    "{urn:schemas-microsoft-com:vml}textbox",
}


def _pick_mc_branch(alt_content: object) -> object | None:
    fallback = None
    for child in alt_content.iterchildren():  # type: ignore[attr-defined]
        if child.tag == _MC_CHOICE:
            return child
        if child.tag == _MC_FALLBACK and fallback is None:
            fallback = child
    return fallback


def _docx_content_children(element: object, *, depth: int = 0) -> Iterator:
    if depth > MAX_XML_DEPTH:
        raise ExtractionError(CORRUPT_FILE, "DOCX structure is too deeply nested")
    for child in element.iterchildren():  # type: ignore[attr-defined]
        if child.tag == _MC_ALT:
            branch = _pick_mc_branch(child)
            if branch is not None:
                yield from _docx_content_children(branch, depth=depth + 1)
        elif child.tag in _DOCX_CONTENT_WRAPPERS or child.tag in _DOCX_DRAWING_WRAPPERS:
            yield from _docx_content_children(child, depth=depth + 1)
        else:
            yield child


def _docx_blocks(container: Any, element: object, *, depth: int = 0) -> Iterator[Paragraph | Table]:
    if depth > MAX_XML_DEPTH:
        raise ExtractionError(CORRUPT_FILE, "DOCX structure is too deeply nested")
    for child in _docx_content_children(element, depth=depth):
        if child.tag == qn("w:p"):
            yield Paragraph(child, container)
        elif child.tag == qn("w:tbl"):
            yield Table(child, container)


def _docx_paragraph_text(paragraph: Paragraph, *, depth: int = 0) -> str:
    fragments: list[str] = []
    for child in _docx_content_children(paragraph._p, depth=depth):
        if child.tag == qn("w:r"):
            text = _docx_run_text(child, paragraph.part, depth=depth + 1)
            if text:
                if (
                    fragments
                    and text.startswith("\n")
                    and not fragments[-1].endswith(("\n", " ", "\t"))
                ):
                    fragments.append(" ")
                fragments.append(text)
        elif child.tag == qn("w:hyperlink"):
            label = "".join(
                _docx_run_text(run, paragraph.part, depth=depth + 1)
                for run in child
                if run.tag == qn("w:r")
            ).strip()
            relationship_id = child.get(qn("r:id"))
            url = ""
            if relationship_id and relationship_id in paragraph.part.rels:
                url = str(paragraph.part.rels[relationship_id].target_ref).strip()
            if label and url and label != url:
                fragments.append(f"{label} ({url})")
            else:
                fragments.append(label or url)
    value = "".join(fragments).strip()
    style_name = (paragraph.style.name or "").lower() if paragraph.style is not None else ""
    paragraph_properties = paragraph._p.pPr
    is_list = (
        paragraph_properties is not None and paragraph_properties.numPr is not None
    ) or "list" in style_name
    if value and is_list and not value.startswith(("•", "-", "*")):
        value = f"• {value}"
    return value


def _docx_txbx_lines(txbx: object, container: Any, *, depth: int = 0) -> list[str]:
    if depth > MAX_XML_DEPTH:
        raise ExtractionError(CORRUPT_FILE, "DOCX textbox structure is too deeply nested")
    lines: list[str] = []
    for item in _docx_blocks(container, txbx, depth=depth):
        if isinstance(item, Paragraph):
            text = _docx_paragraph_text(item, depth=depth + 1)
            if text:
                lines.append(text)
        else:
            lines.extend(_docx_table_rows(item, None, depth=depth + 1))
    return lines


def _docx_run_text(run: object, container: Any = None, *, depth: int = 0) -> str:
    if depth > MAX_XML_DEPTH:
        raise ExtractionError(CORRUPT_FILE, "DOCX structure is too deeply nested")
    parts: list[str] = []
    for node in run.iterchildren():  # type: ignore[attr-defined]
        tag = node.tag
        if tag == qn("w:rPr"):
            continue
        if tag == _MC_ALT:
            branch = _pick_mc_branch(node)
            if branch is not None:
                text = _docx_run_text(branch, container, depth=depth + 1)
                if text:
                    parts.append(text)
        elif tag == _TXBX_CONTENT:
            lines = _docx_txbx_lines(node, container, depth=depth + 1)
            if lines:
                block = "\n".join(lines)
                if parts and not parts[-1].endswith(("\n", " ", "\t")):
                    parts.append("\n")
                parts.append(block)
        elif tag == qn("w:t") and node.text:
            parts.append(node.text)
        elif tag == qn("w:tab"):
            parts.append("\t")
        elif tag in (qn("w:br"), qn("w:cr")):
            parts.append("\n")
        else:
            nested = _docx_run_text(node, container, depth=depth + 1)
            if nested:
                if (
                    parts
                    and tag in _DOCX_DRAWING_WRAPPERS
                    and not parts[-1].endswith(("\n", " ", "\t"))
                    and not nested.startswith(("\n", " ", "\t"))
                ):
                    parts.append("\n")
                parts.append(nested)
    return "".join(parts)


def _docx_table_rows(
    table: Table, context: ExtractionContextProtocol | None, *, depth: int = 0
) -> Iterator[str]:
    if depth > MAX_XML_DEPTH:
        raise ExtractionError(CORRUPT_FILE, "DOCX tables are too deeply nested")
    seen_cells: set[object] = set()
    for row in table.rows:
        if context is not None:
            context.check()
        values = []
        for cell in row.cells:
            if cell._tc in seen_cells:
                continue
            seen_cells.add(cell._tc)
            value = _docx_cell_text(cell, context, depth=depth + 1)
            if value:
                values.append(value)
        if values:
            yield "\t".join(values)


def _docx_cell_text(
    cell: object, context: ExtractionContextProtocol | None, *, depth: int = 0
) -> str:
    if depth > MAX_XML_DEPTH:
        raise ExtractionError(CORRUPT_FILE, "DOCX tables are too deeply nested")
    values = []
    for item in _docx_blocks(cell, cell._tc, depth=depth):  # type: ignore[attr-defined]
        if isinstance(item, Paragraph):
            values.append(_docx_paragraph_text(item, depth=depth + 1))
        else:
            values.extend(_docx_table_rows(item, context, depth=depth + 1))
    return " / ".join(value for value in values if value)


class _ODTAccumulator:
    __slots__ = ("character_count", "metrics", "parts")

    def __init__(self) -> None:
        self.parts: list[str] = []
        self.character_count = 0
        self.metrics: dict[str, int] = {"paragraphs": 0, "tables": 0}

    def add_part(self, value: str) -> None:
        self.character_count = append_bounded(self.parts, value, self.character_count)


_ODT_TABLE_ROW_GROUPS = frozenset({"table-header-rows", "table-rows", "table-row-group"})


def _odt_local_name(node: object) -> str:
    qname = getattr(node, "qname", None)
    return qname[1] if isinstance(qname, tuple) and len(qname) == 2 else ""


def _odt_inline_into(
    node: object,
    out: list[str],
    count: int,
    context: ExtractionContextProtocol,
    *,
    depth: int,
) -> int:
    context.check()
    if depth > MAX_XML_DEPTH:
        raise ExtractionError(CORRUPT_FILE, "ODT structure is too deeply nested")
    if getattr(node, "nodeType", None) == Node.TEXT_NODE:
        return append_bounded(out, str(getattr(node, "data", "")), count)
    local = _odt_local_name(node)
    if local == "s":
        try:
            spaces = int(node.getAttribute("c") or 1)  # type: ignore[attr-defined]
        except (TypeError, ValueError):
            spaces = 1
        return append_bounded(out, " " * min(max(1, spaces), 1_000), count)
    if local == "tab":
        return append_bounded(out, "\t", count)
    if local == "line-break":
        return append_bounded(out, "\n", count)
    if local == "a":
        link_parts: list[str] = []
        link_count = count
        for child in getattr(node, "childNodes", ()):
            link_count = _odt_inline_into(child, link_parts, link_count, context, depth=depth + 1)
        url = str(node.getAttribute("href") or "").strip()  # type: ignore[attr-defined]
        label = "".join(link_parts).strip()
        formatted = f"{label} ({url})" if label and url and label != url else (label or url)
        return append_bounded(out, formatted, count) if formatted else count
    for child in getattr(node, "childNodes", ()):
        count = _odt_inline_into(child, out, count, context, depth=depth + 1)
    return count


def _odt_inline(
    node: object,
    context: ExtractionContextProtocol,
    *,
    base_chars: int = 0,
    depth: int = 0,
) -> str:
    fragments: list[str] = []
    _odt_inline_into(node, fragments, base_chars, context, depth=depth)
    return "".join(fragments)


def _render_odt_blocks(
    node: object,
    state: _ODTAccumulator,
    context: ExtractionContextProtocol,
    *,
    depth: int = 0,
) -> None:
    if depth > MAX_XML_DEPTH:
        raise ExtractionError(CORRUPT_FILE, "ODT structure is too deeply nested")
    for child in getattr(node, "childNodes", ()):
        context.check()
        local = _odt_local_name(child)
        namespace = getattr(child, "qname", (None, None))[0]
        if namespace == TEXTNS and local in ("p", "h"):
            value = _odt_inline(
                child, context, base_chars=state.character_count, depth=depth + 1
            ).strip()
            if value:
                state.add_part(value)
                state.metrics["paragraphs"] += 1
        elif namespace == TEXTNS and local == "list":
            _render_odt_list(child, state, context, depth=depth + 1)
        elif namespace == TABLENS and local == "table":
            state.metrics["tables"] += 1
            _render_odt_table(child, state, context, depth=depth + 1)
        else:
            _render_odt_blocks(child, state, context, depth=depth + 1)


def _render_odt_list(
    node: object,
    state: _ODTAccumulator,
    context: ExtractionContextProtocol,
    *,
    depth: int = 0,
) -> None:
    if depth > MAX_XML_DEPTH:
        raise ExtractionError(CORRUPT_FILE, "ODT structure is too deeply nested")
    for item in getattr(node, "childNodes", ()):
        context.check()
        if _odt_local_name(item) != "list-item":
            continue
        values: list[str] = []
        running_chars = state.character_count
        for child in getattr(item, "childNodes", ()):
            if _odt_local_name(child) in ("p", "h"):
                piece = _odt_inline(
                    child, context, base_chars=running_chars, depth=depth + 1
                ).strip()
                if piece:
                    running_chars = append_bounded(values, piece, running_chars)
        value = " ".join(values)
        if value:
            state.add_part(f"• {value}")
            state.metrics["paragraphs"] += 1
        for child in getattr(item, "childNodes", ()):
            if _odt_local_name(child) == "list":
                _render_odt_list(child, state, context, depth=depth + 1)


def _render_odt_table(
    node: object,
    state: _ODTAccumulator,
    context: ExtractionContextProtocol,
    *,
    depth: int = 0,
) -> None:
    for row_text in _odt_table_rows(node, state, context, depth=depth):
        state.add_part(row_text)


def _odt_table_own_rows(
    node: object,
    context: ExtractionContextProtocol,
    *,
    depth: int,
) -> Iterator[object]:
    if depth > MAX_XML_DEPTH:
        raise ExtractionError(CORRUPT_FILE, "ODT tables are too deeply nested")
    for child in getattr(node, "childNodes", ()):
        context.check()
        qname = getattr(child, "qname", None)
        if qname == (TABLENS, "table-row"):
            yield child
        elif qname == (TABLENS, "table"):
            # Nested tables belong to their enclosing cell, never to an outer table traversal.
            continue
        elif isinstance(qname, tuple) and qname[0] == TABLENS and qname[1] in _ODT_TABLE_ROW_GROUPS:
            yield from _odt_table_own_rows(child, context, depth=depth + 1)


def _odt_cell_values(
    node: object,
    state: _ODTAccumulator,
    context: ExtractionContextProtocol,
    values: list[str],
    running_chars: int,
    *,
    depth: int,
) -> int:
    if depth > MAX_XML_DEPTH:
        raise ExtractionError(CORRUPT_FILE, "ODT tables are too deeply nested")
    for child in getattr(node, "childNodes", ()):
        context.check()
        qname = getattr(child, "qname", None)
        if qname in ((TEXTNS, "p"), (TEXTNS, "h")):
            piece = _odt_inline(child, context, base_chars=running_chars, depth=depth + 1).strip()
            if piece:
                running_chars = append_bounded(values, piece, running_chars)
        elif qname == (TABLENS, "table"):
            state.metrics["tables"] += 1
            for nested_row in _odt_table_rows(
                child, state, context, base_chars=running_chars, depth=depth + 1
            ):
                running_chars = append_bounded(values, nested_row, running_chars)
        else:
            running_chars = _odt_cell_values(
                child, state, context, values, running_chars, depth=depth + 1
            )
    return running_chars


def _odt_table_rows(
    node: object,
    state: _ODTAccumulator,
    context: ExtractionContextProtocol,
    *,
    base_chars: int | None = None,
    depth: int = 0,
) -> Iterator[str]:
    if depth > MAX_XML_DEPTH:
        raise ExtractionError(CORRUPT_FILE, "ODT tables are too deeply nested")
    for row in _odt_table_own_rows(node, context, depth=depth):
        context.check()
        cells: list[str] = []
        row_chars = state.character_count if base_chars is None else base_chars
        for cell in getattr(row, "childNodes", ()):
            if getattr(cell, "qname", None) != (TABLENS, "table-cell"):
                continue
            values: list[str] = []
            row_chars = _odt_cell_values(cell, state, context, values, row_chars, depth=depth + 1)
            cell_text = " / ".join(values)
            if cell_text:
                cells.append(cell_text)
        value = "\t".join(cells)
        if value:
            yield value

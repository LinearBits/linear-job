from __future__ import annotations

import re
from urllib.parse import urlparse

from bs4 import BeautifulSoup, Comment, Doctype, NavigableString, Tag
from markdown_it import MarkdownIt
from striprtf.striprtf import rtf_to_text

from .common import (
    decode_utf8,
    detect_signature,
    finalize_result,
)
from .types import (
    CORRUPT_FILE,
    EXTRACTED_TEXT_TOO_LARGE,
    FILE_TOO_LARGE,
    MAX_EXTRACTED_CHARACTERS,
    SPOOFED_FORMAT,
    ExtractInput,
    ExtractionContextProtocol,
    ExtractionError,
    ExtractResult,
    FormatDescriptor,
)

MAX_HTML_NODES = 100_000
MAX_HTML_DEPTH = 128
MAX_RTF_DEPTH = 256

_IGNORED_HTML_TAGS = frozenset(
    ("script", "style", "template", "noscript", "svg", "canvas", "iframe", "object")
)
_BLOCK_HTML_TAGS = frozenset(
    (
        "address",
        "article",
        "aside",
        "blockquote",
        "body",
        "dd",
        "details",
        "div",
        "dl",
        "dt",
        "figcaption",
        "figure",
        "footer",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "header",
        "hr",
        "main",
        "nav",
        "p",
        "section",
        "summary",
    )
)
_HTML_STYLE_HIDDEN = re.compile(
    r"(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)(?:\s*!important)?\s*(?:;|$)",
    re.IGNORECASE,
)
_HTML_MARKUP = re.compile(
    r"<\s*(?:!doctype\s+html\b|[a-z][a-z0-9:-]*(?:\s|/?>))",
    re.IGNORECASE,
)
_RTF_HEADER = re.compile(r"^\s*\{\\rtf(?:1)?\b", re.IGNORECASE)
_RTF_HYPERLINK = re.compile(r"HYPERLINK\s+(?:\\l\s+)?[\"']([^\"']+)[\"']", re.IGNORECASE)


class TextExtractor:
    descriptor = FormatDescriptor(
        id="txt",
        label="Plain text",
        extensions=(".txt",),
        mime_types=("text/plain",),
        description="UTF-8 plain text with original line and tab structure.",
        limitations=("Formatting beyond line breaks and tabs is not represented.",),
    )

    def validate(self, source: ExtractInput, context: ExtractionContextProtocol) -> None:
        context.check()
        decode_utf8(source.data)

    def extract(self, source: ExtractInput, context: ExtractionContextProtocol) -> ExtractResult:
        context.check()
        return finalize_result(
            decode_utf8(source.data), metrics={"lines": _line_count(source.data)}
        )


class MarkdownExtractor:
    descriptor = FormatDescriptor(
        id="markdown",
        label="Markdown",
        extensions=(".md", ".markdown"),
        mime_types=("text/markdown", "text/x-markdown"),
        description="Markdown text with headings, lists, links, and tables flattened for parsing.",
        limitations=("Embedded images are represented only by their alternative text.",),
    )

    def __init__(self) -> None:
        self._parser = MarkdownIt("commonmark", {"html": True, "linkify": False}).enable("table")

    def validate(self, source: ExtractInput, context: ExtractionContextProtocol) -> None:
        context.check()
        decode_utf8(source.data, allowed_signatures=("html",))

    def extract(self, source: ExtractInput, context: ExtractionContextProtocol) -> ExtractResult:
        markdown = decode_utf8(source.data, allowed_signatures=("html",))
        try:
            html = self._parser.render(markdown)
            text, metrics = _html_to_text(html, context)
        except ExtractionError:
            raise
        except RecursionError as exc:
            raise ExtractionError(FILE_TOO_LARGE, "HTML nesting exceeds the safe limit") from exc
        except (KeyError, TypeError, ValueError) as exc:
            raise ExtractionError(CORRUPT_FILE, "Markdown content could not be parsed") from exc
        metrics["sourceLines"] = len(markdown.splitlines())
        return finalize_result(text, metrics=metrics)


class HTMLExtractor:
    descriptor = FormatDescriptor(
        id="html",
        label="HTML",
        extensions=(".html", ".htm"),
        mime_types=("text/html", "application/xhtml+xml"),
        description="HTML document or fragment with visible lists, links, and tables.",
        limitations=(
            "Scripts, styles, hidden content, and embedded media are ignored.",
            "Only text already present in the uploaded HTML is extracted.",
        ),
    )

    def validate(self, source: ExtractInput, context: ExtractionContextProtocol) -> None:
        context.check()
        value = decode_utf8(source.data, allowed_signatures=("html",))
        if detect_signature(source.data) != "html" and not _HTML_MARKUP.search(value[:8192]):
            raise ExtractionError(SPOOFED_FORMAT, "file content is not an HTML document")

    def extract(self, source: ExtractInput, context: ExtractionContextProtocol) -> ExtractResult:
        html = decode_utf8(source.data, allowed_signatures=("html",))
        try:
            text, metrics = _html_to_text(html, context)
        except ExtractionError:
            raise
        except RecursionError as exc:
            raise ExtractionError(FILE_TOO_LARGE, "HTML nesting exceeds the safe limit") from exc
        except (TypeError, ValueError) as exc:
            raise ExtractionError(CORRUPT_FILE, "HTML content could not be parsed") from exc
        return finalize_result(text, metrics=metrics)


class RTFExtractor:
    descriptor = FormatDescriptor(
        id="rtf",
        label="Rich Text Format",
        extensions=(".rtf",),
        mime_types=("application/rtf", "text/rtf"),
        description="Rich Text Format with Unicode text, lists, tabs, and hyperlinks.",
        limitations=(
            "Text embedded in drawings or objects is ignored.",
            "Highly customized list symbols may be simplified.",
        ),
    )

    def validate(self, source: ExtractInput, context: ExtractionContextProtocol) -> None:
        context.check()
        if detect_signature(source.data) != "rtf":
            raise ExtractionError(SPOOFED_FORMAT, "file content is not an RTF document")
        try:
            raw = source.data.decode("latin-1")
        except UnicodeDecodeError as exc:
            raise ExtractionError(CORRUPT_FILE, "RTF encoding is invalid") from exc
        _validate_rtf_structure(raw, context)

    def extract(self, source: ExtractInput, context: ExtractionContextProtocol) -> ExtractResult:
        raw = source.data.decode("latin-1")
        try:
            text = rtf_to_text(raw, errors="strict")
        except (IndexError, KeyError, TypeError, UnicodeError, ValueError) as exc:
            raise ExtractionError(CORRUPT_FILE, "RTF content could not be parsed") from exc
        text = re.sub(r"(?m)^([•◦▪])(?=\S)", r"\1 ", text)
        if len(text) > MAX_EXTRACTED_CHARACTERS:
            raise ExtractionError(
                EXTRACTED_TEXT_TOO_LARGE,
                f"extracted document text exceeds {MAX_EXTRACTED_CHARACTERS} characters",
            )
        unique_links = list(
            dict.fromkeys(match.strip() for match in _RTF_HYPERLINK.findall(raw) if match.strip())
        )
        parts = [text]
        total_chars = len(text)
        for index, link in enumerate(unique_links):
            if index % 256 == 0:
                context.check()
            if link in text:
                continue
            total_chars += len(link) + 1
            if total_chars > MAX_EXTRACTED_CHARACTERS:
                raise ExtractionError(
                    EXTRACTED_TEXT_TOO_LARGE,
                    f"extracted document text exceeds {MAX_EXTRACTED_CHARACTERS} characters",
                )
            parts.append(link)
        text = "\n".join(parts)
        context.check()
        return finalize_result(
            text,
            metrics={"lines": len(text.splitlines()), "links": len(unique_links)},
        )


def _line_count(data: bytes) -> int:
    return max(1, data.count(b"\n") + 1) if data else 0


def _validate_rtf_structure(value: str, context: ExtractionContextProtocol) -> None:
    if not _RTF_HEADER.match(value):
        raise ExtractionError(SPOOFED_FORMAT, "file content is not an RTF document")
    depth = 0
    escaped = False
    for index, character in enumerate(value):
        if index % 4096 == 0:
            context.check()
        if escaped:
            escaped = False
            continue
        if character == "\\":
            escaped = True
        elif character == "{":
            depth += 1
            if depth > MAX_RTF_DEPTH:
                raise ExtractionError(FILE_TOO_LARGE, "RTF nesting exceeds the safe limit")
        elif character == "}":
            depth -= 1
            if depth < 0:
                raise ExtractionError(CORRUPT_FILE, "RTF groups are unbalanced")
    if depth != 0:
        raise ExtractionError(CORRUPT_FILE, "RTF groups are unbalanced")


def _html_to_text(value: str, context: ExtractionContextProtocol) -> tuple[str, dict[str, int]]:
    soup = BeautifulSoup(value, "lxml")
    node_count = 0
    max_depth = 0
    stack: list[tuple[object, int]] = [(soup, 0)]
    while stack:
        node, depth = stack.pop()
        node_count += 1
        max_depth = max(max_depth, depth)
        if node_count > MAX_HTML_NODES or max_depth > MAX_HTML_DEPTH:
            raise ExtractionError(FILE_TOO_LARGE, "HTML structure exceeds the safe limit")
        if node_count % 2048 == 0:
            context.check()
        stack.extend((child, depth + 1) for child in getattr(node, "contents", ()))
    text = _render_html_node(soup)
    metrics = {
        "elements": len(soup.find_all(True)),
        "links": len(soup.find_all("a")),
        "tables": len(soup.find_all("table")),
    }
    context.check()
    return text, metrics


def _render_html_node(node: object) -> str:
    if isinstance(node, Comment | Doctype):
        return ""
    if isinstance(node, NavigableString):
        return str(node)
    if not isinstance(node, Tag) and not isinstance(node, BeautifulSoup):
        return ""
    if isinstance(node, Tag):
        name = node.name.lower()
        if name in _IGNORED_HTML_TAGS or _html_hidden(node):
            return ""
        if name == "br":
            return "\n"
        if name == "table":
            rows = []
            for row in node.find_all("tr"):
                if row.find_parent("table") is not node:
                    continue
                cells = [
                    _clean_html_inline(_render_children(cell))
                    for cell in row.find_all(("th", "td"), recursive=False)
                    if not _html_hidden(cell)
                ]
                if any(cells):
                    rows.append("\t".join(cell for cell in cells if cell))
            return "\n" + "\n".join(rows) + "\n"
        value = _render_children(node)
        if name == "a":
            label = _clean_html_inline(value)
            href = _safe_href(str(node.get("href") or ""))
            if label and href and label != href:
                return f"{label} ({href})"
            return label or href
        if name == "li":
            value = _clean_html_inline(value)
            return f"\n• {value}\n" if value else ""
        if name in _BLOCK_HTML_TAGS:
            return f"\n{value}\n"
        return value
    return _render_children(node)


def _render_children(node: object) -> str:
    return "".join(_render_html_node(child) for child in getattr(node, "contents", ()))


def _clean_html_inline(value: str) -> str:
    value = re.sub(r"[ \t\f\v]+", " ", value)
    value = re.sub(r"\s*\n\s*", " ", value)
    return value.strip()


def _html_hidden(node: Tag) -> bool:
    if node.has_attr("hidden"):
        return True
    if str(node.get("aria-hidden") or "").strip().lower() == "true":
        return True
    return bool(_HTML_STYLE_HIDDEN.search(str(node.get("style") or "")))


def _safe_href(value: str) -> str:
    value = value.strip()
    if not value:
        return ""
    parsed = urlparse(value)
    if parsed.scheme.lower() in ("javascript", "data", "vbscript"):
        return ""
    return value

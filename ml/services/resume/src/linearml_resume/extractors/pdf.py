from __future__ import annotations

import base64
import io
import multiprocessing
import re
import resource
import subprocess
import sys
import zlib
from contextlib import suppress
from multiprocessing.connection import Connection
from multiprocessing.process import BaseProcess

from pypdf import PdfReader
from pypdf.errors import PdfReadError
from pypdf.generic import ArrayObject, DictionaryObject, IndirectObject, NullObject, StreamObject

from .common import ExtractionContext, append_bounded, finalize_result
from .types import (
    CORRUPT_FILE,
    ENCRYPTED_FILE,
    FILE_TOO_LARGE,
    NO_TEXT,
    SPOOFED_FORMAT,
    UNSUPPORTED_FORMAT,
    ExtractInput,
    ExtractionContextProtocol,
    ExtractionError,
    ExtractResult,
    FormatDescriptor,
)

MAX_PDF_PAGES = 100
MAX_PDF_CONTENT_STREAM_BYTES = 20 * 1024 * 1024
MAX_PDF_TOTAL_CONTENT_BYTES = 80 * 1024 * 1024
MAX_PDF_FORM_STREAM_BYTES = 20 * 1024 * 1024
MAX_PDF_TOTAL_FORM_BYTES = 40 * 1024 * 1024
MAX_PDF_FONT_MAP_BYTES = 8 * 1024 * 1024
MAX_PDF_TOTAL_FONT_MAP_BYTES = 16 * 1024 * 1024
MAX_PDF_WORKER_MEMORY_BYTES = 384 * 1024 * 1024
# Darwin lacks reliable RLIMIT_AS; tighten page/content caps and poll RSS.
if sys.platform == "darwin":
    MAX_PDF_PAGES = 60
    # spawn imports the host main module; a normal worker peaks near 288 MiB.
    MAX_PDF_WORKER_MEMORY_BYTES = 512 * 1024 * 1024
    MAX_PDF_TOTAL_CONTENT_BYTES = 40 * 1024 * 1024
_PDF_WORKER_POLL_SECONDS = 0.02
_PDF_WORKER_STOP_SECONDS = 0.25


class PDFExtractor:
    descriptor = FormatDescriptor(
        id="pdf",
        label="PDF",
        extensions=(".pdf",),
        mime_types=("application/pdf",),
        description="Portable Document Format with selectable text.",
        limitations=(
            "Image-only scans require OCR and cannot be parsed yet.",
            "Password-protected PDFs are rejected.",
            "Complex visual layouts may have a different reading order after extraction.",
        ),
    )

    def validate(self, source: ExtractInput, context: ExtractionContextProtocol) -> None:
        context.check()
        header_offset = source.data.find(b"%PDF-", 0, 1024)
        if header_offset < 0:
            raise ExtractionError(SPOOFED_FORMAT, "file content is not a PDF document")
        if source.data[:header_offset].strip(b"\x00\t\n\r\x0c "):
            raise ExtractionError(SPOOFED_FORMAT, "file has an invalid PDF signature")
        if b"%%EOF" not in source.data[-4096:]:
            raise ExtractionError(CORRUPT_FILE, "PDF is truncated or missing its end marker")
        page_markers = len(re.findall(rb"/Type\s*/Page\b", source.data))
        if page_markers > MAX_PDF_PAGES:
            raise ExtractionError(FILE_TOO_LARGE, "PDF contains too many pages")

    def extract(self, source: ExtractInput, context: ExtractionContextProtocol) -> ExtractResult:
        receive, send = multiprocessing.get_context("spawn").Pipe(duplex=False)
        process = multiprocessing.get_context("spawn").Process(
            target=_pdf_worker,
            args=(send, source.data),
            name="linear-resume-pdf",
        )
        try:
            process.start()
            send.close()
            while True:
                context.check()
                if receive.poll(_PDF_WORKER_POLL_SECONDS):
                    try:
                        payload = receive.recv()
                    except EOFError as error:
                        raise ExtractionError(
                            FILE_TOO_LARGE,
                            "PDF exceeded the safe extraction resource limit",
                        ) from error
                    return _worker_result(payload)
                if _pdf_worker_memory_exceeded(process):
                    raise ExtractionError(
                        FILE_TOO_LARGE,
                        "PDF exceeded the safe extraction resource limit",
                    )
                if not process.is_alive():
                    if receive.poll():
                        try:
                            return _worker_result(receive.recv())
                        except EOFError:
                            pass
                    raise ExtractionError(
                        FILE_TOO_LARGE,
                        "PDF exceeded the safe extraction resource limit",
                    )
        finally:
            send.close()
            receive.close()
            _stop_pdf_worker(process)


def _pdf_worker(connection: Connection, data: bytes) -> None:
    try:
        _set_pdf_memory_ceiling()
        result = _extract_pdf_locally(data)
        connection.send(("ok", result))
    except ExtractionError as error:
        connection.send(("error", error.code, error.message))
    except (MemoryError, OSError):
        connection.send(("resource_limit",))
    except BaseException:
        connection.send(("internal",))
    finally:
        connection.close()


def _set_pdf_memory_ceiling() -> None:
    # macOS: RLIMIT_AS is not effective; RSS polling in the parent enforces the
    # RSS polling enforces MAX_PDF_WORKER_MEMORY_BYTES. Still try RLIMIT_DATA as
    # a soft best-effort hint when the platform exposes it.
    if sys.platform == "darwin":
        with suppress(Exception):
            if hasattr(resource, "RLIMIT_DATA"):
                _, hard = resource.getrlimit(resource.RLIMIT_DATA)
                soft = min(MAX_PDF_WORKER_MEMORY_BYTES, hard)
                resource.setrlimit(resource.RLIMIT_DATA, (soft, hard))
        return
    limit_kind = resource.RLIMIT_AS
    _, current_hard = resource.getrlimit(limit_kind)
    hard_limit = (
        MAX_PDF_WORKER_MEMORY_BYTES
        if current_hard == resource.RLIM_INFINITY
        else min(current_hard, MAX_PDF_WORKER_MEMORY_BYTES)
    )
    soft_limit = min(hard_limit, MAX_PDF_WORKER_MEMORY_BYTES)
    resource.setrlimit(limit_kind, (soft_limit, hard_limit))


def _pdf_worker_memory_exceeded(process: BaseProcess) -> bool:
    if sys.platform != "darwin" or process.pid is None:
        return False
    try:
        completed = subprocess.run(
            ("/bin/ps", "-o", "rss=", "-p", str(process.pid)),
            check=False,
            capture_output=True,
            text=True,
            timeout=_PDF_WORKER_POLL_SECONDS,
        )
        resident_kib = int(completed.stdout.strip() or "0")
    except (OSError, subprocess.SubprocessError, ValueError):
        return False
    return resident_kib * 1024 > MAX_PDF_WORKER_MEMORY_BYTES


def _stop_pdf_worker(process: BaseProcess) -> None:
    if process.pid is None:
        return
    if process.is_alive():
        process.terminate()
    process.join(_PDF_WORKER_STOP_SECONDS)
    if process.is_alive():
        process.kill()
        process.join(_PDF_WORKER_STOP_SECONDS)
    process.close()


def _worker_result(payload: object) -> ExtractResult:
    if not isinstance(payload, tuple) or not payload:
        raise ExtractionError(CORRUPT_FILE, "PDF worker returned an invalid result")
    if payload[0] == "ok" and len(payload) == 2 and isinstance(payload[1], ExtractResult):
        return payload[1]
    if payload[0] == "error" and len(payload) == 3:
        raise ExtractionError(str(payload[1]), str(payload[2]))
    if payload[0] == "resource_limit":
        raise ExtractionError(FILE_TOO_LARGE, "PDF exceeded the safe extraction resource limit")
    raise ExtractionError(CORRUPT_FILE, "PDF could not be parsed safely")


def _extract_pdf_locally(data: bytes) -> ExtractResult:
    context = ExtractionContext.from_timeout(None)
    try:
        reader = PdfReader(io.BytesIO(data), strict=False)
        if reader.is_encrypted:
            raise ExtractionError(ENCRYPTED_FILE, "password-protected PDFs are not supported")
        page_count = len(reader.pages)
        if page_count > MAX_PDF_PAGES:
            raise ExtractionError(FILE_TOO_LARGE, "PDF contains too many pages")
        decoded_content_bytes = 0
        decoded_form_bytes = 0
        decoded_font_map_bytes = 0
        visited_resources: set[int] = set()
        for page in reader.pages:
            remaining = MAX_PDF_TOTAL_CONTENT_BYTES - decoded_content_bytes
            if remaining <= 0:
                raise ExtractionError(
                    FILE_TOO_LARGE,
                    "PDF content streams expand beyond the safe document limit",
                )
            decoded_content_bytes += _preflight_page_content(page, remaining, context)
            form_bytes, font_map_bytes = _preflight_page_resources(
                page,
                MAX_PDF_TOTAL_FORM_BYTES - decoded_form_bytes,
                MAX_PDF_TOTAL_FONT_MAP_BYTES - decoded_font_map_bytes,
                context,
                visited_resources,
            )
            decoded_form_bytes += form_bytes
            decoded_font_map_bytes += font_map_bytes
        parts: list[str] = []
        seen_links: set[str] = set()
        character_count = 0
        has_selectable_text = False
        for page in reader.pages:
            page_text = page.extract_text() or ""
            if page_text.strip():
                has_selectable_text = True
                character_count = append_bounded(parts, page_text.strip(), character_count)
            for link in _page_links(page):
                if link not in seen_links and link not in page_text:
                    seen_links.add(link)
                    character_count = append_bounded(parts, link, character_count)
    except ExtractionError:
        raise
    except PdfReadError as exc:
        message = str(exc).lower()
        if "encrypt" in message or "password" in message:
            raise ExtractionError(
                ENCRYPTED_FILE, "password-protected PDFs are not supported"
            ) from exc
        raise ExtractionError(CORRUPT_FILE, "PDF structure is corrupt") from exc
    except (KeyError, OSError, TypeError, ValueError, AssertionError) as exc:
        raise ExtractionError(CORRUPT_FILE, "PDF could not be parsed safely") from exc
    if not has_selectable_text:
        raise ExtractionError(
            NO_TEXT, "no selectable text was found; the PDF may be an image-only scan"
        )
    try:
        return finalize_result(
            "\n\n".join(parts),
            metrics={
                "pages": page_count,
                "decodedContentBytes": decoded_content_bytes,
                "decodedFormBytes": decoded_form_bytes,
                "decodedFontMapBytes": decoded_font_map_bytes,
            },
        )
    except ExtractionError as exc:
        if exc.code == NO_TEXT:
            raise ExtractionError(
                NO_TEXT,
                "no selectable text was found; the PDF may be an image-only scan",
            ) from exc
        raise


MAX_PDF_PARENT_DEPTH = 64


def _preflight_page_resources(
    page: object,
    remaining_form_bytes: int,
    remaining_font_map_bytes: int,
    context: ExtractionContext,
    visited: set[int],
) -> tuple[int, int]:
    current = _resolve_pdf_object(page)
    seen_nodes: set[int] = set()
    depth = 0
    while isinstance(current, DictionaryObject):
        context.check()
        if depth > MAX_PDF_PARENT_DEPTH:
            raise ExtractionError(CORRUPT_FILE, "PDF page tree nesting is invalid")
        node_id = id(current)
        if node_id in seen_nodes:
            raise ExtractionError(CORRUPT_FILE, "PDF page tree contains a parent cycle")
        seen_nodes.add(node_id)
        try:
            raw_resources = current.raw_get("/Resources")
        except KeyError:
            raw_resources = None
        if raw_resources is not None:
            resolved_resources = _resolve_pdf_object(raw_resources)
            if not isinstance(resolved_resources, NullObject):
                return _bounded_resource_sizes(
                    resolved_resources,
                    remaining_form_bytes,
                    remaining_font_map_bytes,
                    context,
                    visited,
                    depth=0,
                )
        try:
            raw_parent = current.raw_get("/Parent")
        except KeyError:
            return 0, 0
        current = _resolve_pdf_object(raw_parent)
        depth += 1
    return 0, 0


def _bounded_resource_sizes(
    raw_resources: object,
    remaining_form_bytes: int,
    remaining_font_map_bytes: int,
    context: ExtractionContext,
    visited: set[int],
    *,
    depth: int,
) -> tuple[int, int]:
    context.check()
    if depth > 16:
        raise ExtractionError(CORRUPT_FILE, "PDF resource nesting is invalid")
    resources = _resolve_pdf_object(raw_resources)
    if not isinstance(resources, DictionaryObject):
        raise ExtractionError(CORRUPT_FILE, "PDF resources are invalid")
    identity = id(resources)
    if identity in visited:
        return 0, 0
    visited.add(identity)

    form_total = 0
    font_total = 0
    raw_xobjects = _resolve_pdf_object(resources.get("/XObject"))
    if isinstance(raw_xobjects, DictionaryObject):
        for raw_xobject in raw_xobjects.values():
            xobject = _resolve_pdf_object(raw_xobject)
            if not isinstance(xobject, StreamObject) or str(xobject.get("/Subtype")) != "/Form":
                continue
            form_remaining = remaining_form_bytes - form_total
            if form_remaining <= 0:
                raise ExtractionError(FILE_TOO_LARGE, "PDF Form resources exceed the safe limit")
            form_total += _bounded_stream_size(
                xobject,
                min(form_remaining, MAX_PDF_FORM_STREAM_BYTES),
                "PDF Form resource expands beyond the safe limit",
            )
            nested_resources = xobject.get("/Resources")
            if nested_resources is not None:
                nested_forms, nested_fonts = _bounded_resource_sizes(
                    nested_resources,
                    remaining_form_bytes - form_total,
                    remaining_font_map_bytes - font_total,
                    context,
                    visited,
                    depth=depth + 1,
                )
                form_total += nested_forms
                font_total += nested_fonts

    raw_fonts = _resolve_pdf_object(resources.get("/Font"))
    if isinstance(raw_fonts, DictionaryObject):
        for raw_font in raw_fonts.values():
            font = _resolve_pdf_object(raw_font)
            if not isinstance(font, DictionaryObject):
                continue
            font_map = _resolve_pdf_object(font.get("/ToUnicode"))
            if not isinstance(font_map, StreamObject):
                continue
            font_remaining = remaining_font_map_bytes - font_total
            if font_remaining <= 0:
                raise ExtractionError(FILE_TOO_LARGE, "PDF font maps exceed the safe limit")
            font_total += _bounded_stream_size(
                font_map,
                min(font_remaining, MAX_PDF_FONT_MAP_BYTES),
                "PDF font map expands beyond the safe limit",
            )
    return form_total, font_total


def _resolve_pdf_object(value: object) -> object:
    return value.get_object() if isinstance(value, IndirectObject) else value


def _bounded_stream_size(stream: StreamObject, limit: int, message: str) -> int:
    encoded = getattr(stream, "_data", None)
    if not isinstance(encoded, bytes):
        raise ExtractionError(CORRUPT_FILE, "PDF stream data is invalid")
    filters = _stream_filters(stream)
    # ReportLab commonly wraps Flate-compressed streams in ASCII85. Only
    # accept this order, and bound both steps before pypdf extracts text.
    ascii85 = filters[:1] in (("/ASCII85Decode",), ("/A85",))
    if ascii85:
        filters = filters[1:]
    if filters and filters not in (("/FlateDecode",), ("/Fl",)):
        raise ExtractionError(UNSUPPORTED_FORMAT, "PDF stream encoding is not supported")
    if ascii85:
        encoded = _bounded_ascii85_decode(encoded, limit, message)
    if filters:
        return _bounded_flate_size(encoded, limit, message)
    if len(encoded) > limit:
        raise ExtractionError(FILE_TOO_LARGE, message)
    return len(encoded)


def _bounded_ascii85_decode(encoded: bytes, limit: int, message: str) -> bytes:
    data = encoded.translate(None, b"\x00\t\n\f\r ")
    if not data.endswith(b"~>"):
        raise ExtractionError(CORRUPT_FILE, "PDF ASCII85 stream is truncated")
    data = data[:-2].removeprefix(b"<~")
    # Count before allocating. Each 'z' expands to four zero bytes. Five
    # ordinary digits yield four bytes, and a partial group yields n - 1.
    zeros = data.count(b"z")
    digits = len(data) - zeros
    if zeros * 4 + digits * 4 // 5 > limit:
        raise ExtractionError(FILE_TOO_LARGE, message)
    if digits % 5 == 1:
        raise ExtractionError(CORRUPT_FILE, "PDF ASCII85 stream is incomplete")
    try:
        return base64.a85decode(data)
    except ValueError as exc:
        raise ExtractionError(CORRUPT_FILE, "PDF ASCII85 stream is invalid") from exc


def _page_links(page: object) -> list[str]:
    links: list[str] = []
    try:
        annotations = page.get("/Annots", ())  # type: ignore[attr-defined]
        for reference in annotations or ():
            annotation = reference.get_object()
            action = annotation.get("/A")
            uri = action.get("/URI") if action else None
            if isinstance(uri, str) and uri.strip():
                links.append(uri.strip())
    except (AttributeError, KeyError, TypeError, ValueError):
        return links
    return links


def _preflight_page_content(
    page: object,
    remaining_document_bytes: int,
    context: ExtractionContext,
) -> int:
    try:
        raw_contents = page.raw_get("/Contents")  # type: ignore[attr-defined]
    except KeyError:
        return 0
    return _bounded_content_size(raw_contents, remaining_document_bytes, context, depth=0)


def _bounded_content_size(
    raw_value: object,
    remaining_document_bytes: int,
    context: ExtractionContext,
    *,
    depth: int,
) -> int:
    context.check()
    if depth > 16:
        raise ExtractionError(CORRUPT_FILE, "PDF content stream nesting is invalid")
    value = raw_value.get_object() if isinstance(raw_value, IndirectObject) else raw_value
    if value is None or isinstance(value, NullObject):
        return 0
    if isinstance(value, ArrayObject):
        total = 0
        for item in value:
            remaining = remaining_document_bytes - total
            if remaining <= 0:
                raise ExtractionError(
                    FILE_TOO_LARGE,
                    "PDF content streams expand beyond the safe document limit",
                )
            total += _bounded_content_size(item, remaining, context, depth=depth + 1)
        return total
    if not isinstance(value, StreamObject):
        raise ExtractionError(CORRUPT_FILE, "PDF page content is not a valid stream")

    return _bounded_stream_size(
        value,
        min(MAX_PDF_CONTENT_STREAM_BYTES, remaining_document_bytes),
        "PDF content stream expands beyond the safe limit",
    )


def _stream_filters(stream: StreamObject) -> tuple[str, ...]:
    try:
        raw_filters = stream.raw_get("/Filter")
    except KeyError:
        return ()
    value = raw_filters.get_object() if isinstance(raw_filters, IndirectObject) else raw_filters
    if isinstance(value, ArrayObject):
        return tuple(
            str(item.get_object() if isinstance(item, IndirectObject) else item) for item in value
        )
    return (str(value),)


def _bounded_flate_size(encoded: bytes, limit: int, message: str) -> int:
    try:
        decompressor = zlib.decompressobj()
        decoded = decompressor.decompress(encoded, limit + 1)
        if len(decoded) > limit or decompressor.unconsumed_tail:
            raise ExtractionError(FILE_TOO_LARGE, message)
        flushed = decompressor.flush(limit - len(decoded) + 1)
    except zlib.error as exc:
        raise ExtractionError(CORRUPT_FILE, "PDF content stream compression is corrupt") from exc
    decoded_size = len(decoded) + len(flushed)
    if decoded_size > limit:
        raise ExtractionError(FILE_TOO_LARGE, message)
    if not decompressor.eof:
        raise ExtractionError(CORRUPT_FILE, "PDF content stream compression is truncated")
    return decoded_size

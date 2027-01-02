from __future__ import annotations

import io
import pathlib
import stat
import zipfile
from contextlib import suppress
from dataclasses import dataclass

from .types import (
    CORRUPT_FILE,
    ENCRYPTED_FILE,
    FILE_TOO_LARGE,
    SPOOFED_FORMAT,
    ExtractionContextProtocol,
    ExtractionError,
)

MAX_ARCHIVE_ENTRIES = 2_048
MAX_ARCHIVE_ENTRY_BYTES = 40 * 1024 * 1024
MAX_ARCHIVE_TOTAL_BYTES = 100 * 1024 * 1024
MAX_COMPRESSION_RATIO = 1_000


@dataclass(slots=True)
class SafeZipArchive:
    archive: zipfile.ZipFile
    members: dict[str, zipfile.ZipInfo]
    context: ExtractionContextProtocol

    @classmethod
    def open(cls, data: bytes, context: ExtractionContextProtocol) -> SafeZipArchive:
        context.check()
        if not data.startswith((b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")):
            raise ExtractionError(SPOOFED_FORMAT, "file does not have a ZIP container signature")
        try:
            archive = zipfile.ZipFile(io.BytesIO(data))
            infos = archive.infolist()
        except (OSError, ValueError, zipfile.BadZipFile) as exc:
            raise ExtractionError(CORRUPT_FILE, "document ZIP container is corrupt") from exc
        if not infos or len(infos) > MAX_ARCHIVE_ENTRIES:
            archive.close()
            raise ExtractionError(CORRUPT_FILE, "document ZIP container has an invalid entry count")

        members: dict[str, zipfile.ZipInfo] = {}
        total = 0
        try:
            for info in infos:
                context.check()
                raw_name = info.filename.replace("\\", "/")
                path = pathlib.PurePosixPath(raw_name)
                if (
                    not raw_name
                    or raw_name.startswith("/")
                    or ".." in path.parts
                    or path.is_absolute()
                ):
                    raise ExtractionError(
                        CORRUPT_FILE, "document ZIP container contains an unsafe entry path"
                    )
                normalized = str(path)
                if normalized in members:
                    raise ExtractionError(
                        CORRUPT_FILE, "document ZIP container contains duplicate entries"
                    )
                unix_mode = info.external_attr >> 16
                if unix_mode and stat.S_ISLNK(unix_mode):
                    raise ExtractionError(
                        CORRUPT_FILE, "document ZIP container contains a symbolic link"
                    )
                if info.flag_bits & 0x1:
                    raise ExtractionError(ENCRYPTED_FILE, "document ZIP container is encrypted")
                if info.file_size < 0 or info.compress_size < 0:
                    raise ExtractionError(CORRUPT_FILE, "document ZIP metadata is invalid")
                if info.file_size > MAX_ARCHIVE_ENTRY_BYTES:
                    raise ExtractionError(
                        FILE_TOO_LARGE, "document contains an oversized compressed entry"
                    )
                total += info.file_size
                if total > MAX_ARCHIVE_TOTAL_BYTES:
                    raise ExtractionError(
                        FILE_TOO_LARGE, "document expands beyond the safe archive limit"
                    )
                if info.file_size > 0 and info.compress_size == 0:
                    raise ExtractionError(CORRUPT_FILE, "document ZIP metadata is invalid")
                if (
                    info.file_size > 1024 * 1024
                    and info.file_size / max(1, info.compress_size) > MAX_COMPRESSION_RATIO
                ):
                    raise ExtractionError(
                        FILE_TOO_LARGE, "document contains a suspiciously compressed entry"
                    )
                members[normalized] = info
        except Exception:
            archive.close()
            raise
        return cls(archive, members, context)

    def __enter__(self) -> SafeZipArchive:
        return self

    def __exit__(self, *_: object) -> None:
        self.archive.close()

    def has(self, name: str) -> bool:
        return name in self.members

    def names(self) -> tuple[str, ...]:
        return tuple(sorted(self.members))

    def verify_all_entries(self) -> None:
        """Stream-decompress every archive member to enforce real byte and ratio limits.

        Central-directory headers (ZipInfo.file_size / compress_size) are
        untrusted and can be spoofed to bypass SafeZipArchive.open(). Checking
        every member in small chunks catches bombs hidden in non-XML entries
        before python-docx or odfpy reads them into memory.
        """
        chunk_size = 64 * 1024
        total_actual = 0
        for name, info in self.members.items():
            self.context.check()
            entry_actual = 0
            try:
                with self.archive.open(info) as handle:
                    while True:
                        chunk = handle.read(chunk_size)
                        if not chunk:
                            break
                        entry_actual += len(chunk)
                        total_actual += len(chunk)
                        if entry_actual > MAX_ARCHIVE_ENTRY_BYTES:
                            raise ExtractionError(
                                FILE_TOO_LARGE,
                                f"document entry {name} expands beyond the safe limit",
                            )
                        if total_actual > MAX_ARCHIVE_TOTAL_BYTES:
                            raise ExtractionError(
                                FILE_TOO_LARGE,
                                "document expands beyond the safe archive limit",
                            )
                        if entry_actual > 0 and info.compress_size == 0:
                            raise ExtractionError(
                                CORRUPT_FILE, f"document entry {name} has invalid ZIP metadata"
                            )
                        if (
                            entry_actual > 1024 * 1024
                            and entry_actual / max(1, info.compress_size) > MAX_COMPRESSION_RATIO
                        ):
                            raise ExtractionError(
                                FILE_TOO_LARGE,
                                f"document entry {name} has an unsafe compression ratio",
                            )
                        self.context.check()
            except ExtractionError:
                raise
            except RuntimeError as exc:
                if "password" in str(exc).lower() or "encrypted" in str(exc).lower():
                    raise ExtractionError(
                        ENCRYPTED_FILE, "document ZIP container is encrypted"
                    ) from exc
                raise ExtractionError(
                    CORRUPT_FILE, f"document entry {name} cannot be read"
                ) from exc
            except (OSError, EOFError, ValueError, zipfile.BadZipFile) as exc:
                raise ExtractionError(CORRUPT_FILE, f"document entry {name} is corrupt") from exc
            self.context.check()

    def read(self, name: str, *, limit: int = MAX_ARCHIVE_ENTRY_BYTES) -> bytes:
        self.context.check()
        info = self.members.get(name)
        if info is None:
            raise ExtractionError(CORRUPT_FILE, f"document is missing {name}")
        limit = min(max(1, limit), MAX_ARCHIVE_ENTRY_BYTES)
        if info.file_size > limit:
            raise ExtractionError(FILE_TOO_LARGE, f"document entry {name} is too large")
        try:
            with self.archive.open(info) as handle:
                data = handle.read(limit + 1)
        except RuntimeError as exc:
            if "password" in str(exc).lower() or "encrypted" in str(exc).lower():
                raise ExtractionError(
                    ENCRYPTED_FILE, "document ZIP container is encrypted"
                ) from exc
            raise ExtractionError(CORRUPT_FILE, f"document entry {name} cannot be read") from exc
        except (OSError, EOFError, ValueError, zipfile.BadZipFile) as exc:
            raise ExtractionError(CORRUPT_FILE, f"document entry {name} is corrupt") from exc
        if len(data) > limit:
            raise ExtractionError(FILE_TOO_LARGE, f"document entry {name} is too large")
        self.context.check()
        return data


def _decode_xml_views(data: bytes) -> tuple[str, ...]:
    views: list[str] = [data.replace(b"\x00", b"").decode("latin-1", errors="ignore")]
    if data.startswith((b"\xff\xfe\x00\x00", b"\x00\x00\xfe\xff")):
        views.append(data.decode("utf-32", errors="ignore"))
    elif data.startswith((b"\xff\xfe", b"\xfe\xff")):
        views.append(data.decode("utf-16", errors="ignore"))
    elif b"\x00" in data[:64]:
        for enc in ("utf-16-le", "utf-16-be", "utf-32-le", "utf-32-be"):
            with suppress(ValueError):
                views.append(data.decode(enc, errors="ignore"))
    elif data.lstrip()[:4] == b"\x4c\x6f\xa7\x94" or data[:1] == b"\x4c":
        for enc in ("cp037", "cp500"):
            with suppress(ValueError):
                views.append(data.decode(enc, errors="ignore"))
    return tuple(views)


def reject_unsafe_xml(data: bytes, label: str) -> None:
    lowered = data.lower()
    if b"<!doctype" in lowered or b"<!entity" in lowered:
        raise ExtractionError(CORRUPT_FILE, f"{label} contains unsafe XML declarations")
    for text in _decode_xml_views(data):
        lowered_text = text.lower()
        if "<!doctype" in lowered_text or "<!entity" in lowered_text:
            raise ExtractionError(CORRUPT_FILE, f"{label} contains unsafe XML declarations")

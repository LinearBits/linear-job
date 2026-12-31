from __future__ import annotations

import re

from .common import ExtractionContext, unique_warnings
from .types import (
    DEFAULT_EXTRACTION_TIMEOUT_SECONDS,
    EXTRACTION_TIMEOUT,
    FILE_TOO_LARGE,
    MAX_UPLOAD_BYTES,
    UNSUPPORTED_FORMAT,
    ExtractInput,
    ExtractionError,
    Extractor,
    ExtractResult,
    FormatDescriptor,
)

_ID_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


class ExtractorRegistry:
    def __init__(self, extractors: tuple[Extractor, ...] | list[Extractor] | None = None) -> None:
        self._by_id: dict[str, Extractor] = {}
        self._by_extension: dict[str, Extractor] = {}
        self._by_media_type: dict[str, list[Extractor]] = {}
        for extractor in extractors or ():
            self.register(extractor)

    def register(self, extractor: Extractor) -> None:
        if extractor is None:
            raise ValueError("extractor is required")
        descriptor = extractor.descriptor
        self._validate_descriptor(descriptor)
        if descriptor.id in self._by_id:
            raise ValueError(f'extractor "{descriptor.id}" is already registered')
        extensions = tuple(_normalize_extension(value) for value in descriptor.extensions)
        for extension in extensions:
            existing = self._by_extension.get(extension)
            if existing is not None:
                raise ValueError(
                    f'extension "{extension}" is already registered by "{existing.descriptor.id}"'
                )
        self._by_id[descriptor.id] = extractor
        for extension in extensions:
            self._by_extension[extension] = extractor
        for media_type in descriptor.mime_types:
            normalized = _normalize_media_type(media_type)
            self._by_media_type.setdefault(normalized, []).append(extractor)

    def descriptors(self) -> tuple[FormatDescriptor, ...]:
        return tuple(self._by_id[key].descriptor for key in sorted(self._by_id))

    def extract(
        self,
        name: str,
        media_type: str,
        data: bytes,
        *,
        timeout_seconds: float | None = DEFAULT_EXTRACTION_TIMEOUT_SECONDS,
    ) -> tuple[FormatDescriptor, ExtractResult]:
        if not isinstance(data, bytes):
            if isinstance(data, (bytearray, memoryview)):
                data = bytes(data)
            else:
                raise TypeError("data must be bytes")
        if len(data) > MAX_UPLOAD_BYTES:
            raise ExtractionError(
                FILE_TOO_LARGE,
                f"file must be {MAX_UPLOAD_BYTES} bytes or smaller",
            )
        context = ExtractionContext.from_timeout(timeout_seconds)
        context.check()
        extractor, extension = self._resolve(name, media_type)
        descriptor = extractor.descriptor
        if len(data) > descriptor.max_bytes:
            raise ExtractionError(
                FILE_TOO_LARGE,
                f"{descriptor.label} files must be {descriptor.max_bytes} bytes or smaller",
            )
        source = ExtractInput(name=name, media_type=_normalize_media_type(media_type), data=data)
        try:
            extractor.validate(source, context)
            result = extractor.extract(source, context)
            context.check()
        except TimeoutError as exc:
            raise ExtractionError(EXTRACTION_TIMEOUT, "document extraction timed out") from exc
        if (
            extension
            and source.media_type
            and source.media_type != "application/octet-stream"
            and source.media_type
            not in {_normalize_media_type(value) for value in descriptor.mime_types}
        ):
            result.warnings = unique_warnings(
                [
                    *result.warnings,
                    "Browser-reported media type did not match the filename; "
                    "validated file content was used.",
                ]
            )
        return descriptor, result

    def _resolve(self, name: str, media_type: str) -> tuple[Extractor, str]:
        extension = _filename_extension(name)
        if extension:
            extractor = self._by_extension.get(extension)
            if extractor is None:
                raise ExtractionError(
                    UNSUPPORTED_FORMAT,
                    f'files with extension "{extension}" are not supported',
                )
            return extractor, extension
        normalized_media_type = _normalize_media_type(media_type)
        if not normalized_media_type or normalized_media_type == "application/octet-stream":
            raise ExtractionError(
                UNSUPPORTED_FORMAT,
                "an extension or a specific supported media type is required",
            )
        candidates = self._by_media_type.get(normalized_media_type, [])
        if len(candidates) != 1:
            raise ExtractionError(
                UNSUPPORTED_FORMAT,
                "the extensionless file media type is unsupported or ambiguous",
            )
        return candidates[0], ""

    @staticmethod
    def _validate_descriptor(descriptor: FormatDescriptor) -> None:
        if not _ID_PATTERN.fullmatch(descriptor.id):
            raise ValueError("extractor descriptor id must be a lowercase slug")
        if not descriptor.label.strip():
            raise ValueError("extractor descriptor label is required")
        if not descriptor.extensions:
            raise ValueError("extractor descriptor needs at least one extension")
        if not descriptor.mime_types:
            raise ValueError("extractor descriptor needs at least one media type")
        if len(set(descriptor.extensions)) != len(descriptor.extensions):
            raise ValueError("extractor descriptor extensions must be unique")
        if len(set(descriptor.mime_types)) != len(descriptor.mime_types):
            raise ValueError("extractor descriptor media types must be unique")
        if descriptor.max_bytes <= 0 or descriptor.max_bytes > MAX_UPLOAD_BYTES:
            raise ValueError("extractor descriptor max_bytes is outside the upload limit")
        for extension in descriptor.extensions:
            if (
                not re.fullmatch(r"\.[a-z0-9][a-z0-9+.-]*", extension)
                or _normalize_extension(extension) != extension
            ):
                raise ValueError(f'invalid normalized extension "{extension}"')
        for media_type in descriptor.mime_types:
            if (
                not re.fullmatch(r"[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+", media_type)
                or _normalize_media_type(media_type) != media_type
            ):
                raise ValueError(f'invalid normalized media type "{media_type}"')


def default_extractors() -> ExtractorRegistry:
    from .office import DOCXExtractor, ODTExtractor
    from .pdf import PDFExtractor
    from .textual import HTMLExtractor, MarkdownExtractor, RTFExtractor, TextExtractor

    return ExtractorRegistry(
        [
            PDFExtractor(),
            DOCXExtractor(),
            ODTExtractor(),
            RTFExtractor(),
            HTMLExtractor(),
            MarkdownExtractor(),
            TextExtractor(),
        ]
    )


def _filename_extension(name: str) -> str:
    basename = name.replace("\\", "/").rsplit("/", 1)[-1].strip()
    if not basename or "." not in basename or basename.endswith("."):
        return ""
    return _normalize_extension("." + basename.rsplit(".", 1)[-1])


def _normalize_extension(value: str) -> str:
    normalized = value.strip().lower()
    if normalized and not normalized.startswith("."):
        normalized = "." + normalized
    if not normalized or len(normalized) > 24 or any(char in normalized for char in "/\\"):
        return ""
    return normalized


def _normalize_media_type(value: str) -> str:
    normalized = value.split(";", 1)[0].strip().lower()
    if not normalized or "/" not in normalized or any(char.isspace() for char in normalized):
        return ""
    return normalized

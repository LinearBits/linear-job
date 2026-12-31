from __future__ import annotations

import re
from collections.abc import Callable, Iterable
from threading import RLock

from .base import (
    DuplicateParserError,
    InvalidParserError,
    ParserDescriptor,
    ResumeParser,
    RetiredParserError,
    UnknownParserError,
    descriptor_copy,
)

_SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

DEFAULT_PARSE_IDS = frozenset({"unified-v1"})
_RETIRED_LOCAL_IDS = frozenset(
    {"spacy-v1", "spark-nlp-v1", "education-ner-v1", "skills-ner-v1", "sections-v1"}
)


class ParserRegistry:
    def __init__(self, parsers: Iterable[ResumeParser] = ()) -> None:
        self._lock = RLock()
        self._parsers: dict[str, ResumeParser] = {}
        for parser in parsers:
            self.register(parser)

    def register(self, parser: ResumeParser) -> None:
        descriptor = getattr(parser, "descriptor", None)
        if not isinstance(descriptor, dict):
            raise InvalidParserError("Parser descriptor must be a JSON-ready object.")

        required = ("id", "name", "version", "kind", "description", "capabilities")
        if any(key not in descriptor for key in required):
            raise InvalidParserError("Parser descriptor is missing required fields.")

        parser_id = descriptor["id"]
        kind = descriptor["kind"]
        if not isinstance(parser_id, str) or not _SLUG.fullmatch(parser_id):
            raise InvalidParserError("Parser id must be a lowercase slug.")
        if not isinstance(kind, str) or not _SLUG.fullmatch(kind):
            raise InvalidParserError("Parser kind must be a lowercase slug.", parser_id=parser_id)
        if not str(descriptor["name"]).strip() or not str(descriptor["version"]).strip():
            raise InvalidParserError("Parser name and version are required.", parser_id=parser_id)
        if not isinstance(descriptor["capabilities"], list):
            raise InvalidParserError("Parser capabilities must be a list.", parser_id=parser_id)
        if not callable(getattr(parser, "parse", None)):
            raise InvalidParserError("Parser must expose parse(text).", parser_id=parser_id)

        with self._lock:
            if parser_id in self._parsers:
                raise DuplicateParserError(
                    f'Parser "{parser_id}" is already registered.', parser_id=parser_id
                )
            self._parsers[parser_id] = parser

    def get(self, parser_id: str) -> ResumeParser:
        with self._lock:
            parser = self._parsers.get(parser_id)
        if parser is None:
            raise UnknownParserError(f'Unknown parser "{parser_id}".', parser_id=parser_id)
        return parser

    def replace_group(
        self,
        prefix: str,
        parsers: Iterable[ResumeParser],
        *,
        on_remove: Callable[[ResumeParser], None] | None = None,
    ) -> None:
        replacements = list(parsers)
        validated: dict[str, ResumeParser] = {}
        for parser in replacements:
            descriptor = getattr(parser, "descriptor", None)
            parser_id = descriptor.get("id") if isinstance(descriptor, dict) else None
            if not isinstance(parser_id, str) or not parser_id.startswith(prefix):
                raise InvalidParserError(f'Parser id must start with "{prefix}".')
            if parser_id in validated:
                raise DuplicateParserError(
                    f'Parser "{parser_id}" is registered more than once.',
                    parser_id=parser_id,
                )
            probe = ParserRegistry([parser])
            validated[parser_id] = probe.get(parser_id)

        with self._lock:
            retained = {
                parser_id: parser
                for parser_id, parser in self._parsers.items()
                if not parser_id.startswith(prefix)
            }
            collisions = set(retained).intersection(validated)
            if collisions:
                raise DuplicateParserError(
                    f'Parser "{sorted(collisions)[0]}" is already registered.'
                )
            removed = [
                parser
                for parser_id, parser in self._parsers.items()
                if parser_id.startswith(prefix)
            ]
            self._parsers = {**retained, **validated}
        replacement_identities = {id(parser) for parser in validated.values()}
        for parser in removed:
            if id(parser) in replacement_identities:
                continue
            if on_remove is not None:
                on_remove(parser)
            parser.close()

    def descriptors(self) -> list[ParserDescriptor]:
        with self._lock:
            parsers = sorted(self._parsers.values(), key=lambda parser: parser.descriptor["id"])
            return [descriptor_copy(parser.descriptor) for parser in parsers]

    def resolve(self, ids: list[str] | None = None) -> list[ResumeParser]:
        """Select parsers to run.

        - ``None`` / empty: the unified production parser when registered.
        - ``["all"]`` (or any list containing ``all``): every registered parser.
        - Explicit ids: those parsers only (must be registered).
        """
        with self._lock:
            catalog = dict(self._parsers)

        if not ids:
            selected = [
                catalog[parser_id]
                for parser_id in sorted(catalog)
                if parser_id in DEFAULT_PARSE_IDS
            ]
            if selected:
                return selected
            # Empty safe subset (tests with stub ids) → fall back to all.
            return sorted(catalog.values(), key=lambda parser: parser.descriptor["id"])

        normalized = [raw_id.strip() for raw_id in ids]
        if any(not parser_id for parser_id in normalized):
            raise InvalidParserError("Parser ids cannot contain an empty value.")
        if any(parser_id == "all" for parser_id in normalized):
            return sorted(catalog.values(), key=lambda parser: parser.descriptor["id"])

        resolved: list[ResumeParser] = []
        seen: set[str] = set()
        for parser_id in normalized:
            if parser_id in seen:
                continue
            parser = catalog.get(parser_id)
            if parser is None:
                if parser_id in _RETIRED_LOCAL_IDS:
                    raise RetiredParserError(
                        f'Parser "{parser_id}" was retired. Use "unified-v1" or "layout-v1".',
                        parser_id=parser_id,
                    )
                raise UnknownParserError(f'Unknown parser "{parser_id}".', parser_id=parser_id)
            resolved.append(parser)
            seen.add(parser_id)
        return resolved

    def close(self) -> None:
        with self._lock:
            parsers = list(self._parsers.values())
        for parser in reversed(parsers):
            parser.close()

    def health(self) -> dict[str, dict[str, str | bool]]:
        with self._lock:
            parsers = sorted(self._parsers.values(), key=lambda parser: parser.descriptor["id"])
        return {parser.descriptor["id"]: dict(parser.health()) for parser in parsers}

    def __enter__(self) -> ParserRegistry:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

"""Reading-order repair for extracted resume text.

This lives in core because it is a train/serve contract, not a parser detail: the
resume service reflows extracted text before classifying each line, so the pad
``resume_sections`` trainer has to see lines shaped the same way. Training on raw
lines while serving reflowed ones meant a heading that wrapped in the PDF was a
different string at each side, and the classifier never saw the form it scores.
"""

from __future__ import annotations

import re

_HYPHEN_BREAK = re.compile(r"(\w)-\n(\w)")
_COLUMN_GUTTER = re.compile(r"[ \t]{3,}")
_BULLET = re.compile(r"^\s*(?:[-*•▪◦‣]|\d+[.)])\s+")


def is_bullet(value: str) -> bool:
    return bool(_BULLET.match(value))


def reflow_layout(text: str) -> str:
    """Repair reading order lost during text extraction.

    - Normalize newlines and non-breaking spaces.
    - Re-join words hyphenated across a line break (``Comp-\\nuter`` -> ``Computer``).
    - Fold a soft-wrapped continuation line (one starting lower-case and not a
      bullet) back onto the line above it, so an entry that wrapped mid-sentence
      is one logical line again.
    """
    normalized = text.replace("\u00a0", " ").replace("\r\n", "\n").replace("\r", "\n")
    normalized = _HYPHEN_BREAK.sub(r"\1\2", normalized)

    lines: list[str] = []
    for raw_line in normalized.split("\n"):
        line = _COLUMN_GUTTER.sub("  ", raw_line.rstrip())
        stripped = line.strip()
        previous = lines[-1].rstrip() if lines else ""
        is_continuation = (
            bool(previous)
            and bool(stripped)
            and stripped[0].islower()
            and not is_bullet(line)
            and not previous.endswith(":")
        )
        if is_continuation:
            lines[-1] = previous + " " + stripped
        else:
            lines.append(line)
    return "\n".join(lines)


def reflow_line(line: str) -> str:
    """Reflow one labeled training line into the shape serving classifies.

    Applied per row rather than across the training set so folding a wrapped line
    cannot merge two differently-labeled rows.
    """
    return reflow_layout(line)

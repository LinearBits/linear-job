"""Per-field precision/recall scoring for education extraction.

Each stage of the education work (deterministic fixes, gazetteer, trained
model, layout parser) is measured against gold fixtures with this harness so a
regression in one field is visible instead of silent. See
``tests/fixtures/education_gold.json`` for the gold set and
``scripts/eval_education.py`` for the CLI.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Protocol

EDUCATION_FIELDS: tuple[str, ...] = (
    "institution",
    "degree",
    "field",
    "location",
    "endDate",
)


class _Parser(Protocol):
    def parse(self, text: str) -> dict[str, Any]: ...


def load_fixtures(path: str | Path) -> list[dict[str, Any]]:
    return json.loads(Path(path).read_text())


def _values(entries: list[dict[str, Any]], field: str) -> set[str]:
    return {str(entry.get(field, "")).strip().casefold() for entry in entries if entry.get(field)}


def _prf(tp: int, fp: int, fn: int) -> dict[str, float | int]:
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
    }


def score_fixtures(parser: _Parser, fixtures: list[dict[str, Any]]) -> dict[str, Any]:
    """Micro precision/recall/F1 per education field across all fixtures."""
    totals = {field: {"tp": 0, "fp": 0, "fn": 0} for field in EDUCATION_FIELDS}
    per_doc: list[dict[str, Any]] = []

    for fixture in fixtures:
        predicted = parser.parse(fixture["text"])["resume"]["education"]
        gold = fixture["education"]
        doc_scores: dict[str, Any] = {}
        for field in EDUCATION_FIELDS:
            gold_values = _values(gold, field)
            pred_values = _values(predicted, field)
            tp = len(gold_values & pred_values)
            fp = len(pred_values - gold_values)
            fn = len(gold_values - pred_values)
            totals[field]["tp"] += tp
            totals[field]["fp"] += fp
            totals[field]["fn"] += fn
            doc_scores[field] = _prf(tp, fp, fn)
        per_doc.append({"name": fixture.get("name", ""), "fields": doc_scores})

    by_field = {field: _prf(**counts) for field, counts in totals.items()}
    return {"by_field": by_field, "per_doc": per_doc}

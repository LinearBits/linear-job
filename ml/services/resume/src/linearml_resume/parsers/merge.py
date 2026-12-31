"""Confidence-weighted merge of multi-parser resume results."""

from __future__ import annotations

from typing import Any


def _confidence(result: dict[str, Any]) -> float:
    diagnostics = result.get("diagnostics") or {}
    try:
        return float(diagnostics.get("confidence") or 0.0)
    except (TypeError, ValueError):
        return 0.0


def _pick_list(ranked: list[dict[str, Any]], field: str) -> list[Any]:
    """Prefer the non-empty list from the highest-confidence parser.

    Length is only a tie-breaker when confidences match, so a verbose low-
    confidence extractor cannot override a shorter high-confidence list.
    """
    best: list[Any] = []
    best_confidence = -1.0
    best_length = -1
    for result in ranked:
        resume = result.get("resume") or {}
        candidate = resume.get(field) or []
        if not isinstance(candidate, list) or not candidate:
            continue
        confidence = _confidence(result)
        length = len(candidate)
        if confidence > best_confidence or (confidence == best_confidence and length > best_length):
            best = candidate
            best_confidence = confidence
            best_length = length
    return list(best)


def _pick_str(*candidates: Any) -> str:
    for candidate in candidates:
        if isinstance(candidate, str) and candidate.strip():
            return candidate.strip()
    return ""


def merge_parser_results(results: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Merge successful parser payloads into one confidence-weighted resume.

    ``results`` entries are API-shaped ``{parser, resume, diagnostics}`` dicts.
    Returns ``None`` when there is nothing to merge.
    """
    usable = [r for r in results if isinstance(r.get("resume"), dict)]
    if not usable:
        return None
    ranked = sorted(usable, key=_confidence, reverse=True)
    resumes = [r["resume"] for r in ranked]

    merged_resume: dict[str, Any] = {
        "name": _pick_str(*(r.get("name") for r in resumes)),
        "headline": _pick_str(*(r.get("headline") for r in resumes)),
        "email": _pick_str(*(r.get("email") for r in resumes)),
        "phone": _pick_str(*(r.get("phone") for r in resumes)),
        "location": _pick_str(*(r.get("location") for r in resumes)),
        "links": _pick_list(ranked, "links"),
        "summary": _pick_str(*(r.get("summary") for r in resumes)),
        "skills": _pick_list(ranked, "skills"),
        "experience": _pick_list(ranked, "experience"),
        "education": _pick_list(ranked, "education"),
        "projects": _pick_list(ranked, "projects"),
        "awards": _pick_list(ranked, "awards"),
        "publications": _pick_list(ranked, "publications"),
        "certifications": _pick_list(ranked, "certifications"),
        "languages": _pick_list(ranked, "languages"),
    }

    confidences = [_confidence(r) for r in ranked]
    avg_conf = sum(confidences) / len(confidences) if confidences else 0.0
    sources = [str((r.get("parser") or {}).get("id") or "unknown") for r in ranked]
    return {
        "parser": {
            "id": "merged",
            "name": "Confidence-weighted merge",
            "version": "1",
            "kind": "ensemble",
            "description": "Merged from " + ", ".join(sources),
            "capabilities": ["merge"],
        },
        "resume": merged_resume,
        "diagnostics": {
            "confidence": round(min(1.0, max(avg_conf, confidences[0] if confidences else 0.0)), 2),
            "recognizedSections": list(
                dict.fromkeys(
                    section
                    for r in ranked
                    for section in ((r.get("diagnostics") or {}).get("recognizedSections") or [])
                )
            ),
            "missingFields": [
                key for key, value in merged_resume.items() if value in ("", None, [])
            ],
            "warnings": [
                f"merged_from:{','.join(sources)}",
                *(w for r in ranked for w in ((r.get("diagnostics") or {}).get("warnings") or [])),
            ],
            "metrics": {
                "source_count": float(len(ranked)),
                "primary_confidence": confidences[0] if confidences else 0.0,
            },
        },
    }

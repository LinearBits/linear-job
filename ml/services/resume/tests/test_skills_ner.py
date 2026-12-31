from linearml_resume.parsers import UnifiedResumeParser
from linearml_resume.parsers.common import _infer_skills


def test_deterministic_skill_inference_normalizes_aliases() -> None:
    result = UnifiedResumeParser().parse(
        "Jordan Lee\n\nWORK EXPERIENCE\nPlatform Engineer | Acme Labs\n2021 - Present\n"
        "- Built services in Python using postgres and Kubernetes.\n"
        "- Maintained PostgreSQL databases."
    )

    skills = result["resume"]["skills"]
    assert {"Python", "PostgreSQL", "Kubernetes"} <= set(skills)
    assert skills.count("PostgreSQL") == 1


def test_single_pass_skill_inference_preserves_punctuation_boundaries_and_priority_order() -> None:
    inferred = _infer_skills(
        "Engineered C++, C#, .NET, Next.js, Node.js, Go, and FastAPI services on PostgreSQL; "
        "good practices at example.net."
    )
    assert inferred == [
        "PostgreSQL",
        "FastAPI",
        "Next.js",
        "Node.js",
        ".NET",
        "C++",
        "C#",
        "Go",
    ]

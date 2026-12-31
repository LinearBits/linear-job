from linearml_resume.parsers.merge import merge_parser_results


def test_merge_prefers_higher_confidence_scalars_and_lists():
    merged = merge_parser_results(
        [
            {
                "parser": {"id": "a"},
                "resume": {
                    "name": "Ada",
                    "email": "",
                    "skills": ["Python", "Rust", "Zig", "Haskell"],
                    "experience": [],
                    "education": [
                        {
                            "institution": "University of Chicago",
                            "degree": "M.S.",
                            "field": "Computer Science",
                            "location": "Chicago, IL",
                            "startDate": "2020",
                            "endDate": "2022",
                        }
                    ],
                    "projects": [],
                    "awards": ["Engineering Excellence"],
                    "publications": [],
                    "certifications": [],
                    "languages": [],
                },
                "diagnostics": {
                    "confidence": 0.4,
                    "recognizedSections": ["skills"],
                    "missingFields": [],
                    "warnings": [],
                    "metrics": {},
                },
            },
            {
                "parser": {"id": "b"},
                "resume": {
                    "name": "",
                    "email": "ada@example.com",
                    "skills": ["Python", "Go"],
                    "experience": [{"role": "Eng"}],
                    "education": [],
                    "projects": [],
                    "awards": [],
                    "publications": ["Streaming at Scale"],
                    "certifications": [],
                    "languages": [],
                },
                "diagnostics": {
                    "confidence": 0.9,
                    "recognizedSections": ["skills", "experience"],
                    "missingFields": [],
                    "warnings": [],
                    "metrics": {},
                },
            },
        ]
    )
    assert merged is not None
    assert merged["parser"]["id"] == "merged"
    assert merged["resume"]["name"] == "Ada"
    assert merged["resume"]["email"] == "ada@example.com"
    # Higher-confidence list wins even when shorter than the low-confidence list.
    assert merged["resume"]["skills"] == ["Python", "Go"]
    assert len(merged["resume"]["experience"]) == 1
    assert merged["resume"]["education"][0]["location"] == "Chicago, IL"
    assert merged["resume"]["awards"] == ["Engineering Excellence"]
    assert merged["resume"]["publications"] == ["Streaming at Scale"]
    assert merged["diagnostics"]["confidence"] >= 0.9

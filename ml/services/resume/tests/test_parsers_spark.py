import pytest
from fastapi.testclient import TestClient

from linearml_resume.api import create_app
from linearml_resume.config import Settings


@pytest.mark.parametrize(
    "parser_id",
    ["spacy-v1", "spark-nlp-v1", "education-ner-v1", "skills-ner-v1", "sections-v1"],
)
def test_retired_local_engine_returns_migration_message(parser_id: str) -> None:
    with TestClient(create_app(settings=Settings())) as client:
        response = client.post(
            "/api/parse",
            json={"text": "Jordan Lee\nSkills\nPython", "parserIds": [parser_id]},
        )

    assert response.status_code == 400
    error = response.json()["error"]
    assert error["code"] == "invalid_parser_ids"
    assert parser_id in error["message"]
    assert "unified-v1" in error["message"]

import pytest

from app.jira_failed_bugs import infer_story_key_from_behave_uri


@pytest.mark.parametrize(
    "uri,session_id,fallback,expected",
    [
        (
            "C:/work/behave/features/sess-abc/PROJ-100/get.feature",
            "sess-abc",
            "PROJ-999",
            "PROJ-100",
        ),
        (
            "behave/features/sess-abc/PROJ-100/get.feature",
            "sess-abc",
            "PROJ-999",
            "PROJ-100",
        ),
        (
            "features/sess-abc/PROJ-100/get.feature",
            "sess-abc",
            "PROJ-999",
            "PROJ-100",
        ),
        (
            "something/PROJ-100/get.feature",
            "missing-session",
            "PROJ-999",
            "PROJ-100",
        ),
        (None, "sess-1", "PROJ-9", "PROJ-9"),
        ("no-keys-here/file.feature", "sess-1", "PROJ-9", "PROJ-9"),
    ],
)
def test_infer_story_key_from_behave_uri(uri: str | None, session_id: str, fallback: str, expected: str) -> None:
    assert infer_story_key_from_behave_uri(uri, session_id, fallback) == expected

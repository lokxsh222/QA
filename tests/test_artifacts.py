from pathlib import Path

import pytest

from app.artifacts import clear_story_feature_files, persist_feature_files_from_output, safe_resolve_under_workspace
from app.session_workspace import clear_session_workspace
from app.config import get_settings


def test_safe_resolve_rejects_traversal(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    get_settings.cache_clear()
    ws = Path(get_settings().WORKSPACE_ROOT).resolve()
    good = safe_resolve_under_workspace("behave/features/s1/story/a.feature", ws)
    assert good.exists() is False
    assert "behave/features" in str(good).replace("\\", "/").replace("\\", "/")

    with pytest.raises(ValueError, match="escapes"):
        safe_resolve_under_workspace("../outside", ws)


def test_persist_feature_files(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    get_settings.cache_clear()

    session_id = "sess1"
    story_id = "story1"
    rel = f"behave/features/{session_id}/{story_id}/f.feature"
    minimal = (
        "Feature: X\n  Scenario: Y\n"
        '    Given the request method is "GET"\n'
        '    And the request endpoint is "/v1/health"\n'
        "    And the request body is empty\n"
        "    When the request is sent\n"
        "    Then the response status code should be 200\n"
    )
    persist_feature_files_from_output(
        session_id=session_id,
        story_id=story_id,
        files=[{"path": rel, "content": minimal}],
    )
    p = tmp_path / rel
    assert p.is_file()
    assert "Feature: X" in p.read_text(encoding="utf-8")


def test_persist_ignores_agent_path_prefix(monkeypatch, tmp_path):
    """Files must land under request session/story, not the path the agent echoed."""
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    get_settings.cache_clear()
    session_id = "my-sess"
    story_id = "JIRA-99"
    # Deliberately wrong path prefix (simulates superagent / graph drift)
    wrong = "behave/features/OTHER_SESSION/OTHER_STORY/w.feature"
    minimal = (
        "Feature: Z\n  Scenario: A\n"
        '    Given the request method is "GET"\n'
        '    And the request endpoint is "/v1/health"\n'
        "    And the request body is empty\n"
        "    When the request is sent\n"
        "    Then the response status code should be 200\n"
    )
    written = persist_feature_files_from_output(
        session_id=session_id,
        story_id=story_id,
        files=[{"path": wrong, "content": minimal}],
    )
    assert len(written) == 1
    canonical = tmp_path / "behave" / "features" / "my-sess" / "JIRA-99" / "w.feature"
    assert canonical.is_file()
    assert "Feature: Z" in canonical.read_text(encoding="utf-8")


def test_clear_story_feature_files(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    get_settings.cache_clear()
    session_id = "s2"
    story_id = "st2"
    d = tmp_path / "behave" / "features" / session_id / story_id
    d.mkdir(parents=True)
    old = d / "old.feature"
    old.write_text("old", encoding="utf-8")
    clear_story_feature_files(session_id, story_id)
    assert not old.exists()


def test_persist_rejects_invalid_feature_step(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    get_settings.cache_clear()
    with pytest.raises(ValueError, match="Gherkin validation failed"):
        persist_feature_files_from_output(
            session_id="s",
            story_id="t",
            files=[
                {
                    "path": "behave/features/s/t/bad.feature",
                    "content": "Feature: X\n  Scenario: Y\n  Given not a whitelisted step\n",
                }
            ],
        )


def test_clear_session_workspace_removes_stories_and_reports(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    get_settings.cache_clear()
    session_id = "sess-clear"
    # Old story from a prior run
    old_story = tmp_path / "behave" / "features" / session_id / "OLD-KEY"
    old_story.mkdir(parents=True)
    (old_story / "stale.feature").write_text("Feature: Stale", encoding="utf-8")
    (tmp_path / "behave" / "features" / session_id / "session_metadata.json").write_text(
        '{"session_id": "sess-clear", "created_at": "2020-01-01T00:00:00Z"}', encoding="utf-8"
    )
    rep = tmp_path / "behave" / "reports" / session_id
    rep.mkdir(parents=True)
    (rep / "report.json").write_text("[]", encoding="utf-8")

    clear_session_workspace(session_id)

    assert not old_story.exists()
    assert (tmp_path / "behave" / "features" / session_id / "session_metadata.json").is_file()
    assert not (tmp_path / "behave" / "reports" / session_id).exists()

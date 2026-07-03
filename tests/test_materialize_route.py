from unittest.mock import patch

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import create_app


@pytest.mark.asyncio
async def test_materialize_tests_from_db_writes_features(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    fake_rows = [
        {
            "oid": "o1",
            "name": "Ping",
            "method": "GET",
            "endpoint": "/ping",
            "expected_status": 200,
            "payloads": {},
            "assertions": [],
            "last_status": "passed",
            "execution_uid": "e1",
            "request_json": {},
            "response_json": {},
        }
    ]

    with patch("app.jira_feature_file_payloads.get_jira_feature_sources", return_value=[]), patch(
        "app.routes_qa.get_test_cases_for_jira_key", return_value=fake_rows
    ):
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/qa/materialize-tests-from-db",
                json={
                    "session_id": "sess-m",
                    "story_id": "STORY-1",
                    "issue_key": "PROJ-1",
                },
            )
    assert resp.status_code == 200
    body = resp.json()
    assert body["output"]["issue_key"] == "PROJ-1"
    assert len(body["output"]["files"]) == 1
    written = tmp_path / "behave" / "features" / "sess-m" / "STORY-1"
    assert written.is_dir()
    feat = list(written.glob("*.feature"))
    assert len(feat) == 1
    assert "Given the request method is \"GET\"" in feat[0].read_text(encoding="utf-8")


@pytest.mark.asyncio
async def test_materialize_tests_from_db_400_when_nothing_materializable(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    with patch("app.jira_feature_file_payloads.get_jira_feature_sources", return_value=[]), patch(
        "app.routes_qa.get_test_cases_for_jira_key", return_value=[{"oid": "1", "name": "x"}]
    ):
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/qa/materialize-tests-from-db",
                json={"session_id": "s", "story_id": "st", "issue_key": "K-1"},
            )
    assert resp.status_code == 400


@pytest.mark.asyncio
async def test_materialize_prefers_jira_feature_source_over_rows(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    stored = [
        {
            "file_name": "from_db.feature",
            "content": "Feature: FromDB\n  Scenario: S\n    Given the request method is \"GET\"\n",
        }
    ]

    with patch("app.jira_feature_file_payloads.get_jira_feature_sources", return_value=stored) as m_src:
        with patch("app.routes_qa.get_test_cases_for_jira_key") as m_tc:
            app = create_app()
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://test") as client:
                resp = await client.post(
                    "/api/qa/materialize-tests-from-db",
                    json={
                        "session_id": "sess-blob",
                        "story_id": "STORY-9",
                        "issue_key": "PROJ-9",
                    },
                )
    assert m_src.called
    assert not m_tc.called
    assert resp.status_code == 200
    body = resp.json()
    assert "restored_from_stored_feature_source" in (body["output"].get("materialize_warnings") or [])
    written = tmp_path / "behave" / "features" / "sess-blob" / "STORY-9" / "from_db.feature"
    assert written.is_file()
    assert written.read_text(encoding="utf-8").startswith("Feature: FromDB")

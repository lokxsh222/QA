from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import create_app

_MINIMAL_FEATURE = (
    "Feature: T\n  Scenario: S\n"
    '    Given the request method is "GET"\n'
    '    And the request endpoint is "/v1/health"\n'
    "    And the request body is empty\n"
    "    When the request is sent\n"
    "    Then the response status code should be 200\n"
)


@pytest.mark.asyncio
async def test_orchestrate_persists_files_and_returns_trimmed(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    fake_result = {
        "output": {
            "request_id": "r1",
            "session_id": "sess-x",
            "story_id": "story-y",
            "files": [
                {
                    "path": "behave/features/sess-x/story-y/out.feature",
                    "content": _MINIMAL_FEATURE,
                }
            ],
            "manifest": {"feature_files": ["behave/features/sess-x/story-y/out.feature"]},
        },
        "context": {},
        "metadata": {"execution_id": "e1", "workflow_id": "w", "lifecycle_state": "COMPLETED", "visited_nodes": []},
        "errors": [],
        "warnings": [],
    }

    with patch("app.routes_orchestrate.call_superagent_agent_execute", new_callable=AsyncMock) as m:
        m.return_value = (fake_result, None)
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/qa/orchestrate",
                json={
                    "request_id": "r1",
                    "task_id": "t1",
                    "thread_id": "th1",
                    "session_id": "sess-x",
                    "story_id": "story-y",
                    "api_base_url": "http://127.0.0.1:1",
                    "user_text": "spec",
                },
            )
    assert resp.status_code == 200
    body = resp.json()
    assert body["output"]["session_id"] == "sess-x"
    assert "agent_outputs" not in body
    written = tmp_path / "behave/features/sess-x/story-y/out.feature"
    assert written.is_file()


@pytest.mark.asyncio
async def test_orchestrate_clears_only_target_story_artifacts(monkeypatch, tmp_path):
    """Orchestrate removes only the target story folder; sibling stories and reports remain."""
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    session_id = "sess-x"
    other = tmp_path / "behave" / "features" / session_id / "other-story"
    other.mkdir(parents=True)
    (other / "old.feature").write_text("Feature: Old", encoding="utf-8")
    rep = tmp_path / "behave" / "reports" / session_id
    rep.mkdir(parents=True)
    (rep / "report.json").write_text("[]", encoding="utf-8")

    fake_result = {
        "output": {
            "request_id": "r1",
            "session_id": session_id,
            "story_id": "story-y",
            "files": [
                {
                    "path": f"behave/features/{session_id}/story-y/out.feature",
                    "content": _MINIMAL_FEATURE,
                }
            ],
            "manifest": {"feature_files": []},
        },
        "context": {},
        "metadata": None,
        "errors": [],
        "warnings": [],
    }

    with patch("app.routes_orchestrate.call_superagent_agent_execute", new_callable=AsyncMock) as m:
        m.return_value = (fake_result, None)
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/qa/orchestrate",
                json={
                    "request_id": "r1",
                    "task_id": "t1",
                    "thread_id": "th1",
                    "session_id": session_id,
                    "story_id": "story-y",
                    "api_base_url": "http://127.0.0.1:1",
                    "user_text": "spec",
                },
            )
    assert resp.status_code == 200
    assert other.exists()
    assert (other / "old.feature").is_file()
    assert (tmp_path / "behave" / "reports" / session_id / "report.json").is_file()
    written = tmp_path / f"behave/features/{session_id}/story-y/out.feature"
    assert written.is_file()


@pytest.mark.asyncio
async def test_orchestrate_superagent_error(monkeypatch):
    monkeypatch.setenv("WORKSPACE_ROOT", "/tmp/ws")
    from app.config import get_settings

    get_settings.cache_clear()

    with patch("app.routes_orchestrate.call_superagent_agent_execute", new_callable=AsyncMock) as m:
        m.return_value = (None, {"code": -32000, "message": "boom", "data": {}})
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/qa/orchestrate",
                json={
                    "request_id": "r1",
                    "task_id": "t1",
                    "thread_id": "th1",
                    "session_id": "s",
                    "story_id": "st",
                    "api_base_url": "http://x",
                    "user_text": "x",
                },
            )
    assert resp.status_code == 502


@pytest.mark.asyncio
async def test_orchestrate_superagent_top_level_error(monkeypatch):
    monkeypatch.setenv("WORKSPACE_ROOT", "/tmp/ws")
    from app.config import get_settings

    get_settings.cache_clear()

    with patch("app.routes_orchestrate.call_superagent_agent_execute", new_callable=AsyncMock) as m:
        m.return_value = (
            {
                "output": {},
                "context": {},
                "error": "Cannot connect to sub-agent at http://127.0.0.1:8001/rpc",
                "metadata": {"execution_id": "exec-1"},
                "errors": [],
                "warnings": [],
            },
            None,
        )
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/qa/orchestrate",
                json={
                    "request_id": "r1",
                    "task_id": "t1",
                    "thread_id": "th1",
                    "session_id": "s",
                    "story_id": "st",
                    "api_base_url": "http://x",
                    "user_text": "x",
                },
            )
    assert resp.status_code == 502
    assert "127.0.0.1:8001" in resp.json()["detail"]["message"]


@pytest.mark.asyncio
async def test_orchestrate_passes_qa_generation_refinement_to_superagent(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    fake_result = {
        "output": {
            "request_id": "r1",
            "session_id": "sess-r",
            "story_id": "story-r",
            "files": [],
            "manifest": {},
        },
        "context": {},
        "metadata": None,
        "errors": [],
        "warnings": [],
    }

    with patch("app.routes_orchestrate.call_superagent_agent_execute", new_callable=AsyncMock) as rpc_m:
        rpc_m.return_value = (fake_result, None)
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/qa/orchestrate",
                json={
                    "request_id": "r1",
                    "task_id": "t1",
                    "thread_id": "th1",
                    "session_id": "sess-r",
                    "story_id": "story-r",
                    "api_base_url": "http://127.0.0.1:1",
                    "user_text": "spec",
                    "qa_generation_refinement": "Add more negative API tests.",
                },
            )
    assert resp.status_code == 200
    rpc_m.assert_called_once()
    sent_inp = rpc_m.call_args[0][0]
    assert sent_inp.get("qa_generation_refinement") == "Add more negative API tests."


@pytest.mark.asyncio
async def test_orchestrate_passes_accumulate_fields_to_superagent(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    fake_result = {
        "output": {
            "request_id": "r1",
            "session_id": "sess-a",
            "story_id": "story-a",
            "files": [],
            "manifest": {},
        },
        "context": {},
        "metadata": None,
        "errors": [],
        "warnings": [],
    }

    prior = [{"name": "t", "method": "GET", "path": "/a"}]

    with patch("app.routes_orchestrate.call_superagent_agent_execute", new_callable=AsyncMock) as rpc_m:
        rpc_m.return_value = (fake_result, None)
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/qa/orchestrate",
                json={
                    "request_id": "r1",
                    "task_id": "t1",
                    "thread_id": "th1",
                    "session_id": "sess-a",
                    "story_id": "story-a",
                    "api_base_url": "http://127.0.0.1:1",
                    "user_text": "spec",
                    "qa_accumulate_intents": True,
                    "prior_intent_plan": prior,
                },
            )
    assert resp.status_code == 200
    rpc_m.assert_called_once()
    sent_inp = rpc_m.call_args[0][0]
    assert sent_inp.get("qa_accumulate_intents") is True
    assert sent_inp.get("prior_intent_plan") == prior


@pytest.mark.asyncio
async def test_orchestrate_passes_qa_scenario_ai_edit_to_superagent(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    fake_result = {
        "output": {
            "request_id": "r1",
            "session_id": "sess-ai",
            "story_id": "story-ai",
            "files": [],
            "manifest": {},
        },
        "context": {},
        "metadata": None,
        "errors": [],
        "warnings": [],
    }

    prior = [{"name": "S1", "method": "GET", "path": "/api/x"}]
    ai_edit = {
        "scenario_name": "S1",
        "scenario_gherkin": 'Given the request method is "GET"\n',
        "feature_file": "x.feature",
    }

    with patch("app.routes_orchestrate.call_superagent_agent_execute", new_callable=AsyncMock) as rpc_m:
        rpc_m.return_value = (fake_result, None)
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/qa/orchestrate",
                json={
                    "request_id": "r1",
                    "task_id": "t1",
                    "thread_id": "th1",
                    "session_id": "sess-ai",
                    "story_id": "story-ai",
                    "api_base_url": "http://127.0.0.1:1",
                    "user_text": "spec",
                    "qa_generation_refinement": "Add 401 check.",
                    "prior_intent_plan": prior,
                    "qa_scenario_ai_edit": ai_edit,
                },
            )
    assert resp.status_code == 200
    rpc_m.assert_called_once()
    sent_inp = rpc_m.call_args[0][0]
    assert sent_inp.get("qa_generation_refinement") == "Add 401 check."
    assert sent_inp.get("prior_intent_plan") == prior
    assert sent_inp.get("qa_scenario_ai_edit") == ai_edit


@pytest.mark.asyncio
async def test_orchestrate_merge_injects_db_rows_from_db(monkeypatch, tmp_path):
    """When qa_merge_saved_tests and issue_key are set, BFF fetches rows if client omitted them."""
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    fake_rows = [{"name": "saved", "method": "GET", "endpoint": "/v1/x"}]
    fake_result = {
        "output": {
            "request_id": "r1",
            "session_id": "sess-m",
            "story_id": "story-m",
            "files": [],
            "manifest": {},
            "qa_reuse_summary": {"reused": 1, "new": 0, "coverage_sufficient": True},
        },
        "context": {},
        "metadata": None,
        "errors": [],
        "warnings": [],
    }

    with patch("app.routes_orchestrate.file_payloads_from_jira_feature_table", return_value=[]):
        with patch("app.routes_orchestrate.get_test_cases_for_jira_key", return_value=fake_rows) as fetch_m:
            with patch("app.routes_orchestrate.call_superagent_agent_execute", new_callable=AsyncMock) as rpc_m:
                rpc_m.return_value = (fake_result, None)
                app = create_app()
                transport = ASGITransport(app=app)
                async with AsyncClient(transport=transport, base_url="http://test") as client:
                    resp = await client.post(
                        "/api/qa/orchestrate",
                        json={
                            "request_id": "r1",
                            "task_id": "t1",
                            "thread_id": "th1",
                            "session_id": "sess-m",
                            "story_id": "story-m",
                            "api_base_url": "http://127.0.0.1:1",
                            "user_text": "spec",
                            "issue_key": "PROJ-99",
                            "qa_merge_saved_tests": True,
                        },
                    )
    assert resp.status_code == 200
    body = resp.json()
    qrs = body["output"].get("qa_reuse_summary") or {}
    assert qrs.get("reused_scenarios") == 1
    assert qrs.get("new_scenarios") == 0
    fetch_m.assert_called_once_with("PROJ-99")
    rpc_m.assert_called_once()
    sent_inp, kwargs = rpc_m.call_args[0][0], rpc_m.call_args[1]
    assert sent_inp["qa_merge_saved_tests"] is True
    assert sent_inp["issue_key"] == "PROJ-99"
    assert sent_inp["db_test_case_rows"] == fake_rows
    assert kwargs.get("context") is not None


@pytest.mark.asyncio
async def test_orchestrate_merge_prefers_jira_feature_table_over_llm_files(
    monkeypatch, tmp_path,
):
    """When reuse summary is all-DB, persisted .feature text comes from jira_feature_source payloads."""
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    db_content = (
        "Feature: FromJiraTable\n  Scenario: S\n"
        '    Given the request method is "GET"\n'
        '    And the request endpoint is "/v1/health"\n'
        "    And the request body is empty\n"
        "    When the request is sent\n"
        "    Then the response status code should be 200\n"
    )
    table_files = [
        {
            "path": "behave/features/sess-m/story-m/from_table.feature",
            "content": db_content,
        }
    ]

    fake_result = {
        "output": {
            "request_id": "r1",
            "session_id": "sess-m",
            "story_id": "story-m",
            "files": [
                {
                    "path": "behave/features/sess-m/story-m/wrong.feature",
                    "content": "Feature: LLMWrong\n  Scenario: X\n    Given the request method is \"POST\"\n",
                }
            ],
            "manifest": {"feature_files": ["behave/features/sess-m/story-m/wrong.feature"]},
            "qa_reuse_summary": {"reused": 3, "new": 0, "coverage_sufficient": True},
        },
        "context": {},
        "metadata": None,
        "errors": [],
        "warnings": [],
    }

    with patch(
        "app.routes_orchestrate.file_payloads_from_jira_feature_table",
        return_value=table_files,
    ) as m_table:
        with patch("app.routes_orchestrate.call_superagent_agent_execute", new_callable=AsyncMock) as rpc_m:
            rpc_m.return_value = (fake_result, None)
            app = create_app()
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://test") as client:
                resp = await client.post(
                    "/api/qa/orchestrate",
                    json={
                        "request_id": "r1",
                        "task_id": "t1",
                        "thread_id": "th1",
                        "session_id": "sess-m",
                        "story_id": "story-m",
                        "api_base_url": "http://127.0.0.1:1",
                        "user_text": "spec",
                        "issue_key": "PROJ-99",
                        "qa_merge_saved_tests": True,
                    },
                )

    assert resp.status_code == 200
    m_table.assert_called_once()
    body = resp.json()
    qrs = body["output"].get("qa_reuse_summary") or {}
    assert qrs.get("reused_scenarios") == 1
    assert qrs.get("new_scenarios") == 0
    assert body["output"]["files"] == table_files
    written = tmp_path / "behave" / "features" / "sess-m" / "story-m" / "from_table.feature"
    assert written.is_file()
    assert "FromJiraTable" in written.read_text(encoding="utf-8")
    wrong = tmp_path / "behave" / "features" / "sess-m" / "story-m" / "wrong.feature"
    assert not wrong.exists()


@pytest.mark.asyncio
async def test_orchestrate_staged_preview_skips_clear_and_persist(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    session_id = "sess-st"
    story_id = "story-st"
    story_path = tmp_path / "behave" / "features" / session_id / story_id
    story_path.mkdir(parents=True)
    sentinel = story_path / "existing.feature"
    sentinel.write_text(_MINIMAL_FEATURE, encoding="utf-8")

    fake_result = {
        "output": {
            "request_id": "r1",
            "session_id": session_id,
            "story_id": story_id,
            "intent_plan": [
                {"name": "db1", "origin": "db", "method": "GET", "path": "/a"},
                {"name": "new1", "origin": "new", "method": "POST", "path": "/b"},
            ],
            "files": [{"path": "out.feature", "content": _MINIMAL_FEATURE}],
            "qa_reuse_summary": {"reused": 1, "new": 1},
            "manifest": {"feature_files": ["out.feature"]},
        },
        "context": {},
        "metadata": {},
        "errors": [],
        "warnings": [],
    }

    clear_m = MagicMock()
    persist_m = MagicMock()
    fc_m = AsyncMock(return_value=([{"path": "p.feature", "content": _MINIMAL_FEATURE}], None))

    with patch("app.routes_orchestrate.call_superagent_agent_execute", new_callable=AsyncMock) as rpc_m:
        rpc_m.return_value = (fake_result, None)
        with patch("app.routes_orchestrate.clear_story_workspace_tree", clear_m):
            with patch("app.routes_orchestrate.persist_feature_files_from_output", persist_m):
                with patch("app.routes_orchestrate.call_feature_creation_for_intent_plan", fc_m):
                    app = create_app()
                    transport = ASGITransport(app=app)
                    async with AsyncClient(transport=transport, base_url="http://test") as client:
                        resp = await client.post(
                            "/api/qa/orchestrate",
                            json={
                                "request_id": "r1",
                                "task_id": "t1",
                                "thread_id": "th1",
                                "session_id": session_id,
                                "story_id": story_id,
                                "api_base_url": "http://127.0.0.1:1",
                                "user_text": "spec",
                                "qa_staged_merge_preview": True,
                            },
                        )
    assert resp.status_code == 200
    clear_m.assert_not_called()
    persist_m.assert_not_called()
    assert sentinel.is_file()
    body = resp.json()
    assert body["output"]["files"] == []
    assert body["output"].get("qa_staged_merge_preview") is True
    assert len(body["output"]["additional_intent_plan"]) == 1
    assert body["output"]["additional_intent_plan"][0].get("name") == "new1"
    assert len(body["output"]["additional_files"]) == 1
    rpc_m.assert_called_once()
    sent_inp = rpc_m.call_args[0][0]
    assert "qa_staged_merge_preview" not in sent_inp
    fc_m.assert_called_once()


@pytest.mark.asyncio
async def test_merge_staged_features_appends_to_existing_feature(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    session_id = "sess-ap"
    story_id = "story-ap"
    story_path = tmp_path / "behave" / "features" / session_id / story_id
    story_path.mkdir(parents=True)
    base = story_path / "api.feature"
    base.write_text(_MINIMAL_FEATURE, encoding="utf-8")

    extra = (
        "Feature: StagedPreview\n"
        "  Scenario: NewStaged\n"
        '    Given the request method is "GET"\n'
        '    And the request endpoint is "/v1/other"\n'
        "    And the request body is empty\n"
        "    When the request is sent\n"
        "    Then the response status code should be 200\n"
    )

    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/qa/merge-staged-features",
            json={
                "session_id": session_id,
                "story_id": story_id,
                "files": [{"path": "preview.feature", "content": extra}],
            },
        )
    assert resp.status_code == 200
    body = resp.json()
    assert "feature_snapshots" in body
    assert isinstance(body["feature_snapshots"], list)
    assert len(body["feature_snapshots"]) >= 1
    merged = base.read_text(encoding="utf-8")
    assert "Scenario: S" in merged
    assert "Scenario: NewStaged" in merged

from __future__ import annotations

import json
from unittest.mock import patch

from unittest.mock import patch

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import create_app


def test_behave_run_context_json_formatter_outfile_before_plain(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings
    from app.run_behave import build_behave_run_context

    monkeypatch.setattr(
        "app.run_behave.resolve_execution_base_for_sut",
        lambda sut_url, **kwargs: sut_url,
    )
    get_settings.cache_clear()
    root = tmp_path.resolve()
    sess = "sess-order-test"
    feat_dir = root / "behave" / "features" / sess
    feat_dir.mkdir(parents=True)
    (feat_dir / "a.feature").write_text("Feature: A\n  Scenario: B\n    Given x\n", encoding="utf-8")
    ctx = build_behave_run_context(api_base_url="http://127.0.0.1:9", session_id=sess, meta={})
    cmd = ctx.command
    ij = cmd.index("json.pretty")
    io = cmd.index("-o")
    ip = cmd.index("plain")
    assert ij < io < ip


def test_behave_run_context_scopes_to_story_folders(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings
    from app.run_behave import build_behave_run_context

    monkeypatch.setattr(
        "app.run_behave.resolve_execution_base_for_sut",
        lambda sut_url, **kwargs: sut_url,
    )
    get_settings.cache_clear()
    root = tmp_path.resolve()
    sess = "sess-scope-test"
    d_a = root / "behave" / "features" / sess / "PROJ-A"
    d_b = root / "behave" / "features" / sess / "PROJ-B"
    d_a.mkdir(parents=True)
    d_b.mkdir(parents=True)
    (d_a / "a.feature").write_text("Feature: A\n  Scenario: B\n    Given x\n", encoding="utf-8")
    (d_b / "b.feature").write_text("Feature: B\n  Scenario: C\n    Given y\n", encoding="utf-8")
    ctx = build_behave_run_context(
        api_base_url="http://127.0.0.1:9",
        session_id=sess,
        meta={},
        story_scope_ids=["PROJ-A"],
    )
    cmd = ctx.command
    bi = cmd.index("behave")
    paths: list[str] = []
    j = bi + 1
    while j < len(cmd) and cmd[j] != "-f":
        paths.append(cmd[j])
        j += 1
    assert paths == [f"features/{sess}/PROJ-A"]


def test_behave_run_context_scopes_multiple_story_folders(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings
    from app.run_behave import build_behave_run_context

    monkeypatch.setattr(
        "app.run_behave.resolve_execution_base_for_sut",
        lambda sut_url, **kwargs: sut_url,
    )
    get_settings.cache_clear()
    root = tmp_path.resolve()
    sess = "sess-multi"
    d_a = root / "behave" / "features" / sess / "PROJ-A"
    d_b = root / "behave" / "features" / sess / "PROJ-B"
    d_a.mkdir(parents=True)
    d_b.mkdir(parents=True)
    (d_a / "a.feature").write_text("Feature: A\n  Scenario: B\n    Given x\n", encoding="utf-8")
    (d_b / "b.feature").write_text("Feature: B\n  Scenario: C\n    Given y\n", encoding="utf-8")
    ctx = build_behave_run_context(
        api_base_url="http://127.0.0.1:9",
        session_id=sess,
        meta={},
        story_scope_ids=["PROJ-A", "PROJ-B"],
    )
    cmd = ctx.command
    bi = cmd.index("behave")
    paths: list[str] = []
    j = bi + 1
    while j < len(cmd) and cmd[j] != "-f":
        paths.append(cmd[j])
        j += 1
    assert paths == [f"features/{sess}/PROJ-A", f"features/{sess}/PROJ-B"]


def test_behave_run_context_adds_scenario_name_filters(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings
    from app.run_behave import build_behave_run_context

    monkeypatch.setattr(
        "app.run_behave.resolve_execution_base_for_sut",
        lambda sut_url, **kwargs: sut_url,
    )
    get_settings.cache_clear()
    root = tmp_path.resolve()
    sess = "sess-names"
    d_a = root / "behave" / "features" / sess / "PROJ-A"
    d_a.mkdir(parents=True)
    (d_a / "a.feature").write_text("Feature: A\n  Scenario: One\n    Given x\n", encoding="utf-8")
    ctx = build_behave_run_context(
        api_base_url="http://127.0.0.1:9",
        session_id=sess,
        meta={},
        story_scope_ids=["PROJ-A"],
        scenario_name_filters=["One", " Two "],
    )
    cmd = ctx.command
    n_indices = [i for i, x in enumerate(cmd) if x == "-n"]
    names = [cmd[i + 1] for i in n_indices]
    assert names == ["One", "Two"]


def test_behave_run_context_resolves_dashboard_execution_base(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings
    from app.run_behave import build_behave_run_context

    get_settings.cache_clear()
    root = tmp_path.resolve()
    sess = "sess-dashboard-base"
    feat_dir = root / "behave" / "features" / sess
    feat_dir.mkdir(parents=True)
    (feat_dir / "a.feature").write_text("Feature: A\n  Scenario: B\n    Given x\n", encoding="utf-8")

    sut_url = "https://az-qa.phtn.ai/dashboard-service"
    execution_base = "https://az-qa.phtn.ai"
    with patch(
        "app.run_behave.resolve_execution_base_for_sut",
        return_value=execution_base,
    ):
        ctx = build_behave_run_context(api_base_url=sut_url, session_id=sess, meta={})

    assert ctx.sut_url == sut_url
    assert ctx.api_base_url == execution_base
    assert ctx.env["API_BASE_URL"] == execution_base
    assert ctx.env["SUT_URL"] == sut_url


@pytest.mark.asyncio
async def test_reports_latest_plain_text_report_400(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()
    from app.session_workspace import session_reports_dir

    sid = "sess-plain-report"
    rdir = session_reports_dir(sid)
    rdir.mkdir(parents=True, exist_ok=True)
    (rdir / "report.json").write_text("Feature: X\n", encoding="utf-8")
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/qa/reports/latest", params={"session_id": sid})
    assert resp.status_code == 400
    assert "plain-text" in (resp.json().get("detail") or "").lower()


@pytest.mark.asyncio
async def test_reports_latest_not_found(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/qa/reports/latest", params={"session_id": "s1"})
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_reports_latest_ok(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()
    from app.session_workspace import session_reports_dir

    sid = "sess-1"
    rdir = session_reports_dir(sid)
    rdir.mkdir(parents=True, exist_ok=True)
    (rdir / "report.json").write_text(json.dumps({"a": 1}), encoding="utf-8")
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/qa/reports/latest", params={"session_id": sid})
    assert resp.status_code == 200
    assert resp.json() == {"a": 1}


@pytest.mark.asyncio
async def test_reports_latest_empty_file_400(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()
    from app.session_workspace import session_reports_dir

    sid = "sess-empty-report"
    rdir = session_reports_dir(sid)
    rdir.mkdir(parents=True, exist_ok=True)
    (rdir / "report.json").write_text("", encoding="utf-8")
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/qa/reports/latest", params={"session_id": sid})
    assert resp.status_code == 400
    assert "empty" in (resp.json().get("detail") or "").lower()


@pytest.mark.asyncio
async def test_run_tests_mocked(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    fake = {
        "returncode": 0,
        "stdout": "ok",
        "stderr": "",
        "run_id": "r1",
        "report_json_path": "/tmp/r.json",
        "duration_ms": 10,
    }

    with (
        patch("app.routes_qa.run_behave_in_session", return_value=fake),
        patch(
            "app.routes_qa.persist_behave_run_results",
            return_value={"persisted": False, "reason": "no_report"},
        ),
    ):
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/qa/run-tests",
                json={"session_id": "s1", "api_base_url": "http://127.0.0.1:1"},
            )
    assert resp.status_code == 200
    b = resp.json()
    assert b["stdout"] == "ok"
    assert b["returncode"] == 0


@pytest.mark.asyncio
async def test_run_tests_stream_mocked(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    async def fake_stream(**kwargs):
        yield ("line", "stdout", "line1")
        yield ("line", "stdout", "line2")
        yield ("line", "stderr", "warn1")
        yield (
            "result",
            {
                "returncode": 0,
                "stdout": "line1\nline2\n",
                "stderr": "warn1\n",
                "run_id": "r1",
                "report_json_path": "/tmp/r.json",
                "duration_ms": 10,
            },
        )

    with (
        patch("app.routes_qa.async_stream_behave_in_session", fake_stream),
        patch(
            "app.routes_qa.persist_behave_run_results",
            return_value={"persisted": False, "reason": "no_report"},
        ),
    ):
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/qa/run-tests/stream",
                json={"session_id": "s1", "api_base_url": "http://127.0.0.1:1"},
            )
    assert resp.status_code == 200
    assert "ndjson" in resp.headers.get("content-type", "").lower() or "json" in resp.headers.get(
        "content-type", ""
    )
    events = [json.loads(line) for line in resp.text.splitlines() if line.strip()]
    assert events[0] == {"type": "log", "line": "line1", "channel": "stdout"}
    assert events[1] == {"type": "log", "line": "line2", "channel": "stdout"}
    assert events[2] == {"type": "log", "line": "warn1", "channel": "stderr"}
    done = events[-1]
    assert done["type"] == "done"
    assert done["returncode"] == 0
    assert "persistence" in done


@pytest.mark.asyncio
async def test_run_tests_stream_validation_error_ndjson(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/qa/run-tests/stream",
            json={"session_id": "   ", "api_base_url": "http://127.0.0.1:1"},
        )
    assert resp.status_code == 200
    ev = json.loads(resp.text.strip().splitlines()[0])
    assert ev["type"] == "error"
    assert "session_id" in (ev.get("message") or "").lower()


@pytest.mark.asyncio
async def test_features_download_ok(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()
    from app.session_workspace import story_dir

    d = story_dir("sess-1", "STORY-1")
    d.mkdir(parents=True)
    (d / "a.feature").write_text("Feature: A", encoding="utf-8")
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get(
            "/api/features/download/all",
            params={"session_id": "sess-1", "story_id": "STORY-1"},
        )
    assert resp.status_code == 200
    assert resp.headers.get("content-type", "").startswith("application/zip")


@pytest.mark.asyncio
async def test_jira_projects_no_credentials(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("JIRA_BASE_URL", "")
    monkeypatch.setenv("JIRA_EMAIL", "")
    monkeypatch.setenv("JIRA_API_TOKEN", "")
    from app.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/jira/projects")
    assert resp.status_code == 200
    body = resp.json()
    assert body.get("jira_configured") is False
    assert body.get("projects") == []

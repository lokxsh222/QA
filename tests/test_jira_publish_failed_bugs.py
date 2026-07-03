from __future__ import annotations

import json
from unittest.mock import patch

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import create_app


@pytest.mark.asyncio
async def test_publish_failed_bugs_happy_path(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("JIRA_BASE_URL", "https://example.atlassian.net")
    monkeypatch.setenv("JIRA_EMAIL", "a@b.c")
    monkeypatch.setenv("JIRA_API_TOKEN", "tok")
    from app.config import get_settings

    get_settings.cache_clear()

    from app.session_workspace import session_reports_dir

    sid = "sess-bugs-1"
    rdir = session_reports_dir(sid)
    rdir.mkdir(parents=True, exist_ok=True)
    report = [
        {
            "name": "Feat A",
            "elements": [
                {
                    "type": "scenario",
                    "name": "S1",
                    "status": "failed",
                    "steps": [
                        {
                            "keyword": "Given ",
                            "name": "x",
                            "result": {"status": "failed", "error_message": "boom"},
                        }
                    ],
                },
                {
                    "type": "scenario",
                    "name": "S2",
                    "status": "error",
                    "steps": [],
                },
            ],
        }
    ]
    (rdir / "report.json").write_text(json.dumps(report), encoding="utf-8")

    posts: list[tuple[str, dict]] = []
    issue_n = {"n": 0}

    class FakeResp:
        def __init__(self, status: int, body: dict | None = None, text: str = ""):
            self.status_code = status
            self._body = body or {}
            self.text = text

        def json(self) -> dict:
            return self._body

    class FakeClient:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return None

        async def post(self, url: str, **kwargs):
            posts.append((url, kwargs))
            if url.rstrip("/").endswith("/issue") and "/attachments" not in url:
                issue_n["n"] += 1
                return FakeResp(201, {"key": f"QA-{500 + issue_n['n']}"})
            if "/issueLink" in url:
                return FakeResp(201, {})
            if "/attachments" in url:
                return FakeResp(200, [{"filename": "x.txt"}])
            return FakeResp(404, {}, "unexpected")

    with patch("app.routes_jira_xray.httpx.AsyncClient", side_effect=lambda *a, **k: FakeClient()):
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/jira/publish-failed-bugs",
                json={"session_id": sid, "story_key": "QA-100"},
            )

    assert resp.status_code == 200
    body = resp.json()
    assert body["success"] is True
    assert len(body["created"]) == 2
    assert {c["issue_key"] for c in body["created"]} == {"QA-501", "QA-502"}
    assert len(posts) == 8


@pytest.mark.asyncio
async def test_publish_failed_bugs_prefers_inline_behave_report(monkeypatch, tmp_path):
    """Disk report.json can lag after partial reruns; client sends merged behave_report."""
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("JIRA_BASE_URL", "https://example.atlassian.net")
    monkeypatch.setenv("JIRA_EMAIL", "a@b.c")
    monkeypatch.setenv("JIRA_API_TOKEN", "tok")
    from app.config import get_settings

    get_settings.cache_clear()

    from app.session_workspace import session_reports_dir

    sid = "sess-bugs-inline-1"
    rdir = session_reports_dir(sid)
    rdir.mkdir(parents=True, exist_ok=True)
    stale_disk = [
        {
            "name": "Stale",
            "elements": [
                {
                    "type": "scenario",
                    "name": "OnlyOnDisk",
                    "status": "failed",
                    "steps": [{"keyword": "Given ", "name": "x", "result": {"status": "failed"}}],
                },
            ],
        },
    ]
    (rdir / "report.json").write_text(json.dumps(stale_disk), encoding="utf-8")

    inline_two = [
        {
            "name": "Merged",
            "elements": [
                {
                    "type": "scenario",
                    "name": "FromClientOne",
                    "status": "failed",
                    "steps": [{"keyword": "Given ", "name": "a", "result": {"status": "failed"}}],
                },
                {
                    "type": "scenario",
                    "name": "FromClientTwo",
                    "status": "failed",
                    "steps": [{"keyword": "Given ", "name": "b", "result": {"status": "failed"}}],
                },
            ],
        }
    ]

    posts: list[tuple[str, dict]] = []
    issue_n = {"n": 410}

    class FakeResp:
        def __init__(self, status: int, body: dict | None = None, text: str = "") -> None:
            self.status_code = status
            self._body = body or {}
            self.text = text

        def json(self) -> dict:
            return self._body

    class FakeClient:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return None

        async def post(self, url: str, **kwargs):
            posts.append((url, kwargs))
            if url.rstrip("/").endswith("/issue") and "/attachments" not in url:
                issue_n["n"] += 1
                return FakeResp(201, {"key": f"QA-{issue_n['n']}"})
            if "/issueLink" in url:
                return FakeResp(201, {})
            if "/attachments" in url:
                return FakeResp(200, [{"filename": "x.txt"}])
            return FakeResp(404, {}, "unexpected")

    with patch("app.routes_jira_xray.httpx.AsyncClient", side_effect=lambda *a, **k: FakeClient()):
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/jira/publish-failed-bugs",
                json={"session_id": sid, "story_key": "QA-100", "behave_report": inline_two},
            )

    assert resp.status_code == 200
    body = resp.json()
    assert body["success"] is True
    assert sorted(c["scenario"] for c in body["created"]) == ["FromClientOne", "FromClientTwo"]
    issue_posts = [p for p in posts if p[0].rstrip("/").endswith("/issue") and "/attachments" not in p[0]]
    assert len(issue_posts) == 2
    attach_posts = [p for p in posts if "/attachments" in p[0]]
    assert len(attach_posts) == 4


@pytest.mark.asyncio
async def test_publish_failed_bugs_no_failures_400(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("JIRA_BASE_URL", "https://example.atlassian.net")
    monkeypatch.setenv("JIRA_EMAIL", "a@b.c")
    monkeypatch.setenv("JIRA_API_TOKEN", "tok")
    from app.config import get_settings

    get_settings.cache_clear()

    from app.session_workspace import session_reports_dir

    sid = "sess-bugs-2"
    rdir = session_reports_dir(sid)
    rdir.mkdir(parents=True, exist_ok=True)
    report = [
        {
            "name": "Feat A",
            "elements": [
                {"type": "scenario", "name": "S1", "status": "passed", "steps": []},
            ],
        }
    ]
    (rdir / "report.json").write_text(json.dumps(report), encoding="utf-8")

    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/jira/publish-failed-bugs",
            json={"session_id": sid, "story_key": "QA-100"},
        )
    assert resp.status_code == 400
    assert "failed" in (resp.json().get("error") or "").lower()

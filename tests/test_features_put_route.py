from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import create_app


MINIMAL_VALID = (
    "Feature: X\n  Scenario: Y\n"
    '    Given the request method is "GET"\n'
    '    And the request endpoint is "/v1/health"\n'
    "    And the request body is empty\n"
    "    When the request is sent\n"
    "    Then the response status code should be 200\n"
)


@pytest.mark.asyncio
async def test_put_feature_file_ok(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.put(
            "/api/features/file",
            json={
                "session_id": "sess-put",
                "story_id": "STORY-1",
                "file_name": "api.feature",
                "content": MINIMAL_VALID,
            },
        )
    assert resp.status_code == 200
    body = resp.json()
    assert body.get("ok") is True
    assert "content" in body
    p = tmp_path / "behave" / "features" / "sess-put" / "STORY-1" / "api.feature"
    assert p.is_file()
    assert "Feature: X" in p.read_text(encoding="utf-8")


@pytest.mark.asyncio
async def test_put_feature_file_validation_error(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.put(
            "/api/features/file",
            json={
                "session_id": "sess-put",
                "story_id": "STORY-1",
                "file_name": "bad.feature",
                "content": "Feature: X\n  Scenario: Y\n  Given not a whitelisted step\n",
            },
        )
    assert resp.status_code == 400
    assert "Gherkin validation failed" in (resp.json().get("detail") or "")


@pytest.mark.asyncio
async def test_put_feature_file_rejects_path_in_file_name(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.put(
            "/api/features/file",
            json={
                "session_id": "sess-put",
                "story_id": "STORY-1",
                "file_name": "../evil.feature",
                "content": MINIMAL_VALID,
            },
        )
    assert resp.status_code == 400
    assert "basename" in (resp.json().get("detail") or "").lower()

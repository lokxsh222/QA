"""
Opt-in integration test against a running superagent.

Run: LIVE_SUPERAGENT=1 pytest -m live -q
Requires superagent on SUPERAGENT_URL (default http://127.0.0.1:5001) and subagents.
"""

import os

import pytest

pytestmark = pytest.mark.live


@pytest.mark.asyncio
async def test_live_orchestrate_skipped_by_default():
    if os.environ.get("LIVE_SUPERAGENT") != "1":
        pytest.skip("Set LIVE_SUPERAGENT=1 to run against a real superagent")

    from httpx import ASGITransport, AsyncClient

    from app.main import create_app

    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test", timeout=600.0) as client:
        resp = await client.post(
            "/api/qa/orchestrate",
            json={
                "request_id": "live-req",
                "task_id": "live-task",
                "thread_id": "live-thread",
                "session_id": "live-session",
                "story_id": "live-story",
                "api_base_url": os.environ.get("LIVE_SUT_URL", "http://127.0.0.1:4000"),
                "user_text": os.environ.get("LIVE_USER_TEXT", "minimal spec"),
            },
        )
    assert resp.status_code in (200, 400, 502)

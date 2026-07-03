from __future__ import annotations

from app.jira_failed_bugs import (
    bug_description_adf,
    failure_digest_lines,
    resolve_scenario_video_filename,
    scenario_steps_summary,
)


def test_failure_digest_web_app_default_message():
    element = {
        "status": "failed",
        "steps": [
            {
                "keyword": "When ",
                "name": "Web App Playwright run",
                "result": {"status": "failed", "duration": 0},
            }
        ],
    }
    lines = failure_digest_lines(element)
    assert len(lines) == 1
    assert "Web App Playwright run" in lines[0]
    assert "Playwright" in lines[0]


def test_scenario_steps_summary_includes_status():
    element = {
        "steps": [
            {"keyword": "Given ", "name": "the app is loaded", "result": {"status": "passed"}},
            {"keyword": "When ", "name": "Web App Playwright run", "result": {"status": "failed"}},
        ]
    }
    summary = scenario_steps_summary(element)
    assert summary == ["[PASSED] Given the app is loaded", "[FAILED] When Web App Playwright run"]


def test_resolve_scenario_video_filename():
    meta = {"scenario_videos": {"Sign-in screen": "page@abc.webm"}}
    assert resolve_scenario_video_filename(meta, "Sign-in screen") == "page@abc.webm"
    assert resolve_scenario_video_filename(meta, "sign-in screen") == "page@abc.webm"
    assert resolve_scenario_video_filename(meta, "Other") is None

    adf = bug_description_adf(
        feature_name="Frontend scenarios for POC-LOGIN-001",
        scenario_name="Sign-in screen layout and elements visible",
        status="failed",
        digest_text="When Web App Playwright run\nAssertion failed",
        story_key="PHTNAI13456-11565",
        element={
            "steps": [
                {"keyword": "Given ", "name": "the sign-in page", "result": {"status": "passed"}},
                {"keyword": "When ", "name": "Web App Playwright run", "result": {"status": "failed"}},
            ]
        },
        run_meta={"frontend_base_url": "http://127.0.0.1:3000", "source": "frontend-poc"},
        session_id="sess-1",
        feature_uri="features/sess-1/PHTNAI13456-11565/generated.feature",
    )
    content = adf["content"]
    headings = [c["content"][0]["text"] for c in content if c.get("type") == "heading"]
    assert "Automated test failure" in headings
    assert "Context" in headings
    assert "Scenario steps" in headings
    assert "Failure details" in headings
    assert "Environment" in headings

    flat = str(content)
    assert "PHTNAI13456-11565" in flat
    assert "frontend-poc" in flat

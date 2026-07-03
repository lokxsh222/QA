"""Tests for execute-step DB persistence (existing tables)."""

from __future__ import annotations

import json
from unittest.mock import patch

import pytest

from app.execution_persistence import (
    _error_message_from_scenario,
    _summarize_test_cases,
    persist_behave_run_results,
    persist_execution_result,
)


def test_summarize_test_cases():
    rows = [
        {"status": "passed"},
        {"status": "failed"},
        {"status": "skipped"},
    ]
    s = _summarize_test_cases(rows)
    assert s == {"total": 3, "passed": 1, "failed": 1, "skipped": 1}


def test_error_message_from_failed_step():
    scenario = {
        "steps": [
            {
                "name": "Then response",
                "result": {"status": "failed", "error_message": "Expected 200 got 500"},
            }
        ]
    }
    assert _error_message_from_scenario(scenario) == "Expected 200 got 500"


def test_persist_execution_result_calls_ingest():
    with patch("app.execution_persistence.ingest_snapshot") as ingest:
        ingest.return_value = {
            "jira_details_id": "j1",
            "test_case_ids": ["tc1"],
            "execution_ids": ["ex1"],
        }
        out = persist_execution_result(
            jira_details={"key": "PROJ-1"},
            test_cases=[
                {
                    "name": "Login",
                    "endpoint": "/login",
                    "payloads": {},
                    "intent_hash": "abc",
                    "execution_uid": "run-1::PROJ-1",
                    "status": "passed",
                }
            ],
            executions=[
                {
                    "execution_uid": "run-1::PROJ-1",
                    "response_json": {"summary": {"total": 1, "passed": 1, "failed": 0, "skipped": 0}},
                }
            ],
        )
    assert out["persisted"] is True
    assert out["execution_uid"] == "run-1::PROJ-1"
    ingest.assert_called_once()


def test_persist_behave_run_results_no_report(tmp_path, monkeypatch):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()
    out = persist_behave_run_results(session_id="sess-empty")
    assert out["persisted"] is False
    assert out["reason"] == "no_report"


def test_persist_behave_run_results_with_report(tmp_path, monkeypatch):
    monkeypatch.setenv("WORKSPACE_ROOT", str(tmp_path))
    from app.config import get_settings

    get_settings.cache_clear()

    reports = tmp_path / "behave" / "reports" / "sess1"
    reports.mkdir(parents=True)
    features = tmp_path / "behave" / "features" / "sess1" / "PROJ-1"
    features.mkdir(parents=True)
    (features / "test.feature").write_text(
        """
Feature: Login
  Scenario: User logs in
    Given the request method is "POST"
    And the request endpoint is "/login"
    When the response status code should be 200
""".strip(),
        encoding="utf-8",
    )
    report = [
        {
            "name": "Login",
            "elements": [
                {
                    "name": "User logs in",
                    "status": "passed",
                    "steps": [
                        {"name": 'the request method is "POST"', "result": {"status": "passed"}},
                        {
                            "name": 'the request endpoint is "/login"',
                            "result": {"status": "passed"},
                        },
                        {
                            "name": "the response status code should be 200",
                            "result": {"status": "passed"},
                        },
                    ],
                }
            ],
        }
    ]
    (reports / "report.json").write_text(json.dumps(report), encoding="utf-8")
    (reports / "run_meta.json").write_text(
        json.dumps(
            {
                "run_id": "run-abc",
                "returncode": 0,
                "api_base_url": "http://127.0.0.1:1",
                "started_at": "2026-01-01T00:00:00Z",
                "finished_at": "2026-01-01T00:01:00Z",
            }
        ),
        encoding="utf-8",
    )

    with patch("app.execution_persistence.ingest_snapshot") as ingest:
        ingest.return_value = {"jira_details_id": "j", "test_case_ids": ["t"], "execution_ids": ["e"]}
        out = persist_behave_run_results(
            session_id="sess1",
            story_ids=["PROJ-1"],
            jira_details_by_story={
                "PROJ-1": {"key": "PROJ-1", "summary": "Story", "description": "Desc " * 5}
            },
        )
    assert out["persisted"] is True
    assert out["summary"]["passed"] >= 1
    ingest.assert_called()

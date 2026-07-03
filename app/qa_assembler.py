from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

from app.config import get_settings
from app.db import compute_intent_hash
from app.session_workspace import session_dir, session_reports_dir, story_dir

StatusMap = {
    "passed": "passed",
    "failed": "failed",
    "skipped": "skipped",
    "undefined": "undefined",
}


def _reports_dir(session_id: str | None = None) -> Path:
    settings = get_settings()
    if session_id:
        return session_reports_dir(session_id)
    return Path(settings.WORKSPACE_ROOT).resolve() / "behave" / "reports"


def _load_report(session_id: str | None = None) -> list[dict[str, Any]]:
    report_path = _reports_dir(session_id) / "report.json"
    if not report_path.exists():
        return []
    try:
        return json.loads(report_path.read_text(encoding="utf-8"))
    except Exception:
        return []


def _run_uid(session_id: str | None = None) -> str:
    """Derive a run identifier so all executions in a run share one execution_uid."""
    reports_dir = _reports_dir(session_id)
    meta_path = reports_dir / "run_meta.json"
    if meta_path.exists():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            return meta.get("run_id") or "run-unknown"
        except Exception:
            pass
    report_path = reports_dir / "report.json"
    if report_path.exists():
        stat = report_path.stat()
        return f"run-{int(stat.st_mtime)}-{stat.st_size}"
    return "run-unknown"


def _load_run_meta(session_id: str | None = None) -> dict[str, Any]:
    meta_path = _reports_dir(session_id) / "run_meta.json"
    if not meta_path.exists():
        return {}
    try:
        return json.loads(meta_path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _load_dry_run_meta(session_id: str | None = None) -> dict[str, Any]:
    meta_path = _reports_dir(session_id) / "dry_run_meta.json"
    if not meta_path.exists():
        return {}
    try:
        return json.loads(meta_path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _extract_payload_from_step(step: dict[str, Any]) -> dict[str, Any]:
    table = step.get("table") or {}
    headings = table.get("headings") or []
    rows = table.get("rows") or []
    payload: dict[str, Any] = {}
    if len(headings) >= 2 and headings[0] == "key" and headings[1] == "value":
        for row in rows:
            if isinstance(row, list) and len(row) >= 2:
                payload[str(row[0])] = row[1]
    return payload


def _method_from_step(step_name: str, arguments: Sequence[Any]) -> str | None:
    m = re.search(r"the request method is\s+\"?([A-Za-z]+)\"?", step_name, re.I)
    if m:
        return m.group(1).upper()
    for arg in arguments:
        if str(arg.get("name") or "") == "method" and arg.get("value") is not None:
            return str(arg.get("value")).strip().upper()
    return None


def _parse_feature_json_body_block(lines: list[str], start_after: int) -> tuple[dict[str, Any] | None, int]:
    """Parse a JSON object from a Gherkin \"\"\" block following ``the request JSON body is:``."""
    n = len(lines)
    j = start_after
    while j < n and not lines[j].strip().startswith('"""'):
        j += 1
    if j >= n:
        return None, min(start_after + 1, n)
    j += 1
    parts: list[str] = []
    while j < n:
        s = lines[j]
        if '"""' in s:
            parts.append(s.split('"""', 1)[0])
            j += 1
            break
        parts.append(s)
        j += 1
    raw = "\n".join(parts).strip()
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            return parsed, j
    except Exception:
        pass
    return None, j


def _parse_test_cases_from_report(report: list[dict[str, Any]]) -> list[dict[str, Any]]:
    test_cases: list[dict[str, Any]] = []

    for feature in report:
        feature_name = str(feature.get("name") or "Unknown Feature")
        scenarios = feature.get("elements", []) or []

        for scenario in scenarios:
            scenario_name = str(scenario.get("name") or "")
            steps = scenario.get("steps", []) or []

            method: str | None = None
            endpoint: str | None = None
            payloads: dict[str, Any] = {}
            expected_status: int | None = None
            assertions: list[str] = []

            for step in steps:
                step_name = str(step.get("name") or "")
                step_match = step.get("match") or {}
                arguments = step_match.get("arguments") or []

                parsed_method = _method_from_step(step_name, arguments)
                if parsed_method:
                    method = parsed_method

                endpoint_match = re.search(r'the request endpoint is\s+"(.+?)"', step_name)
                if endpoint_match:
                    endpoint = endpoint_match.group(1)
                else:
                    for argument in arguments:
                        if argument.get("name") == "endpoint" and argument.get("value"):
                            endpoint = str(argument.get("value"))

                if step_name.startswith("the request payload is"):
                    payload_from_table = _extract_payload_from_step(step)
                    if payload_from_table:
                        payloads = payload_from_table
                    elif "empty JSON object" in step_name:
                        payloads = {}

                if step_name.startswith("the response status code should be"):
                    status_match = re.search(r"(\d+)$", step_name)
                    if status_match:
                        expected_status = int(status_match.group(1))
                    else:
                        for argument in arguments:
                            if argument.get("name") == "code":
                                value = argument.get("value")
                                if isinstance(value, int):
                                    expected_status = value

                if "response JSON" in step_name:
                    assertions.append(step_name)

            scenario_status = scenario.get("status")
            if not scenario_status and steps:
                scenario_status = (steps[-1].get("result") or {}).get("status")

            test_cases.append(
                {
                    "feature_name": feature_name,
                    "name": scenario_name,
                    "method": method,
                    "endpoint": endpoint,
                    "payloads": payloads,
                    "expected_status": expected_status,
                    "assertions": assertions,
                    "step_count": len(steps),
                    "status": _map_report_status(scenario_status),
                }
            )

    return test_cases


def _map_report_status(s: str | None) -> str:
    if not s:
        return "unknown"
    return StatusMap.get(s.lower(), "unknown")


def _status_label(status: str | None) -> str:
    normalized = _map_report_status(status)
    if normalized == "passed":
        return "Passed"
    if normalized == "failed":
        return "Failed"
    if normalized == "undefined":
        return "Pending"
    if normalized == "skipped":
        return "Pending"
    return "Pending"


def _build_dashboard_payload(
    report: list[dict[str, Any]],
    test_cases_raw: list[dict[str, Any]],
) -> dict[str, Any]:
    feature_agg: dict[str, dict[str, int]] = {}
    overall = {"Passed": 0, "Failed": 0, "Pending": 0}

    report_status_by_scenario: dict[tuple[str, str], str] = {}
    for feature in report:
        feature_name = str(feature.get("name") or "Unknown Feature")
        for scenario in feature.get("elements", []) or []:
            scenario_name = str(scenario.get("name") or "")
            scenario_status = scenario.get("status")
            if not scenario_status:
                steps = scenario.get("steps", []) or []
                if steps:
                    scenario_status = (steps[-1].get("result") or {}).get("status")
            report_status_by_scenario[(feature_name, scenario_name)] = _status_label(scenario_status)

    total_scenarios = len(test_cases_raw)
    total_tests = total_scenarios
    total_steps = sum(int(tc.get("step_count") or 0) for tc in test_cases_raw)

    for tc in test_cases_raw:
        feature_name = str(tc.get("feature_name") or "Unknown Feature")
        scenario_name = str(tc.get("name") or "")
        feature_agg.setdefault(feature_name, {"Passed": 0, "Failed": 0, "Pending": 0})
        status_label = report_status_by_scenario.get((feature_name, scenario_name), "Pending")
        feature_agg[feature_name][status_label] += 1
        overall[status_label] += 1

    method_counts: dict[str, int] = {}
    for tc in test_cases_raw:
        method = str(tc.get("method") or "UNKNOWN").upper()
        method_counts[method] = method_counts.get(method, 0) + 1

    passed = overall["Passed"]
    failed = overall["Failed"]
    pending = overall["Pending"]
    success_rate = int(round((passed / total_tests) * 100)) if total_tests else 0

    chart_data = [
        {
            "name": name,
            "passed": counts["Passed"],
            "failed": counts["Failed"],
            "pending": counts["Pending"],
        }
        for name, counts in feature_agg.items()
    ]

    status_rows = [
        {"status": "Passed", "value": passed},
        {"status": "Failed", "value": failed},
        {"status": "Pending", "value": pending},
    ]

    method_rows = [
        {"method": method, "count": count}
        for method, count in sorted(method_counts.items(), key=lambda item: (-item[1], item[0]))
    ]

    return {
        "cards": {
            "total_tests": total_tests,
            "test_scenarios": total_scenarios,
            "test_steps": total_steps,
            "success_rate": success_rate,
            "passed": passed,
            "failed": failed,
            "pending": pending,
        },
        "chart_data": chart_data,
        "test_case_status_data": status_rows,
        "test_case_method_data": method_rows,
    }


def _parse_test_cases_from_feature_files(session_id: str, story_id: str) -> list[dict[str, Any]]:
    root = story_dir(session_id, story_id)
    if not root.exists():
        return []

    test_cases: list[dict[str, Any]] = []

    for feature_file in sorted(root.glob("*.feature"), key=lambda p: p.name.lower()):
        try:
            lines = feature_file.read_text(encoding="utf-8").splitlines()
        except Exception:
            continue

        feature_name = feature_file.stem
        current_scenario: dict[str, Any] | None = None
        current_payload_rows: list[str] = []
        waiting_for_payload_table = False

        def flush_scenario() -> None:
            nonlocal current_scenario
            if not current_scenario:
                return
            payloads = current_scenario.get("payloads") or {}
            if current_payload_rows and not payloads:
                parsed_payload: dict[str, Any] = {}
                for row in current_payload_rows:
                    cells = [cell.strip() for cell in row.split("|") if cell.strip()]
                    if len(cells) >= 2 and cells[0].lower() != "key":
                        parsed_payload[cells[0]] = cells[1]
                current_scenario["payloads"] = parsed_payload

            test_cases.append(
                {
                    "feature_name": feature_name,
                    "name": current_scenario.get("name") or "",
                    "method": current_scenario.get("method"),
                    "endpoint": current_scenario.get("endpoint"),
                    "payloads": current_scenario.get("payloads") or {},
                    "expected_status": current_scenario.get("expected_status"),
                    "assertions": current_scenario.get("assertions") or [],
                    "step_count": current_scenario.get("step_count") or 0,
                    "status": "unknown",
                }
            )
            current_scenario = None

        i = 0
        while i < len(lines):
            line = lines[i]
            stripped = line.strip()
            if not stripped:
                i += 1
                continue

            if stripped.startswith("Feature:"):
                feature_name = stripped.replace("Feature:", "", 1).strip() or feature_name
                i += 1
                continue

            if stripped.startswith("Scenario:") or stripped.startswith("Scenario Outline:"):
                flush_scenario()
                current_payload_rows = []
                waiting_for_payload_table = False
                scenario_name = stripped.split(":", 1)[1].strip() if ":" in stripped else stripped
                current_scenario = {
                    "name": scenario_name,
                    "method": None,
                    "endpoint": None,
                    "payloads": {},
                    "expected_status": None,
                    "assertions": [],
                    "step_count": 0,
                }
                i += 1
                continue

            if not current_scenario:
                i += 1
                continue

            if stripped.startswith("|") and stripped.endswith("|") and waiting_for_payload_table:
                current_payload_rows.append(stripped)
                i += 1
                continue

            if re.search(r"the request JSON body is\s*:?\s*$", stripped, re.I):
                current_scenario["step_count"] = int(current_scenario.get("step_count") or 0) + 1
                parsed, next_i = _parse_feature_json_body_block(lines, i + 1)
                if parsed is not None:
                    current_scenario["payloads"] = parsed
                i = max(next_i, i + 1)
                continue

            if re.match(r"^(Given|When|Then|And|But)\b", stripped):
                current_scenario["step_count"] = int(current_scenario.get("step_count") or 0) + 1

                mth = _method_from_step(stripped, [])
                if mth:
                    current_scenario["method"] = mth

                endpoint_match = re.search(r'the request endpoint is\s+"(.+?)"', stripped)
                if endpoint_match:
                    current_scenario["endpoint"] = endpoint_match.group(1)

                status_match = re.search(r"the response status code should be\s+(\d+)", stripped)
                if status_match:
                    try:
                        current_scenario["expected_status"] = int(status_match.group(1))
                    except Exception:
                        pass

                if "response JSON" in stripped:
                    assertions = current_scenario.get("assertions") or []
                    assertions.append(stripped)
                    current_scenario["assertions"] = assertions

                if re.search(r"the request body is empty", stripped, re.I) or "empty JSON object" in stripped:
                    current_scenario["payloads"] = {}

                waiting_for_payload_table = "the request payload is" in stripped
                if waiting_for_payload_table:
                    current_payload_rows = []

            i += 1

        flush_scenario()

    return test_cases


def assemble_story_snapshot(
    *,
    story_id: str,
    jira_details: dict[str, Any],
    session_id: str,
) -> dict[str, Any]:
    run_meta = _load_run_meta(session_id=session_id)
    dry_run_meta = _load_dry_run_meta(session_id=session_id)
    now_iso = datetime.now().astimezone().isoformat()
    run_uid = f"{_run_uid(session_id=session_id)}::{story_id}"

    report = _load_report(session_id=session_id)
    report_status_map: dict[tuple[str, str], str] = {}
    for feature in report:
        feature_name = str(feature.get("name") or "Unknown Feature")
        for scenario in feature.get("elements", []) or []:
            scenario_name = str(scenario.get("name") or "")
            status = scenario.get("status")
            if not status:
                steps = scenario.get("steps", []) or []
                if steps:
                    status = (steps[-1].get("result") or {}).get("status")
            report_status_map[(feature_name, scenario_name)] = _map_report_status(status)

    test_cases_raw = _parse_test_cases_from_feature_files(session_id=session_id, story_id=story_id)
    test_cases: list[dict[str, Any]] = []
    for tc in test_cases_raw:
        name = tc.get("name") or ""
        feature_name = str(tc.get("feature_name") or "Unknown Feature")
        endpoint = tc.get("endpoint") or ""
        payloads = tc.get("payloads") or {}
        canonical_name = f"{story_id}:{name}"
        intent_hash = compute_intent_hash(endpoint, canonical_name, payloads)
        status = report_status_map.get((feature_name, name), tc.get("status") or "unknown")

        test_cases.append(
            {
                "name": name,
                "method": (tc.get("method") or "").upper(),
                "endpoint": endpoint,
                "payloads": payloads,
                "expected_status": tc.get("expected_status") or 0,
                "assertions": tc.get("assertions") or [],
                "intent_hash": intent_hash,
                "execution_uid": run_uid,
                "status": status,
                "comments": None,
            }
        )

    dashboard_payload = _build_dashboard_payload(report=report, test_cases_raw=test_cases_raw)

    execution = {
        "jira_details_id": None,
        "execution_uid": run_uid,
        "request_json": {"story_id": story_id, "session_id": session_id},
        "response_json": {"dashboard": dashboard_payload},
        "returncode": run_meta.get("returncode") if run_meta else dry_run_meta.get("returncode"),
        "stdout": run_meta.get("stdout") if run_meta else dry_run_meta.get("stdout"),
        "stderr": run_meta.get("stderr") if run_meta else dry_run_meta.get("stderr"),
        "api_base_url": run_meta.get("api_base_url") or dry_run_meta.get("api_base_url"),
        "request_id": (
            run_meta.get("request_id")
            or dry_run_meta.get("request_id")
            or run_meta.get("task_id")
            or dry_run_meta.get("task_id")
            or f"session:{session_id}"
        ),
        "task_id": (
            run_meta.get("task_id")
            or dry_run_meta.get("task_id")
            or f"session:{session_id}"
        ),
        "thread_id": (
            run_meta.get("thread_id")
            or dry_run_meta.get("thread_id")
            or f"session:{session_id}"
        ),
        "started_at": run_meta.get("started_at") or dry_run_meta.get("started_at") or now_iso,
        "finished_at": run_meta.get("finished_at") or dry_run_meta.get("finished_at") or now_iso,
        "duration_ms": run_meta.get("duration_ms") or dry_run_meta.get("duration_ms"),
        "notes": f"Run {run_uid}: {len(test_cases)} scenarios",
    }

    return {
        "jira_details": jira_details,
        "test_cases": test_cases,
        "executions": [execution],
    }


def list_session_story_ids(session_id: str) -> list[str]:
    root = session_dir(session_id)
    if not root.exists():
        return []
    story_ids = [child.name for child in root.iterdir() if child.is_dir()]
    return sorted(set(story_ids))


def assemble_snapshot(
    jira_details: Optional[dict[str, Any]] = None,
    session_id: str | None = None,
) -> dict[str, Any]:
    """Collect jira_details (optional), test_cases, and a single run-level execution."""
    report = _load_report(session_id=session_id)
    test_cases_raw = _parse_test_cases_from_report(report)
    run_uid = _run_uid(session_id=session_id)
    run_meta = _load_run_meta(session_id=session_id)
    dry_run_meta = _load_dry_run_meta(session_id=session_id)

    # Map scenario name -> status from report
    scenario_status: Dict[tuple[str, str], str] = {}
    for feature in report:
        feature_name = str(feature.get("name") or "Unknown Feature")
        for scenario in feature.get("elements", []):
            name = str(scenario.get("name") or "")
            status = scenario.get("status") or scenario.get("steps", [{}])[-1].get("result", {}).get("status")
            scenario_status[(feature_name, name)] = _map_report_status(status)

    test_cases: list[dict[str, Any]] = []

    for tc in test_cases_raw:
        feature_name = str(tc.get("feature_name") or "Unknown Feature")
        name = tc.get("name") or ""
        method = (tc.get("method") or "").upper()
        endpoint = tc.get("endpoint") or ""
        payloads = tc.get("payloads") or {}
        expected_status = tc.get("expected_status") or 0
        assertions = tc.get("assertions") or []
        intent_hash = compute_intent_hash(endpoint, name, payloads)

        test_cases.append(
            {
                "name": name,
                "method": method,
                "endpoint": endpoint,
                "payloads": payloads,
                "expected_status": expected_status,
                "assertions": assertions,
                "intent_hash": intent_hash,
                "status": scenario_status.get((feature_name, name), "unknown"),
                "comments": None,
            }
        )

    dashboard_payload = _build_dashboard_payload(report=report, test_cases_raw=test_cases_raw)

    execution = {
        "jira_details_id": None,
        "execution_uid": run_uid,
        "request_json": {"session_id": session_id} if session_id else {},
        "response_json": {"dashboard": dashboard_payload},
        "returncode": run_meta.get("returncode") if run_meta else dry_run_meta.get("returncode"),
        "stdout": run_meta.get("stdout") if run_meta else dry_run_meta.get("stdout"),
        "stderr": run_meta.get("stderr") if run_meta else dry_run_meta.get("stderr"),
        "api_base_url": run_meta.get("api_base_url") or dry_run_meta.get("api_base_url"),
        "request_id": (
            run_meta.get("request_id")
            or dry_run_meta.get("request_id")
            or run_meta.get("task_id")
            or dry_run_meta.get("task_id")
            or (f"session:{session_id}" if session_id else "manual-ingest")
        ),
        "task_id": (
            run_meta.get("task_id")
            or dry_run_meta.get("task_id")
            or (f"session:{session_id}" if session_id else None)
        ),
        "thread_id": (
            run_meta.get("thread_id")
            or dry_run_meta.get("thread_id")
            or (f"session:{session_id}" if session_id else None)
        ),
        "started_at": run_meta.get("started_at") or dry_run_meta.get("started_at"),
        "finished_at": run_meta.get("finished_at") or dry_run_meta.get("finished_at"),
        "duration_ms": run_meta.get("duration_ms") or dry_run_meta.get("duration_ms"),
        "notes": f"Run {run_uid}: {len(test_cases)} scenarios",
    }

    snapshot: dict[str, Any] = {
        "jira_details": jira_details,
        "test_cases": test_cases,
        "executions": [execution],
    }
    return snapshot

"""Persist Behave execution results into existing Postgres tables (non-blocking)."""

from __future__ import annotations

import json
import logging
import re
import time
from datetime import datetime, timezone
from typing import Any, Mapping, Sequence

from app.db import DBError, ingest_snapshot
from app.db_schema import ensure_dashboard_schema
from app.qa_assembler import (
    _build_dashboard_payload,
    _extract_payload_from_step,
    _load_report,
    _load_run_meta,
    _map_report_status,
    _method_from_step,
    _parse_test_cases_from_feature_files,
    _parse_test_cases_from_report,
    _run_uid,
    assemble_snapshot,
    compute_intent_hash,
    list_session_story_ids,
)
from app.session_workspace import resolve_story_id

logger = logging.getLogger(__name__)

_VALID_STATUSES = frozenset({"passed", "failed", "skipped", "undefined", "unknown", "pending"})


def _normalize_persist_status(status: str | None) -> str:
    raw = (status or "unknown").strip().lower()
    if raw in _VALID_STATUSES:
        return raw
    if raw in {"pass", "ok", "success"}:
        return "passed"
    if raw in {"fail", "error"}:
        return "failed"
    return "unknown"


def _actual_http_status_from_scenario(scenario: Mapping[str, Any]) -> int | None:
    for step in scenario.get("steps", []) or []:
        name = str(step.get("name") or "")
        if "response status code" not in name.lower():
            continue
        result = step.get("result") or {}
        if result.get("status") != "passed":
            continue
        m = re.search(r"(\d+)\s*$", name)
        if m:
            try:
                return int(m.group(1))
            except ValueError:
                pass
    return None


def _error_message_from_scenario(scenario: Mapping[str, Any]) -> str | None:
    for step in scenario.get("steps", []) or []:
        result = step.get("result") or {}
        if str(result.get("status") or "").lower() != "failed":
            continue
        err = result.get("error_message")
        if err:
            if isinstance(err, list):
                return "\n".join(str(x) for x in err)[:4000]
            return str(err)[:4000]
        stdout = result.get("stdout")
        if stdout:
            return str(stdout)[:4000]
        return str(step.get("name") or "step failed")[:500]
    return None


def _scenario_duration_ms(scenario: Mapping[str, Any]) -> int | None:
    total = 0.0
    found = False
    for step in scenario.get("steps", []) or []:
        result = step.get("result") or {}
        dur = result.get("duration")
        if dur is not None:
            try:
                total += float(dur)
                found = True
            except (TypeError, ValueError):
                pass
    if not found:
        return None
    return int(round(total * 1000))


def _scenario_detail_from_element(
    scenario: Mapping[str, Any],
    *,
    feature_name: str,
    story_id: str,
) -> dict[str, Any]:
    name = str(scenario.get("name") or "")
    steps = scenario.get("steps", []) or []
    method = endpoint = None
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

        if "response JSON" in step_name:
            assertions.append(step_name)

    scenario_status = scenario.get("status")
    if not scenario_status and steps:
        scenario_status = (steps[-1].get("result") or {}).get("status")

    status = _normalize_persist_status(_map_report_status(str(scenario_status) if scenario_status else None))
    canonical_name = f"{story_id}:{name}" if story_id else name
    intent_hash = compute_intent_hash(endpoint or "", canonical_name, payloads)
    err_msg = _error_message_from_scenario(scenario)
    actual_status = _actual_http_status_from_scenario(scenario)

    return {
        "feature_name": feature_name,
        "name": name,
        "method": (method or "").upper(),
        "endpoint": endpoint or "",
        "payloads": payloads,
        "expected_status": expected_status or 0,
        "assertions": assertions,
        "intent_hash": intent_hash,
        "status": status,
        "comments": err_msg,
        "execution_detail": {
            "status": status,
            "expected_status": expected_status,
            "actual_status": actual_status,
            "error_message": err_msg,
            "duration_ms": _scenario_duration_ms(scenario),
            "response_payload": payloads,
            "execution_logs": [
                {
                    "step": str(s.get("name") or ""),
                    "status": str((s.get("result") or {}).get("status") or ""),
                }
                for s in steps
                if s.get("result")
            ],
        },
    }


def _summarize_test_cases(test_cases: Sequence[Mapping[str, Any]]) -> dict[str, int]:
    total = len(test_cases)
    passed = failed = skipped = 0
    for tc in test_cases:
        st = _normalize_persist_status(str(tc.get("status") or ""))
        if st == "passed":
            passed += 1
        elif st == "failed":
            failed += 1
        elif st in {"skipped", "undefined", "pending"}:
            skipped += 1
    return {
        "total": total,
        "passed": passed,
        "failed": failed,
        "skipped": skipped,
    }


def _attach_execution_enrichment(
    execution: dict[str, Any],
    test_cases: Sequence[Mapping[str, Any]],
) -> dict[str, Any]:
    summary = _summarize_test_cases(test_cases)
    scenario_results: dict[str, Any] = {}
    for tc in test_cases:
        ih = str(tc.get("intent_hash") or "")
        if not ih:
            continue
        detail = tc.get("execution_detail") or {}
        scenario_results[ih] = {
            "name": tc.get("name"),
            "method": tc.get("method"),
            "endpoint": tc.get("endpoint"),
            "status": tc.get("status"),
            "expected_status": detail.get("expected_status") or tc.get("expected_status"),
            "actual_status": detail.get("actual_status"),
            "error_message": detail.get("error_message") or tc.get("comments"),
            "duration_ms": detail.get("duration_ms"),
            "response_payload": detail.get("response_payload") or tc.get("payloads"),
            "execution_logs": detail.get("execution_logs") or [],
        }

    response_json = execution.get("response_json")
    if not isinstance(response_json, dict):
        response_json = {}
    response_json = {
        **response_json,
        "summary": summary,
        "scenario_results": scenario_results,
        "persisted_at": datetime.now(timezone.utc).isoformat(),
    }
    execution["response_json"] = response_json
    execution["notes"] = (
        f"{execution.get('notes') or ''} | persisted {summary['passed']} passed, "
        f"{summary['failed']} failed, {summary['skipped']} skipped"
    ).strip(" |")
    return execution


def _build_story_snapshot_enriched(
    *,
    story_id: str,
    jira_details: Mapping[str, Any],
    session_id: str,
    report: list[dict[str, Any]],
) -> dict[str, Any]:
    """Story-scoped snapshot with per-scenario results from Behave report."""
    run_meta = _load_run_meta(session_id=session_id)
    now_iso = datetime.now(timezone.utc).isoformat()
    run_uid = f"{_run_uid(session_id=session_id)}::{story_id}"

    report_by_key: dict[tuple[str, str], Mapping[str, Any]] = {}
    for feature in report:
        feature_name = str(feature.get("name") or "Unknown Feature")
        for scenario in feature.get("elements", []) or []:
            scenario_name = str(scenario.get("name") or "")
            report_by_key[(feature_name, scenario_name)] = scenario

    test_cases_raw = _parse_test_cases_from_feature_files(session_id=session_id, story_id=story_id)
    test_cases: list[dict[str, Any]] = []

    for tc_raw in test_cases_raw:
        feature_name = str(tc_raw.get("feature_name") or "Unknown Feature")
        name = str(tc_raw.get("name") or "")
        scenario_el = report_by_key.get((feature_name, name))
        if scenario_el is not None:
            enriched = _scenario_detail_from_element(
                scenario_el, feature_name=feature_name, story_id=story_id
            )
        else:
            endpoint = tc_raw.get("endpoint") or ""
            payloads = tc_raw.get("payloads") or {}
            canonical_name = f"{story_id}:{name}"
            enriched = {
                **tc_raw,
                "intent_hash": compute_intent_hash(endpoint, canonical_name, payloads),
                "status": _normalize_persist_status(tc_raw.get("status")),
                "comments": None,
                "execution_detail": {},
            }

        enriched["execution_uid"] = run_uid
        test_cases.append(
            {
                "name": enriched["name"],
                "method": enriched.get("method"),
                "endpoint": enriched.get("endpoint"),
                "payloads": enriched.get("payloads"),
                "expected_status": enriched.get("expected_status"),
                "assertions": enriched.get("assertions") or [],
                "intent_hash": enriched["intent_hash"],
                "execution_uid": run_uid,
                "status": enriched["status"],
                "comments": enriched.get("comments"),
                "execution_detail": enriched.get("execution_detail"),
            }
        )

    dashboard_payload = _build_dashboard_payload(report=report, test_cases_raw=test_cases_raw)

    execution = {
        "jira_details_id": None,
        "execution_uid": run_uid,
        "request_json": {
            "story_id": story_id,
            "session_id": session_id,
            "workflow_step": "execute",
        },
        "response_json": {"dashboard": dashboard_payload},
        "returncode": run_meta.get("returncode"),
        "stdout": run_meta.get("stdout"),
        "stderr": run_meta.get("stderr"),
        "api_base_url": run_meta.get("api_base_url"),
        "request_id": run_meta.get("request_id") or run_meta.get("task_id"),
        "task_id": run_meta.get("task_id"),
        "thread_id": run_meta.get("thread_id"),
        "started_at": run_meta.get("started_at") or now_iso,
        "finished_at": run_meta.get("finished_at") or now_iso,
        "duration_ms": run_meta.get("duration_ms"),
        "notes": f"Execute workflow run {run_uid}",
    }
    execution = _attach_execution_enrichment(execution, test_cases)

    return {
        "jira_details": dict(jira_details),
        "test_cases": test_cases,
        "executions": [execution],
    }


def _build_session_snapshot_enriched(
    *,
    session_id: str,
    jira_details: Mapping[str, Any],
    report: list[dict[str, Any]],
) -> dict[str, Any]:
    """Session-wide snapshot (no per-story folder) with enriched scenario rows."""
    snapshot = assemble_snapshot(jira_details=dict(jira_details), session_id=session_id)
    report_cases = _parse_test_cases_from_report(report)
    by_name: dict[tuple[str, str], Mapping[str, Any]] = {
        (str(c.get("feature_name") or ""), str(c.get("name") or "")): c for c in report_cases
    }

    enriched_cases: list[dict[str, Any]] = []
    for tc in snapshot.get("test_cases", []):
        key = (
            str(tc.get("feature_name") or "Unknown Feature") if "feature_name" in tc else "",
            str(tc.get("name") or ""),
        )
        # assemble_snapshot test_cases lack feature_name — match by scenario name only
        match = None
        for (fn, sn), row in by_name.items():
            if sn == tc.get("name"):
                match = row
                break
        comments = None
        status = tc.get("status")
        execution_detail: dict[str, Any] = {}
        if match:
            status = _normalize_persist_status(match.get("status"))
            for feature in report:
                for scenario in feature.get("elements", []) or []:
                    if str(scenario.get("name") or "") == str(tc.get("name") or ""):
                        execution_detail = _scenario_detail_from_element(
                            scenario,
                            feature_name=str(feature.get("name") or ""),
                            story_id="",
                        ).get("execution_detail", {})
                        comments = _scenario_detail_from_element(
                            scenario,
                            feature_name=str(feature.get("name") or ""),
                            story_id="",
                        ).get("comments")
                        break

        enriched_cases.append({**tc, "status": status, "comments": comments, "execution_detail": execution_detail})

    snapshot["test_cases"] = enriched_cases
    if snapshot.get("executions"):
        snapshot["executions"][0] = _attach_execution_enrichment(
            snapshot["executions"][0], enriched_cases
        )
    return snapshot


def persist_execution_result(
    *,
    jira_details: Mapping[str, Any] | None,
    test_cases: Sequence[Mapping[str, Any]],
    executions: Sequence[Mapping[str, Any]],
) -> dict[str, Any]:
    """
    Map execution output to existing DB schema and upsert via ingest_snapshot.

    Reuses: jira_details, test_case, test_execution_set (no new tables).
    """
    ensure_dashboard_schema()
    if not test_cases:
        logger.info("persist_execution_result_skipped reason=no_test_cases")
        return {"persisted": False, "reason": "no_test_cases", "test_case_ids": []}

    rows = []
    for tc in test_cases:
        base = {k: v for k, v in dict(tc).items() if k != "execution_detail"}
        if not base.get("intent_hash"):
            base["intent_hash"] = compute_intent_hash(
                base.get("endpoint", "") or "",
                base.get("name", "") or "",
                base.get("payloads", {}) or {},
            )
        rows.append(base)

    exec_rows = [dict(ex) for ex in executions]
    if not exec_rows:
        run_uid = str(rows[0].get("execution_uid") or "")
        exec_rows = [
            {
                "execution_uid": run_uid,
                "jira_details_id": None,
                "request_json": {},
                "response_json": {"summary": _summarize_test_cases(rows)},
            }
        ]

    try:
        result = ingest_snapshot(
            jira_details=jira_details,
            test_cases=rows,
            executions=exec_rows,
        )
        execution_uid = str(exec_rows[0].get("execution_uid") or "")
        summary = _summarize_test_cases(rows)
        logger.info(
            "execution_result_persisted execution_uid=%s test_cases=%s passed=%s failed=%s",
            execution_uid,
            summary["total"],
            summary["passed"],
            summary["failed"],
        )
        return {
            "persisted": True,
            "execution_uid": execution_uid,
            "jira_details_id": result.get("jira_details_id"),
            "test_case_ids": result.get("test_case_ids", []),
            "execution_ids": result.get("execution_ids", []),
            "summary": summary,
        }
    except DBError as exc:
        logger.exception("execution_result_persist_failed db_error=%s", exc)
        return {"persisted": False, "error": str(exc), "summary": _summarize_test_cases(rows)}
    except Exception as exc:
        logger.exception("execution_result_persist_failed err=%s", exc)
        return {"persisted": False, "error": str(exc), "summary": _summarize_test_cases(rows)}


def persist_behave_run_results(
    *,
    session_id: str,
    jira_details_by_story: Mapping[str, Mapping[str, Any]] | None = None,
    story_ids: Sequence[str] | None = None,
    issue_keys: Sequence[str] | None = None,
    default_jira_details: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Persist all stories in a Behave run to Postgres (fail-safe, non-blocking for callers).

    Returns aggregate persistence summary for API response enrichment.
    """
    logger.info("execution_persistence_started session_id=%s", session_id)
    ensure_dashboard_schema()

    report = _load_report(session_id=session_id)
    if not report:
        # Behave may still be flushing report.json when the stream ends.
        time.sleep(0.35)
        report = _load_report(session_id=session_id)
    if not report:
        logger.warning("execution_persistence_skipped session_id=%s reason=no_report", session_id)
        return {
            "persisted": False,
            "reason": "no_report",
            "stories": [],
            "summary": {"total": 0, "passed": 0, "failed": 0, "skipped": 0},
        }

    targets = [str(s).strip() for s in (story_ids or []) if str(s).strip()]
    if not targets:
        targets = list_session_story_ids(session_id)

    # When caller scoped story_ids explicitly, do not filter them away via issue_keys
    # (workspace folder names may differ from Jira keys).
    if issue_keys and not story_ids:
        wanted = {str(k).strip() for k in issue_keys if str(k).strip()}
        filtered = []
        for sid in targets:
            if sid in wanted or resolve_story_id(None, sid, "") in wanted:
                filtered.append(sid)
        targets = filtered

    outcomes: list[dict[str, Any]] = []
    aggregate = {"total": 0, "passed": 0, "failed": 0, "skipped": 0}
    jira_map = dict(jira_details_by_story or {})

    if targets:
        for story_id in targets:
            jd = jira_map.get(story_id)
            if jd is None and default_jira_details is not None:
                jd = dict(default_jira_details)
                jd["key"] = jd.get("key") or story_id
            if jd is None:
                jd = {
                    "key": story_id,
                    "summary": f"Execute workflow — {story_id}",
                    "description": "Auto-persisted from Behave execute step.",
                    "status": "In Progress",
                    "labels": ["qa-agent-execute"],
                }
            snapshot = _build_story_snapshot_enriched(
                story_id=story_id,
                jira_details=jd,
                session_id=session_id,
                report=report,
            )
            if not snapshot.get("test_cases"):
                outcomes.append({"story_id": story_id, "persisted": False, "reason": "no_test_cases"})
                continue
            one = persist_execution_result(
                jira_details=snapshot.get("jira_details"),
                test_cases=snapshot.get("test_cases", []),
                executions=snapshot.get("executions", []),
            )
            one["story_id"] = story_id
            outcomes.append(one)
            if one.get("persisted") and one.get("summary"):
                for k in aggregate:
                    aggregate[k] += int(one["summary"].get(k) or 0)
    else:
        jd = dict(default_jira_details or {"key": "SESSION-RUN", "summary": "Session Behave run"})
        snapshot = _build_session_snapshot_enriched(
            session_id=session_id,
            jira_details=jd,
            report=report,
        )
        one = persist_execution_result(
            jira_details=snapshot.get("jira_details"),
            test_cases=snapshot.get("test_cases", []),
            executions=snapshot.get("executions", []),
        )
        outcomes.append(one)
        if one.get("persisted") and one.get("summary"):
            aggregate = dict(one["summary"])

    primary_uid = next((o.get("execution_uid") for o in outcomes if o.get("execution_uid")), None)
    persisted_any = any(o.get("persisted") for o in outcomes)

    logger.info(
        "execution_persistence_finished session_id=%s persisted=%s stories=%s summary=%s",
        session_id,
        persisted_any,
        len(outcomes),
        aggregate,
    )

    return {
        "persisted": persisted_any,
        "execution_uid": primary_uid,
        "stories": outcomes,
        "summary": aggregate,
    }

from __future__ import annotations

import json
import logging
import os
import uuid
from datetime import datetime, timezone
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Annotated, Any, Optional
from urllib.parse import quote, urlencode

import httpx
from fastapi import APIRouter, BackgroundTasks, Body, HTTPException, Query, Request
from fastapi.responses import JSONResponse, RedirectResponse, StreamingResponse

from app.config import get_settings
from app.jira_oauth_client import (
    access_token_from_request,
    cloud_get_json,
    cloud_prefs_from_request,
    fetch_accessible_resources,
    get_cloud_context,
    get_cloud_id_for_request,
    issue_payload_to_qa_dict,
)
from app.artifacts import persist_feature_files_from_output
from app.db import (
    DBError,
    get_dashboard_summary_for_execution,
    get_execution_report_bundle,
    get_test_cases_for_jira_key,
    ingest_snapshot,
    list_dashboard_executions,
    list_project_dashboard_metrics,
    list_project_runner_dashboard_metrics,
    list_story_executions_for_projects,
    persist_jira_feature_files_from_disk,
)
from app.db_dashboard_metrics import DashboardMetricsFilters, get_dashboard_metrics
from app.gherkin_from_db import build_materialize_files
from app.jira_failed_bugs import load_behave_report_from_path
from app.jira_feature_file_payloads import file_payloads_from_jira_feature_table
from app.qa_assembler import assemble_snapshot, assemble_story_snapshot, list_session_story_ids
from app.run_behave import async_stream_behave_in_session, run_behave_in_session
from app.execution_persistence import persist_behave_run_results
from app.schemas import (
    DashboardExecutionOption,
    DashboardMetricsPayload,
    DashboardSummaryPayload,
    ExecutionReportPayload,
    MaterializeFromDbRequest,
    OrchestrateResponse,
    ProjectDashboardMetricsRow,
    ProjectRunnerDashboardMetricsRow,
    PersistExecutionResultsRequest,
    PersistExecutionResultsResponse,
    RunTestsPersistence,
    RunTestsRequest,
    RunTestsResponse,
    SaveBehaveReportRequest,
    StoryRunnerExecutionRow,
    RunTestsSummary,
)
from app.session_workspace import (
    cleanup_stale_sessions,
    ensure_session,
    mark_session_finalized,
    resolve_story_id,
    session_reports_dir,
    story_dir,
)

logger = logging.getLogger(__name__)


def _merge_runner_into_executions(
    executions: list[dict[str, Any]],
    runner_account_id: str | None,
    runner_display_name: str | None,
) -> list[dict[str, Any]]:
    """Attach optional Jira OAuth identity to each execution row before ingest."""
    ra = (runner_account_id or "").strip() or None
    rd = (runner_display_name or "").strip() or None
    if not ra and not rd:
        return executions
    out: list[dict[str, Any]] = []
    for ex in executions:
        merged = dict(ex)
        if ra:
            merged["runner_account_id"] = ra
        if rd:
            merged["runner_display_name"] = rd
        out.append(merged)
    return out


router = APIRouter(prefix="/api/qa", tags=["qa-ingest"])


def _story_scope_ids_for_behave_run(body: RunTestsRequest) -> list[str] | None:
    """Non-empty list scopes Behave to those story folders; None runs the whole session (legacy / retest)."""
    raw = body.story_ids
    if raw is None:
        return None
    out: list[str] = []
    seen: set[str] = set()
    for x in raw:
        t = str(x).strip()
        if not t or t in seen:
            continue
        seen.add(t)
        out.append(t)
    return out if out else None


async def _persist_execute_run_results(
    request: Request,
    body: RunTestsRequest,
    *,
    story_scope_ids: list[str] | None,
) -> RunTestsPersistence:
    """Fail-safe DB persistence after Behave execute (reuses ingest_snapshot / existing tables)."""
    if body.persist_results is False:
        return RunTestsPersistence(persisted=False, reason="persist_results_disabled")

    session_id = (body.session_id or "").strip()
    access_token = access_token_from_request(request)
    jira_by_story: dict[str, dict[str, Any]] = {}
    issue_keys = [str(k).strip() for k in (body.issue_keys or []) if str(k).strip()]
    primary_key = (body.issue_key or body.story_id or "").strip()

    default_jira: dict[str, Any] | None = None
    try:
        if story_scope_ids:
            for sid in story_scope_ids:
                jira_key = primary_key if primary_key and len(story_scope_ids) == 1 else sid
                jira_by_story[sid] = await _fetch_jira_details(jira_key, access_token)
        elif primary_key:
            default_jira = await _fetch_jira_details(primary_key, access_token)
        else:
            default_jira = _manual_jira_details("SESSION-RUN")

        persist_issue_keys = None
        if not story_scope_ids:
            persist_issue_keys = issue_keys or ([primary_key] if primary_key else None)

        raw = persist_behave_run_results(
            session_id=session_id,
            story_ids=story_scope_ids,
            issue_keys=persist_issue_keys,
            jira_details_by_story=jira_by_story,
            default_jira_details=default_jira,
        )
        out = RunTestsPersistence.model_validate(raw)
        if out.persisted:
            logger.info(
                "execute_results_persisted session_id=%s execution_uid=%s summary=%s",
                session_id,
                out.execution_uid,
                out.summary.model_dump() if out.summary else None,
            )
        else:
            logger.warning(
                "execute_results_not_persisted session_id=%s reason=%s error=%s",
                session_id,
                out.reason,
                out.error,
            )
        return out
    except Exception as exc:
        logger.exception("persist_execute_run_results_failed session_id=%s", session_id)
        return RunTestsPersistence(persisted=False, error=str(exc))


def _run_tests_response(
    run_meta: dict[str, Any],
    persistence: RunTestsPersistence | None,
) -> RunTestsResponse:
    summary_obj = persistence.summary if persistence else None

    return RunTestsResponse(
        returncode=int(run_meta.get("returncode", -1)),
        stdout=str(run_meta.get("stdout", "")),
        stderr=str(run_meta.get("stderr", "")),
        run_id=str(run_meta.get("run_id", "")),
        report_json_path=run_meta.get("report_json_path"),
        duration_ms=run_meta.get("duration_ms"),
        run_meta=run_meta,
        execution_uid=persistence.execution_uid if persistence else None,
        summary=summary_obj,
        persistence=persistence,
    )


def _scenario_name_filters_for_behave_run(body: RunTestsRequest) -> list[str] | None:
    """Non-empty list adds Behave ``-n`` filters (scenario name substring)."""
    raw = body.scenario_names
    if raw is None:
        return None
    out: list[str] = []
    seen: set[str] = set()
    for x in raw:
        t = str(x).strip()
        if not t:
            continue
        key = t.casefold()
        if key in seen:
            continue
        seen.add(key)
        out.append(t)
    return out if out else None


def _workspace_ids_matching_issue_keys(workspace_ids: list[str], requested_keys: list[str]) -> list[str]:
    """Keep only workspace folder names that match any requested Jira/story key (raw or sanitized)."""
    raw = {(k or "").strip() for k in requested_keys if (k or "").strip()}
    if not raw:
        return []
    aliases: set[str] = set()
    for k in raw:
        aliases.add(k)
        aliases.add(resolve_story_id(None, k, "").strip())
    return sorted({w for w in workspace_ids if w in aliases})


# Jira Atlassian 3LO — handlers; paths are registered on the FastAPI app in main (add_api_route) so
# this route is never missing if APIRouter order/caching is odd.
def jira_oauth_login() -> RedirectResponse:
    settings = get_settings()
    if not (settings.JIRA_CLIENT_ID and settings.JIRA_REDIRECT_URI):
        raise HTTPException(
            status_code=503,
            detail="Jira OAuth is not configured. Set JIRA_CLIENT_ID and JIRA_REDIRECT_URI.",
        )
    params = {
        "audience": "api.atlassian.com",
        "client_id": settings.JIRA_CLIENT_ID,
        "scope": "read:jira-work write:jira-work read:jira-user",
        "redirect_uri": settings.JIRA_REDIRECT_URI,
        "response_type": "code",
        "prompt": "consent",
    }
    return RedirectResponse(url="https://auth.atlassian.com/authorize?" + urlencode(params))


async def jira_oauth_callback(code: str) -> RedirectResponse:
    settings = get_settings()
    if not (settings.JIRA_CLIENT_ID and settings.JIRA_CLIENT_SECRET and settings.JIRA_REDIRECT_URI):
        raise HTTPException(
            status_code=503,
            detail="Jira OAuth callback is not fully configured (client id, secret, redirect URI).",
        )
    front = (settings.JIRA_OAUTH_FRONTEND_URL or "").strip().rstrip("/")
    if not front:
        raise HTTPException(
            status_code=500,
            detail="JIRA_OAUTH_FRONTEND_URL is not set; cannot redirect the browser after login.",
        )
    payload = {
        "grant_type": "authorization_code",
        "client_id": settings.JIRA_CLIENT_ID,
        "client_secret": settings.JIRA_CLIENT_SECRET,
        "code": code,
        "redirect_uri": settings.JIRA_REDIRECT_URI,
    }
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post("https://auth.atlassian.com/oauth/token", json=payload)
    if resp.status_code >= 400:
        raise HTTPException(status_code=502, detail=f"Token exchange failed: {resp.text}")
    token_response = resp.json()
    access_token = token_response.get("access_token")
    if not access_token:
        raise HTTPException(status_code=500, detail="Access token missing from OAuth response")
    cloud_id_param = ""
    try:
        resources = await fetch_accessible_resources(str(access_token))
        if len(resources) == 1:
            cid = str(resources[0].get("id") or "").strip()
            if cid:
                cloud_id_param = f"&cloud_id={quote(cid)}"
    except Exception:
        pass
    return RedirectResponse(url=f"{front}/?token={quote(str(access_token), safe='')}{cloud_id_param}")


async def jira_oauth_test_me(request: Request) -> dict:
    auth_header = request.headers.get("Authorization")
    if not auth_header or not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid Authorization header")
    access_token = auth_header.removeprefix("Bearer ").strip()
    cloud_id = await get_cloud_id_for_request(request)
    headers = {"Authorization": f"Bearer {access_token}", "Accept": "application/json"}
    async with httpx.AsyncClient(timeout=20.0) as client:
        me = await client.get(
            f"https://api.atlassian.com/ex/jira/{cloud_id}/rest/api/3/myself",
            headers=headers,
        )
        me.raise_for_status()
    return me.json()


def _parse_csv_query(value: str | None) -> list[str] | None:
    if not value or not str(value).strip():
        return None
    parts = [p.strip() for p in str(value).split(",") if p.strip()]
    return parts or None


@router.get("/dashboard/metrics", response_model=DashboardMetricsPayload)
async def get_dashboard_metrics_route(
    range_start: str | None = None,
    project: str | None = None,
    projects: str | None = None,
    domains: str | None = None,
    platforms: str | None = None,
) -> DashboardMetricsPayload:
    """Aggregated KPI cards for the analytics dashboard (filter-aware)."""
    project_list = _parse_csv_query(projects)
    if not project_list and project and project.strip() and project.strip().lower() != "all":
        project_list = [project.strip()]
    try:
        payload = get_dashboard_metrics(
            DashboardMetricsFilters(
                range_start=range_start,
                projects=project_list,
                domains=_parse_csv_query(domains),
                platforms=_parse_csv_query(platforms),
            )
        )
        return DashboardMetricsPayload.model_validate(payload)
    except Exception as exc:
        logger.exception("dashboard_metrics_failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/dashboard/executions", response_model=list[DashboardExecutionOption])
async def get_dashboard_executions(range_start: str | None = None) -> list[DashboardExecutionOption]:
    try:
        rows = list_dashboard_executions(start_at=range_start)
        return [DashboardExecutionOption.model_validate(item) for item in rows]
    except Exception as exc:
        logger.exception("dashboard_executions_failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/dashboard/summary", response_model=DashboardSummaryPayload)
async def get_dashboard_summary(execution_uid: str) -> DashboardSummaryPayload:
    if not execution_uid:
        raise HTTPException(status_code=400, detail="execution_uid is required")
    try:
        payload = get_dashboard_summary_for_execution(execution_uid=execution_uid)
        return DashboardSummaryPayload.model_validate(payload)
    except DBError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("dashboard_summary_failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/dashboard/project-metrics", response_model=list[ProjectDashboardMetricsRow])
async def get_project_dashboard_metrics(
    projects: Annotated[list[str] | None, Query()] = None,
) -> list[ProjectDashboardMetricsRow]:
    """Roll up tests / pass rate / last run for Jira project keys (see FRONTEND_API.md)."""
    keys = [p.strip() for p in (projects or []) if (p or "").strip()]
    if not keys:
        return []
    try:
        rows = list_project_dashboard_metrics(project_keys=keys)
        return [ProjectDashboardMetricsRow.model_validate(item) for item in rows]
    except Exception as exc:
        logger.exception("dashboard_project_metrics_failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/dashboard/project-runner-metrics", response_model=list[ProjectRunnerDashboardMetricsRow])
async def get_project_runner_dashboard_metrics(
    projects: Annotated[list[str] | None, Query()] = None,
) -> list[ProjectRunnerDashboardMetricsRow]:
    """Per Jira project + test runner rollups for the Projects page drill-down."""
    keys = [p.strip() for p in (projects or []) if (p or "").strip()]
    if not keys:
        return []
    try:
        rows = list_project_runner_dashboard_metrics(project_keys=keys)
        return [ProjectRunnerDashboardMetricsRow.model_validate(item) for item in rows]
    except Exception as exc:
        logger.exception("dashboard_project_runner_metrics_failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/dashboard/story-runner-executions", response_model=list[StoryRunnerExecutionRow])
async def get_story_runner_executions(
    projects: Annotated[list[str] | None, Query()] = None,
) -> list[StoryRunnerExecutionRow]:
    """Per story + per execution_uid rows for Projects page user-level drill-down."""
    keys = [p.strip() for p in (projects or []) if (p or "").strip()]
    if not keys:
        return []
    try:
        rows = list_story_executions_for_projects(project_keys=keys)
        return [StoryRunnerExecutionRow.model_validate(item) for item in rows]
    except Exception as exc:
        logger.exception("dashboard_story_runner_executions_failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/dashboard/execution-report", response_model=ExecutionReportPayload)
async def get_execution_report(execution_uid: str) -> ExecutionReportPayload:
    """Execution metadata, truncated stdout/stderr, and compact test case rows for reports."""
    uid = (execution_uid or "").strip()
    if not uid:
        raise HTTPException(status_code=400, detail="execution_uid is required")
    try:
        payload = get_execution_report_bundle(execution_uid=uid)
        return ExecutionReportPayload.model_validate(payload)
    except DBError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("dashboard_execution_report_failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/run-tests", response_model=RunTestsResponse)
async def post_run_tests(request: Request, body: RunTestsRequest) -> RunTestsResponse:
    session_id = (body.session_id or "").strip()
    if not session_id:
        raise HTTPException(status_code=400, detail="session_id is required")
    api_base_url = (body.api_base_url or "").strip()
    if not api_base_url:
        raise HTTPException(status_code=400, detail="api_base_url is required")
    task_id = (body.task_id or "").strip() or f"task-{uuid.uuid4().hex[:12]}"
    request_id = (body.request_id or "").strip() or str(uuid.uuid4())
    story_scope_ids = _story_scope_ids_for_behave_run(body)
    scenario_name_filters = _scenario_name_filters_for_behave_run(body)
    story_resolved = (
        ",".join(story_scope_ids)
        if story_scope_ids
        else resolve_story_id(body.story_id, None, task_id)
    )
    ensure_session(session_id)
    try:
        run_meta = run_behave_in_session(
            api_base_url=api_base_url,
            session_id=session_id,
            meta={
                "request_id": request_id,
                "task_id": task_id,
                "thread_id": task_id,
                "session_id": session_id,
                "story_id": story_resolved,
            },
            story_scope_ids=story_scope_ids,
            scenario_name_filters=scenario_name_filters,
        )
    except ValueError as exc:
        # Missing features / API base, or preflight before Behave
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to start Behave (Python subprocess): {exc}. Is `behave` installed? Run: pip install -e '.[dev]' (includes behave).",
        ) from exc

    logger.info(
        "execute_run_completed session_id=%s run_id=%s returncode=%s",
        session_id,
        run_meta.get("run_id"),
        run_meta.get("returncode"),
    )
    persistence = await _persist_execute_run_results(
        request, body, story_scope_ids=story_scope_ids
    )
    return _run_tests_response(run_meta, persistence)


@router.post("/run-tests/stream")
async def post_run_tests_stream(request: Request, body: RunTestsRequest) -> StreamingResponse:
    """
    NDJSON stream of Behave stdout/stderr then a final done event.
    Parity with the frontend streamRunTests consumer (log / done / error).
    """

    async def ndjson_stream() -> AsyncIterator[bytes]:
        session_id = (body.session_id or "").strip()
        if not session_id:
            yield (json.dumps({"type": "error", "message": "session_id is required"}) + "\n").encode("utf-8")
            return
        api_base_url = (body.api_base_url or "").strip()
        if not api_base_url:
            yield (json.dumps({"type": "error", "message": "api_base_url is required"}) + "\n").encode("utf-8")
            return
        task_id = (body.task_id or "").strip() or f"task-{uuid.uuid4().hex[:12]}"
        request_id = (body.request_id or "").strip() or str(uuid.uuid4())
        story_scope_ids = _story_scope_ids_for_behave_run(body)
        scenario_name_filters = _scenario_name_filters_for_behave_run(body)
        story_resolved = (
            ",".join(story_scope_ids)
            if story_scope_ids
            else resolve_story_id(body.story_id, None, task_id)
        )
        ensure_session(session_id)
        meta = {
            "request_id": request_id,
            "task_id": task_id,
            "thread_id": task_id,
            "session_id": session_id,
            "story_id": story_resolved,
        }
        persistence = RunTestsPersistence(persisted=False)
        try:
            rc = -1
            run_meta: dict[str, Any] = {}
            async for ev in async_stream_behave_in_session(
                api_base_url=api_base_url,
                session_id=session_id,
                meta=meta,
                story_scope_ids=story_scope_ids,
                scenario_name_filters=scenario_name_filters,
            ):
                if ev[0] == "line":
                    _, ch, line = ev
                    yield (
                        (json.dumps({"type": "log", "line": line, "channel": ch}, ensure_ascii=False) + "\n").encode(
                            "utf-8"
                        )
                    )
                else:
                    _, run_meta = ev
                    rc = int(run_meta.get("returncode", -1))
            logger.info(
                "execute_run_stream_completed session_id=%s run_id=%s returncode=%s",
                session_id,
                run_meta.get("run_id"),
                rc,
            )
            persistence = await _persist_execute_run_results(
                request, body, story_scope_ids=story_scope_ids
            )
        except ValueError as exc:
            yield (json.dumps({"type": "error", "message": str(exc)}) + "\n").encode("utf-8")
            return
        except FileNotFoundError as exc:
            yield (
                json.dumps(
                    {
                        "type": "error",
                        "message": (
                            f"Failed to start Behave (Python subprocess): {exc}. "
                            "Is `behave` installed? Run: pip install -e '.[dev]' (includes behave)."
                        ),
                    }
                )
                + "\n"
            ).encode("utf-8")
            return
        except Exception as exc:  # noqa: BLE001
            logger.exception("run_tests_stream_failed")
            yield (json.dumps({"type": "error", "message": str(exc)}) + "\n").encode("utf-8")
            return

        done_payload: dict[str, Any] = {
            "type": "done",
            "returncode": rc,
            "run_id": run_meta.get("run_id"),
            "execution_uid": persistence.execution_uid,
        }
        if persistence.summary:
            done_payload["summary"] = persistence.summary.model_dump()
        done_payload["persistence"] = persistence.model_dump()
        yield (json.dumps(done_payload, ensure_ascii=False) + "\n").encode("utf-8")

    return StreamingResponse(
        ndjson_stream(),
        media_type="application/x-ndjson; charset=utf-8",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/persist-execution-results", response_model=PersistExecutionResultsResponse)
async def post_persist_execution_results(
    request: Request,
    body: PersistExecutionResultsRequest,
) -> PersistExecutionResultsResponse:
    """
    Upsert the latest session Behave report into Postgres without re-running tests.
    Used by the frontend after multi-stream execute for a final DB sync.
    """
    session_id = (body.session_id or "").strip()
    if not session_id:
        raise HTTPException(status_code=400, detail="session_id is required")

    story_scope_ids = _story_scope_ids_for_behave_run(
        RunTestsRequest(
            session_id=session_id,
            api_base_url="http://127.0.0.1:1",
            story_ids=body.story_ids,
            story_id=None,
            issue_key=body.issue_key,
            issue_keys=body.issue_keys,
        )
    )
    run_body = RunTestsRequest(
        session_id=session_id,
        api_base_url="http://127.0.0.1:1",
        story_ids=body.story_ids,
        issue_key=body.issue_key,
        issue_keys=body.issue_keys,
        persist_results=True,
    )
    persistence = await _persist_execute_run_results(
        request, run_body, story_scope_ids=story_scope_ids
    )
    return PersistExecutionResultsResponse.model_validate(persistence.model_dump())


@router.get("/reports/latest")
async def get_latest_report_json(session_id: str | None = None) -> JSONResponse:
    if not (session_id or "").strip():
        raise HTTPException(status_code=400, detail="session_id is required")
    report_path = session_reports_dir(session_id.strip()) / "report.json"
    if not report_path.is_file():
        raise HTTPException(status_code=404, detail="report.json not found")
    # Behave json.pretty emits a JSON array of features, not an object — avoid dict-only response_model validation
    try:
        payload: Any = load_behave_report_from_path(report_path)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return JSONResponse(content=payload)


@router.post("/reports/save")
async def save_behave_report_json(body: SaveBehaveReportRequest) -> dict[str, Any]:
    """Persist client-built Behave JSON (e.g. Web App Playwright runs) for upload / Xray publish."""
    session_id = (body.session_id or "").strip()
    if not session_id:
        raise HTTPException(status_code=400, detail="session_id is required")

    report_dir = session_reports_dir(session_id)
    report_dir.mkdir(parents=True, exist_ok=True)

    payload = body.report
    if isinstance(payload, dict) and isinstance(payload.get("features"), list):
        payload = payload["features"]
    if not isinstance(payload, list):
        raise HTTPException(status_code=400, detail="report must be a JSON array of Behave features")

    report_path = report_dir / "report.json"
    report_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    if body.run_meta:
        meta_path = report_dir / "run_meta.json"
        merged_meta = dict(body.run_meta)
        if meta_path.is_file():
            try:
                existing = json.loads(meta_path.read_text(encoding="utf-8"))
                if isinstance(existing, dict):
                    old_videos = existing.get("scenario_videos")
                    new_videos = merged_meta.get("scenario_videos")
                    if isinstance(old_videos, dict) or isinstance(new_videos, dict):
                        merged_meta["scenario_videos"] = {
                            **(old_videos if isinstance(old_videos, dict) else {}),
                            **(new_videos if isinstance(new_videos, dict) else {}),
                        }
            except Exception:
                pass
        meta_path.write_text(json.dumps(merged_meta, ensure_ascii=False, indent=2), encoding="utf-8")

    return {"ok": True, "session_id": session_id, "report_path": str(report_path)}


@router.post("/materialize-tests-from-db")
async def materialize_tests_from_db(body: MaterializeFromDbRequest) -> dict[str, Any]:
    """Write .feature files from Postgres for a Jira issue; response shape mirrors orchestrate output.files."""
    session_id = (body.session_id or "").strip()
    story_id = (body.story_id or "").strip()
    issue_key = (body.issue_key or "").strip()
    if not session_id or not story_id or not issue_key:
        raise HTTPException(
            status_code=400,
            detail="session_id, story_id, and issue_key are required",
        )

    warnings: list[str] = []
    file_payloads: list[dict[str, str]] = []

    try:
        file_payloads = file_payloads_from_jira_feature_table(
            session_id=session_id, story_id=story_id, jira_key=issue_key
        )
        if file_payloads:
            warnings.append("restored_from_stored_feature_source")
    except DBError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not file_payloads:
        try:
            rows = get_test_cases_for_jira_key(issue_key)
        except DBError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        built, w = build_materialize_files(
            session_id=session_id,
            story_id=story_id,
            issue_key=issue_key,
            rows=rows,
        )
        warnings.extend(w)
        file_payloads = [{"path": f["path"], "content": f["content"]} for f in built]

    if not file_payloads:
        raise HTTPException(
            status_code=400,
            detail={
                "message": (
                    "No test cases could be materialized for this issue "
                    "(no stored .feature files and no restorable rows with method/endpoint)."
                ),
                "warnings": warnings,
            },
        )

    ensure_session(session_id)
    try:
        written_paths = persist_feature_files_from_output(
            session_id=session_id,
            story_id=story_id,
            files=file_payloads,
        )
    except ValueError as exc:
        logger.exception("materialize_persist_failed")
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    resp = OrchestrateResponse(
        output={
            "files": file_payloads,
            "session_id": session_id,
            "story_id": story_id,
            "issue_key": issue_key,
            "materialize_warnings": warnings,
            "written_paths": written_paths,
        },
        metadata=None,
    )
    return resp.model_dump()


@router.get("/data")
async def get_qa_data(request: Request, issue_key: str | None = None) -> dict[str, Any]:
    resolved_issue_key = request.headers.get("x-jira-issue-key") or issue_key
    access_token = access_token_from_request(request)
    if resolved_issue_key:
        jira_details = await _fetch_jira_details(resolved_issue_key, access_token)
    else:
        jira_details = _manual_jira_details("MANUAL-UPLOAD")
        jira_details["summary"] = "Manual upload via text file"
        jira_details["description"] = (
            "This entry was created by manual upload using a text file. No Jira ticket was provided."
        )
        jira_details["labels"] = ["manual-upload"]
    snapshot = assemble_snapshot(jira_details=jira_details)
    return snapshot


@router.options("/upload")
async def upload_options() -> dict[str, Any]:
    return {"ok": True}


@router.post("/upload")
async def upload_qa_data(
    request: Request,
    background_tasks: BackgroundTasks,
    issue_key: Optional[str] = Body(default=None, embed=True),
    session_id: Optional[str] = Body(default=None, embed=True),
    issue_keys: Optional[list[str]] = Body(default=None, embed=True),
    runner_account_id: Optional[str] = Body(default=None, embed=True),
    runner_display_name: Optional[str] = Body(default=None, embed=True),
    issue_key_query: Optional[str] = None,
) -> dict[str, Any]:
    background_tasks.add_task(cleanup_stale_sessions)

    resolved_session_id = (session_id or request.headers.get("x-session-id") or "").strip()
    if not resolved_session_id:
        raise HTTPException(status_code=400, detail="session_id is required")

    resolved_issue_key = issue_key or issue_key_query or request.headers.get("x-jira-issue-key")
    story_ids = list_session_story_ids(resolved_session_id)

    requested_list = [str(x).strip() for x in (issue_keys or []) if x is not None and str(x).strip()]
    requested_list = list(dict.fromkeys(requested_list))

    if requested_list:
        story_ids = _workspace_ids_matching_issue_keys(story_ids, requested_list)
        if not story_ids:
            raise HTTPException(
                status_code=400,
                detail="No session workspace found for the requested story keys in this session.",
            )
    elif story_ids and resolved_issue_key:
        target_story = resolve_story_id(None, resolved_issue_key, "").strip() or None
        if target_story:
            issue_key_stripped = (resolved_issue_key or "").strip()
            filtered = [s for s in story_ids if s == target_story or s == issue_key_stripped]
            if filtered:
                story_ids = filtered
            else:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"No workspace data for issue {issue_key_stripped!r} in this session "
                        "(folder name must match the Jira key). Omit issue_key to upload all stories in the session, "
                        "or pass issue_keys with the keys you want."
                    ),
                )

    access_token = access_token_from_request(request)
    preferred_cloud_id, preferred_site_url = cloud_prefs_from_request(request)

    try:
        if story_ids:
            uploaded: list[dict[str, Any]] = []
            total_test_cases = 0
            for story_id in story_ids:
                jira_details = await _fetch_jira_details(
                    story_id,
                    access_token,
                    preferred_cloud_id=preferred_cloud_id,
                    preferred_site_url=preferred_site_url,
                )
                snapshot = assemble_story_snapshot(
                    story_id=story_id,
                    jira_details=jira_details,
                    session_id=resolved_session_id,
                )
                if len(snapshot.get("test_cases", [])) == 0:
                    continue
                execs = _merge_runner_into_executions(
                    list(snapshot.get("executions", [])),
                    runner_account_id,
                    runner_display_name,
                )
                result = ingest_snapshot(
                    jira_details=snapshot.get("jira_details"),
                    test_cases=snapshot.get("test_cases", []),
                    executions=execs,
                )
                jk = (snapshot.get("jira_details") or {}).get("key") or story_id
                try:
                    n_feat = persist_jira_feature_files_from_disk(
                        resolved_session_id, story_id, str(jk).strip()
                    )
                except Exception as persist_exc:
                    logger.warning(
                        "jira_feature_source_persist_failed story=%s jira_key=%s err=%s",
                        story_id,
                        jk,
                        persist_exc,
                    )
                    n_feat = 0
                total_test_cases += len(snapshot.get("test_cases", []))
                uploaded.append(
                    {
                        "story_id": story_id,
                        "jira_key": snapshot.get("jira_details", {}).get("key"),
                        "jira_details_id": result.get("jira_details_id"),
                        "test_cases": len(snapshot.get("test_cases", [])),
                        "execution_ids": result.get("execution_ids", []),
                        "feature_files_stored": n_feat,
                    }
                )
            mark_session_finalized(resolved_session_id)
            background_tasks.add_task(cleanup_stale_sessions)
            return {
                "uploaded": uploaded,
                "stories_uploaded": len(uploaded),
                "total_test_cases_uploaded": total_test_cases,
            }

        if resolved_issue_key:
            jira_details = await _fetch_jira_details(
                resolved_issue_key,
                access_token,
                preferred_cloud_id=preferred_cloud_id,
                preferred_site_url=preferred_site_url,
            )
        else:
            jira_details = _manual_jira_details("MANUAL-UPLOAD")

        snapshot = assemble_snapshot(jira_details=jira_details, session_id=resolved_session_id)
        execs = _merge_runner_into_executions(
            list(snapshot.get("executions", [])),
            runner_account_id,
            runner_display_name,
        )
        result = ingest_snapshot(
            jira_details=snapshot.get("jira_details"),
            test_cases=snapshot.get("test_cases", []),
            executions=execs,
        )
        if len(snapshot.get("test_cases", [])) > 0 and resolved_issue_key:
            sid = resolve_story_id(None, resolved_issue_key, "").strip() or None
            jk = (snapshot.get("jira_details") or {}).get("key") or resolved_issue_key
            if sid and jk:
                try:
                    persist_jira_feature_files_from_disk(resolved_session_id, sid, str(jk).strip())
                except Exception as persist_exc:
                    logger.warning(
                        "jira_feature_source_persist_failed single story=%s jira_key=%s err=%s",
                        sid,
                        jk,
                        persist_exc,
                    )
        mark_session_finalized(resolved_session_id)
        background_tasks.add_task(cleanup_stale_sessions)
        return {"uploaded": result}
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("upload_failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


async def _fetch_jira_details(
    issue_key: str,
    access_token: str | None = None,
    *,
    preferred_cloud_id: str | None = None,
    preferred_site_url: str | None = None,
) -> dict[str, Any]:
    if access_token:
        ctx = await get_cloud_context(
            access_token,
            preferred_cloud_id=preferred_cloud_id,
            preferred_site_url=preferred_site_url,
        )
        cloud_id = ctx["cloud_id"]
        site_url = (ctx.get("site_url") or "").strip() or None
        params = {
            "fields": (
                "summary,description,status,assignee,reporter,created,updated,labels,comment,attachment,"
                "parent,customfield_10014,customfield_10011,customfield_10008"
            ),
            "expand": "renderedFields",
        }
        data = await cloud_get_json(access_token, cloud_id, f"/issue/{issue_key}", params)
        return issue_payload_to_qa_dict(data, jira_base_url=site_url)

    settings = get_settings()
    base_url = os.environ.get("JIRA_BASE_URL", settings.JIRA_BASE_URL)
    email = os.environ.get("JIRA_EMAIL", settings.JIRA_EMAIL)
    api_token = os.environ.get("JIRA_API_TOKEN", settings.JIRA_API_TOKEN)
    if not (base_url and email and api_token):
        raise HTTPException(status_code=500, detail="Jira credentials not configured")

    site_base = base_url.rstrip("/")
    url = f"{site_base}/rest/api/3/issue/{issue_key}"
    params = {
        "fields": (
            "summary,description,status,assignee,reporter,created,updated,labels,comment,attachment,"
            "parent,customfield_10014,customfield_10011,customfield_10008"
        ),
        "expand": "renderedFields",
    }
    auth = (email.strip(), api_token.strip())
    headers = {"Accept": "application/json"}

    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(url, auth=auth, headers=headers, params=params)
        if resp.status_code == 404:
            raise HTTPException(status_code=404, detail=f"Jira issue {issue_key} not found")
        if resp.status_code == 401:
            raise HTTPException(status_code=401, detail="Jira authentication failed")
        resp.raise_for_status()
        data = resp.json()

    return issue_payload_to_qa_dict(data, jira_base_url=site_base)


def _manual_jira_details(issue_key: str) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    settings = get_settings()
    base = (os.environ.get("JIRA_BASE_URL", settings.JIRA_BASE_URL) or "").strip().rstrip("/") or None
    return {
        "key": issue_key,
        "summary": f"Generated test assets for {issue_key}",
        "description": "Auto-generated from session feature artifacts.",
        "jira_base_url": base,
        "status": "manual",
        "assignee": None,
        "reporter": None,
        "created": now_iso,
        "updated": now_iso,
        "labels": ["manual-upload", "bulk-session"],
        "comments": [],
        "attachments": [],
        "jira_internal_id": None,
        "epic_id": None,
        "epic_name": None,
        "created_at": now_iso,
        "updated_at": now_iso,
    }

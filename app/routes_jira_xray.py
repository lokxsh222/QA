from __future__ import annotations

import asyncio
import json
import logging
import os
from typing import Any

import httpx
from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.responses import JSONResponse

from app.config import get_settings, resolved_frontend_poc_base
from app.db import compute_intent_hash, get_connection, get_test_cases_for_jira_key
from app.jira_failed_bugs import (
    behave_feature_list,
    bug_description_adf,
    build_brief_failure_summary,
    failure_digest_lines,
    infer_story_key_from_behave_uri,
    is_safe_behave_video_filename,
    iter_failed_scenarios,
    load_behave_report_from_path,
    resolve_scenario_video_filename,
    sanitize_filename_part,
)
from app.jira_oauth_client import access_token_from_request, cloud_rest_base, get_cloud_id_for_request
from app.qa_assembler import list_session_story_ids
from app.schemas import PublishFailedBehaveBugsRequest, TestCaseListResponse, TestCaseSummary
from app.session_workspace import session_reports_dir

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["jira-xray"])

_MAX_JIRA_VIDEO_BYTES = 10 * 1024 * 1024


async def _fetch_frontend_poc_video_bytes(filename: str) -> bytes | None:
    if not is_safe_behave_video_filename(filename):
        return None
    base = resolved_frontend_poc_base()
    if not base:
        return None
    url = f"{base.rstrip('/')}/behave-videos/{filename}"
    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.get(url)
        if resp.status_code == 200 and resp.content:
            return resp.content
    except Exception as exc:
        logger.warning("fetch_frontend_poc_video_failed filename=%s err=%s", filename, exc)
    return None


def _failure_attachments_for_scenario(
    *,
    feature_name: str,
    scenario_name: str,
    story_key: str,
    status: str,
    element: dict[str, Any],
    digest_lines: list[str],
    run_meta: dict[str, Any] | None,
    video_bytes: bytes | None,
    video_filename: str | None,
) -> list[tuple[str, bytes, str]]:
    """Return (filename, body, mime) tuples to upload to Jira."""
    safe = sanitize_filename_part(scenario_name, "scenario")
    out: list[tuple[str, bytes, str]] = []
    if video_bytes and video_filename:
        out.append((f"recording-{safe}.webm", video_bytes, "video/webm"))
    summary = build_brief_failure_summary(
        feature_name=feature_name,
        scenario_name=scenario_name,
        story_key=story_key,
        status=status,
        element=element,
        digest_lines=digest_lines,
    )
    if video_filename and not video_bytes:
        summary += f"\n\nPlaywright recording `{video_filename}` was recorded but could not be attached (missing or too large)."
    out.append((f"failure-summary-{safe}.txt", summary.encode("utf-8"), "text/plain; charset=UTF-8"))
    return out


@router.get("/jira/issue/{issue_key}/test_cases", response_model=TestCaseListResponse)
async def get_jira_issue_test_cases(issue_key: str, request: Request) -> TestCaseListResponse:
    req_id = request.headers.get("x-request-id") or request.headers.get("x-correlation-id")
    log_ctx = {"request_id": req_id, "jira_issue_key": issue_key}
    try:
        rows = get_test_cases_for_jira_key(issue_key)
        return TestCaseListResponse(test_cases=[TestCaseSummary.model_validate(r) for r in rows])
    except Exception as e:
        logger.error("failed_fetch_test_cases %s ctx=%s", e, log_ctx)
        raise HTTPException(status_code=500, detail=f"Failed to fetch test cases: {e}") from e


@router.get("/jira/issue/{issue_key}/diagnostics")
async def get_jira_issue_diagnostics(issue_key: str, request: Request) -> dict[str, Any]:
    req_id = request.headers.get("x-request-id") or request.headers.get("x-correlation-id")
    log_ctx = {"request_id": req_id, "jira_issue_key": issue_key}
    try:
        with get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT oid, key, summary FROM jira_details WHERE key = %(key)s LIMIT 1",
                    {"key": issue_key},
                )
                jira_row = cur.fetchone() or None

                if not jira_row:
                    return {
                        "jira_found": False,
                        "jira": None,
                        "executions_count": 0,
                        "executions_with_test_case": 0,
                        "test_cases_count": 0,
                        "executions_sample": [],
                        "test_cases_sample": [],
                    }

                jd_oid = jira_row.get("oid")

                cur.execute(
                    "SELECT COUNT(*) AS cnt FROM test_execution_set WHERE jira_details_id = %(jd_oid)s",
                    {"jd_oid": jd_oid},
                )
                executions_count = int((cur.fetchone() or {}).get("cnt") or 0)

                cur.execute(
                    "SELECT COUNT(DISTINCT tes.execution_uid) AS cnt FROM test_execution_set tes "
                    "JOIN test_case tc ON tc.execution_uid = tes.execution_uid WHERE tes.jira_details_id = %(jd_oid)s",
                    {"jd_oid": jd_oid},
                )
                executions_with_tc = int((cur.fetchone() or {}).get("cnt") or 0)

                cur.execute(
                    "SELECT COUNT(DISTINCT tc.oid) AS cnt FROM test_case tc "
                    "JOIN test_execution_set tes ON tc.execution_uid = tes.execution_uid WHERE tes.jira_details_id = %(jd_oid)s",
                    {"jd_oid": jd_oid},
                )
                test_cases_count = int((cur.fetchone() or {}).get("cnt") or 0)

                cur.execute(
                    "SELECT oid, execution_uid, started_at, request_json "
                    "FROM test_execution_set WHERE jira_details_id = %(jd_oid)s "
                    "ORDER BY started_at DESC NULLS LAST LIMIT 50",
                    {"jd_oid": jd_oid},
                )
                exec_rows = cur.fetchall() or []

                cur.execute(
                    "SELECT DISTINCT tc.oid AS oid, tc.name AS name FROM test_case tc "
                    "JOIN test_execution_set tes ON tc.execution_uid = tes.execution_uid "
                    "WHERE tes.jira_details_id = %(jd_oid)s ORDER BY tc.name ASC LIMIT 50",
                    {"jd_oid": jd_oid},
                )
                tc_rows = cur.fetchall() or []

        def _to_iso(value: object) -> str | None:
            if value is None:
                return None
            try:
                return value.isoformat()  # type: ignore[attr-defined]
            except Exception:
                return str(value)

        exec_sample = []
        with get_connection() as conn2:
            for r in exec_rows:
                matched = None
                match_method = None
                execution_uid = r.get("execution_uid")
                if execution_uid:
                    with conn2.cursor() as c2:
                        c2.execute(
                            "SELECT oid,name FROM test_case WHERE execution_uid = %(execution_uid)s ORDER BY name ASC LIMIT 1",
                            {"execution_uid": execution_uid},
                        )
                        trow = c2.fetchone() or None
                        if trow:
                            matched = {"oid": str(trow.get("oid") or ""), "name": trow.get("name")}
                            match_method = "execution_uid"

                req_json = r.get("request_json") or {}
                intent_hash = None
                if isinstance(req_json, dict):
                    intent_hash = req_json.get("intent_hash") or req_json.get("intent")
                if not matched and intent_hash:
                    with conn2.cursor() as c2:
                        c2.execute(
                            "SELECT oid,name FROM test_case WHERE intent_hash = %(ih)s LIMIT 1",
                            {"ih": intent_hash},
                        )
                        trow = c2.fetchone() or None
                        if trow:
                            matched = {"oid": str(trow.get("oid") or ""), "name": trow.get("name")}
                            match_method = "intent_hash_in_request"
                if not matched and isinstance(req_json, dict):
                    endpoint = req_json.get("endpoint") or req_json.get("path") or req_json.get("url")
                    name = req_json.get("name") or req_json.get("scenario") or ""
                    payloads = req_json.get("payloads") or req_json.get("body") or {}
                    try:
                        computed = compute_intent_hash(str(endpoint or ""), str(name or ""), payloads or {})
                        with conn2.cursor() as c2:
                            c2.execute(
                                "SELECT oid,name FROM test_case WHERE intent_hash = %(ih)s LIMIT 1",
                                {"ih": computed},
                            )
                            trow = c2.fetchone() or None
                            if trow:
                                matched = {"oid": str(trow.get("oid") or ""), "name": trow.get("name")}
                                match_method = "computed_intent_hash"
                    except Exception:
                        matched = None
                exec_sample.append(
                    {
                        "oid": str(r.get("oid") or ""),
                        "execution_uid": r.get("execution_uid"),
                        "started_at": _to_iso(r.get("started_at")),
                        "matched_test_case": matched,
                        "match_method": match_method,
                    }
                )

        tc_sample = [{"oid": str(r.get("oid") or ""), "name": r.get("name")} for r in tc_rows]

        return {
            "jira_found": True,
            "jira": {
                "oid": str(jira_row.get("oid") or ""),
                "key": jira_row.get("key"),
                "summary": jira_row.get("summary"),
            },
            "executions_count": executions_count,
            "executions_with_test_case": executions_with_tc,
            "test_cases_count": test_cases_count,
            "executions_sample": exec_sample,
            "test_cases_sample": tc_sample,
        }
    except Exception as e:
        logger.error("jira_diagnostics_failed %s ctx=%s", e, log_ctx)
        raise HTTPException(status_code=500, detail=f"Failed to run diagnostics: {e}") from e


@router.post("/jira/publish-failed-bugs")
async def publish_failed_behave_bugs_to_jira(
    request: Request,
    body: PublishFailedBehaveBugsRequest,
) -> dict[str, Any]:
    """Create Jira Bug issues for each failed Behave scenario, link to the user story, attach details."""
    settings = get_settings()
    req_id = request.headers.get("x-request-id") or request.headers.get("x-correlation-id")
    sk = body.story_key.strip()
    sid = body.session_id.strip()
    log_ctx = {"request_id": req_id, "jira_story_id": sk, "session_id": sid}

    if not sk or "-" not in sk:
        return JSONResponse(
            status_code=400,
            content={"error": "Invalid story_key. Expected a Jira issue key e.g. QA-123"},
        )
    if not sid:
        return JSONResponse(status_code=400, content={"error": "session_id is required"})

    access_token_oauth = access_token_from_request(request)
    json_headers: dict[str, str] = {"Accept": "application/json", "Content-Type": "application/json"}
    basic_auth: tuple[str, str] | None = None

    if access_token_oauth:
        try:
            cloud_id = await get_cloud_id_for_request(request)
        except HTTPException as exc:
            detail = exc.detail
            err_msg = detail if isinstance(detail, str) else "Jira OAuth failed"
            return JSONResponse(status_code=exc.status_code, content={"error": err_msg})
        api_base = cloud_rest_base(cloud_id)
        json_headers = {**json_headers, "Authorization": f"Bearer {access_token_oauth}"}
    else:
        jira_base_url = os.environ.get("JIRA_BASE_URL", settings.JIRA_BASE_URL)
        jira_email = os.environ.get("JIRA_EMAIL", settings.JIRA_EMAIL)
        jira_api_token = os.environ.get("JIRA_API_TOKEN", settings.JIRA_API_TOKEN)
        if not (jira_base_url and jira_email and jira_api_token):
            logger.error("Jira credentials not configured ctx=%s", log_ctx)
            return JSONResponse(
                status_code=500,
                content={
                    "error": "Jira credentials not configured",
                    "details": "Sign in with Jira in the UI, or set JIRA_BASE_URL, JIRA_EMAIL, and JIRA_API_TOKEN on the server.",
                },
            )
        api_base = f"{jira_base_url.rstrip('/')}/rest/api/3"
        basic_auth = (jira_email.strip(), jira_api_token.strip())

    report_path = session_reports_dir(sid) / "report.json"
    report_payload: Any
    if body.behave_report is not None:
        report_payload = body.behave_report
    elif report_path.is_file():
        try:
            report_payload = load_behave_report_from_path(report_path)
        except ValueError as exc:
            return JSONResponse(status_code=400, content={"error": str(exc)})
    else:
        return JSONResponse(
            status_code=400,
            content={
                "error": (
                    f"report.json not found for session_id={sid!r}. Run tests first, "
                    "or include behave_report in the request body (merged client snapshot)."
                )
            },
        )

    features = behave_feature_list(report_payload)
    failures = iter_failed_scenarios(features)
    if not failures:
        return JSONResponse(
            status_code=400,
            content={"error": "No failed scenarios in the Behave report."},
        )

    run_meta_path = session_reports_dir(sid) / "run_meta.json"
    run_meta_dict: dict[str, Any] | None = None
    if run_meta_path.is_file():
        try:
            meta = json.loads(run_meta_path.read_text(encoding="utf-8"))
            if isinstance(meta, dict):
                run_meta_dict = meta
        except Exception:
            run_meta_dict = None

    project_key_default = sk.split("-", 1)[0]
    bug_type = (settings.JIRA_BUG_ISSUE_TYPE or "Bug").strip() or "Bug"
    create_url = f"{api_base}/issue"
    link_url = f"{api_base}/issueLink"

    created: list[dict[str, str]] = []
    errors: list[dict[str, str]] = []

    def _auth_headers_for_attach() -> dict[str, str]:
        h: dict[str, str] = {"Accept": "application/json", "X-Atlassian-Token": "no-check"}
        if access_token_oauth:
            h["Authorization"] = f"Bearer {access_token_oauth}"
        return h

    http_timeout = float(settings.XRAY_HTTP_TIMEOUT_SECONDS)
    async with httpx.AsyncClient(timeout=http_timeout) as client:
        for feature_name, scenario_name, element, feature_uri in failures:
            target_story = infer_story_key_from_behave_uri(feature_uri, sid, sk)
            project_key = target_story.split("-", 1)[0] if "-" in target_story else project_key_default
            status = str(element.get("status") or "failed")
            digest_lines = failure_digest_lines(element)
            digest_text = "\n\n".join(digest_lines) if digest_lines else ""
            description = bug_description_adf(
                feature_name=feature_name,
                scenario_name=scenario_name,
                status=status,
                digest_text=digest_text,
                story_key=target_story,
                element=element,
                run_meta=run_meta_dict,
                session_id=sid,
                feature_uri=feature_uri,
            )
            summary = f"[Behave] {feature_name} — {scenario_name}"
            if len(summary) > 240:
                summary = summary[:237] + "..."

            issue_payload = {
                "fields": {
                    "project": {"key": project_key},
                    "summary": summary,
                    "description": description,
                    "issuetype": {"name": bug_type},
                }
            }
            try:
                resp = await client.post(
                    create_url,
                    headers=json_headers,
                    auth=basic_auth,
                    json=issue_payload,
                )
            except Exception as exc:
                errors.append({"scenario": scenario_name, "error": str(exc)})
                continue
            if resp.status_code not in (200, 201):
                errors.append({"scenario": scenario_name, "error": resp.text})
                continue
            body = resp.json() or {}
            bug_key = str(body.get("key") or "").strip()
            if not bug_key:
                errors.append({"scenario": scenario_name, "error": "Missing issue key in Jira response"})
                continue

            try:
                link_resp = await client.post(
                    link_url,
                    headers=json_headers,
                    auth=basic_auth,
                    json={
                        "type": {"name": "Relates"},
                        "inwardIssue": {"key": bug_key},
                        "outwardIssue": {"key": target_story},
                    },
                )
            except Exception as exc:
                errors.append({"scenario": scenario_name, "issue_key": bug_key, "error": f"link: {exc}"})
                continue
            if link_resp.status_code not in (200, 201, 204):
                errors.append(
                    {"scenario": scenario_name, "issue_key": bug_key, "error": f"link: {link_resp.text}"}
                )
                continue

            attach_url = f"{api_base}/issue/{bug_key}/attachments"
            video_fn = resolve_scenario_video_filename(run_meta_dict, scenario_name)
            video_bytes: bytes | None = None
            if video_fn:
                video_bytes = await _fetch_frontend_poc_video_bytes(video_fn)
                if video_bytes and len(video_bytes) > _MAX_JIRA_VIDEO_BYTES:
                    logger.info(
                        "publish_failed_bugs_video_too_large scenario=%s bytes=%s",
                        scenario_name,
                        len(video_bytes),
                    )
                    video_bytes = None
            attachment_files = _failure_attachments_for_scenario(
                feature_name=feature_name,
                scenario_name=scenario_name,
                story_key=target_story,
                status=status,
                element=element,
                digest_lines=digest_lines,
                run_meta=run_meta_dict,
                video_bytes=video_bytes,
                video_filename=video_fn,
            )
            attach_ok = True
            for attach_name, attach_body, attach_mime in attachment_files:
                try:
                    attach_resp = await client.post(
                        attach_url,
                        headers=_auth_headers_for_attach(),
                        auth=basic_auth,
                        files={"file": (attach_name, attach_body, attach_mime)},
                    )
                except Exception as exc:
                    errors.append({"scenario": scenario_name, "issue_key": bug_key, "error": f"attach: {exc}"})
                    attach_ok = False
                    break
                if attach_resp.status_code not in (200, 201):
                    errors.append(
                        {
                            "scenario": scenario_name,
                            "issue_key": bug_key,
                            "error": f"attach: {attach_resp.text}",
                        }
                    )
                    attach_ok = False
                    break
            if not attach_ok:
                continue

            created.append({"scenario": scenario_name, "issue_key": bug_key, "story_key": target_story})

    overall_success = len(errors) == 0 and len(created) == len(failures)
    logger.info(
        "publish_failed_bugs_complete story=%s session=%s created=%s errors=%s success=%s ctx=%s",
        sk,
        sid,
        len(created),
        len(errors),
        overall_success,
        log_ctx,
    )
    return {
        "success": overall_success,
        "story_key": sk,
        "created": created,
        "errors": errors,
    }


@router.post("/xray/upload")
async def create_jira_test_execution_and_issues(
    request: Request,
    issue_id: str | None = Body(default=None, embed=True),
    issue_ids: list[str] | None = Body(default=None, embed=True),
    session_id: str | None = Body(default=None, embed=True),
) -> dict[str, Any]:
    settings = get_settings()
    req_id = request.headers.get("x-request-id") or request.headers.get("x-correlation-id")
    log_ctx = {
        "request_id": req_id,
        "jira_issue_id": issue_id,
        "jira_issue_ids_count": len(issue_ids or []),
        "session_id": session_id,
    }

    access_token_oauth = access_token_from_request(request)
    req_headers = {"Accept": "application/json", "Content-Type": "application/json"}
    basic_auth: tuple[str, str] | None = None

    if access_token_oauth:
        try:
            cloud_id = await get_cloud_id_for_request(request)
        except HTTPException as exc:
            detail = exc.detail
            err_msg = detail if isinstance(detail, str) else "Jira OAuth failed"
            return JSONResponse(status_code=exc.status_code, content={"error": err_msg})
        api_base = cloud_rest_base(cloud_id)
        req_headers = {**req_headers, "Authorization": f"Bearer {access_token_oauth}"}
    else:
        jira_base_url = os.environ.get("JIRA_BASE_URL", settings.JIRA_BASE_URL)
        jira_email = os.environ.get("JIRA_EMAIL", settings.JIRA_EMAIL)
        jira_api_token = os.environ.get("JIRA_API_TOKEN", settings.JIRA_API_TOKEN)
        if not (jira_base_url and jira_email and jira_api_token):
            logger.error("Jira credentials not configured ctx=%s", log_ctx)
            return JSONResponse(
                status_code=500,
                content={
                    "error": "Jira credentials not configured",
                    "details": "Sign in with Jira in the UI, or set JIRA_BASE_URL, JIRA_EMAIL, and JIRA_API_TOKEN on the server.",
                },
            )
        api_base = f"{jira_base_url.rstrip('/')}/rest/api/3"
        basic_auth = (jira_email.strip(), jira_api_token.strip())

    target_issue_ids: list[str] = []
    for candidate in issue_ids or []:
        normalized = (candidate or "").strip()
        if normalized:
            target_issue_ids.append(normalized)
    if not target_issue_ids and (issue_id or "").strip():
        target_issue_ids.append((issue_id or "").strip())
    if not target_issue_ids and (session_id or "").strip():
        target_issue_ids = list_session_story_ids((session_id or "").strip())

    if not target_issue_ids:
        return JSONResponse(
            status_code=400,
            content={"error": "Provide issue_id, issue_ids, or session_id with generated stories"},
        )

    target_issue_ids = sorted(set(target_issue_ids))

    create_url = f"{api_base}/issue"
    link_url = f"{api_base}/issueLink"

    max_concurrency = max(1, int(settings.XRAY_UPLOAD_MAX_CONCURRENCY))
    jira_request_semaphore = asyncio.Semaphore(max_concurrency)

    async def _post_json_limited(client: httpx.AsyncClient, url: str, payload: dict) -> tuple[bool, str]:
        try:
            async with jira_request_semaphore:
                resp = await client.post(url, headers=req_headers, auth=basic_auth, json=payload)
        except Exception as exc:
            return False, str(exc)
        if resp.status_code not in (200, 201, 204):
            return False, resp.text
        return True, ""

    async def _create_issue_limited(client: httpx.AsyncClient, payload: dict) -> tuple[bool, dict | None, str]:
        try:
            async with jira_request_semaphore:
                resp = await client.post(create_url, headers=req_headers, auth=basic_auth, json=payload)
        except Exception as exc:
            return False, None, str(exc)
        if resp.status_code not in (200, 201):
            return False, None, resp.text
        return True, (resp.json() or {}), ""

    async def _process_story(client: httpx.AsyncClient, story_key: str) -> dict[str, object]:
        story_ctx = {**log_ctx, "jira_story_id": story_key}
        story_success = True

        if "-" not in story_key:
            return {
                "story_id": story_key,
                "success": False,
                "error": "Invalid Jira Issue ID format. Expected e.g. QA-123",
            }

        project_key = story_key.split("-")[0]

        try:
            test_cases = get_test_cases_for_jira_key(story_key)
        except Exception as exc:
            return {
                "story_id": story_key,
                "success": False,
                "error": f"Failed to fetch test cases from DB: {exc}",
            }

        test_execution_payload = {
            "fields": {
                "project": {"key": project_key},
                "summary": f"Automated Test Execution for {story_key}",
                "description": {
                    "type": "doc",
                    "version": 1,
                    "content": [
                        {
                            "type": "heading",
                            "attrs": {"level": 3},
                            "content": [{"type": "text", "text": f"Test Execution for {story_key}"}],
                        },
                        {
                            "type": "paragraph",
                            "content": [{"type": "text", "text": "Created by QA automation."}],
                        },
                    ],
                },
                "issuetype": {"name": "Test Execution"},
            }
        }

        created_exec_ok, created_exec_body, created_exec_error = await _create_issue_limited(
            client, test_execution_payload
        )
        if not created_exec_ok:
            return {
                "story_id": story_key,
                "success": False,
                "error": f"Failed to create Test Execution: {created_exec_error}",
            }

        test_execution_key = (created_exec_body or {}).get("key")
        if not test_execution_key:
            return {
                "story_id": story_key,
                "success": False,
                "error": "Test Execution key missing in Jira response",
            }

        link_ok, link_err = await _post_json_limited(
            client,
            link_url,
            {
                "type": {"name": "Relates"},
                "inwardIssue": {"key": test_execution_key},
                "outwardIssue": {"key": story_key},
            },
        )
        if not link_ok:
            return {
                "story_id": story_key,
                "test_execution_key": test_execution_key,
                "success": False,
                "error": f"Failed to link Test Execution to Story: {link_err}",
            }

        async def _process_test_case(tc: dict[str, object]) -> dict[str, str]:
            nonlocal story_success

            scenario_name = str(tc.get("name") or "Unnamed Scenario")
            scenario_status = str(tc.get("last_status") or tc.get("status") or "unknown").upper()
            payload_text = json.dumps(tc.get("payloads") or {}, ensure_ascii=False, indent=2)
            assertions_text = json.dumps(tc.get("assertions") or [], ensure_ascii=False, indent=2)

            test_issue_payload = {
                "fields": {
                    "project": {"key": project_key},
                    "summary": f"Automated Test: {scenario_name} (from {story_key})",
                    "description": {
                        "type": "doc",
                        "version": 1,
                        "content": [
                            {
                                "type": "heading",
                                "attrs": {"level": 3},
                                "content": [{"type": "text", "text": scenario_name}],
                            },
                            {
                                "type": "paragraph",
                                "content": [{"type": "text", "text": f"Status: {scenario_status}"}],
                            },
                            {
                                "type": "heading",
                                "attrs": {"level": 4},
                                "content": [{"type": "text", "text": "Payload"}],
                            },
                            {
                                "type": "codeBlock",
                                "attrs": {"language": "json"},
                                "content": [{"type": "text", "text": payload_text}],
                            },
                            {
                                "type": "heading",
                                "attrs": {"level": 4},
                                "content": [{"type": "text", "text": "Assertions"}],
                            },
                            {
                                "type": "codeBlock",
                                "attrs": {"language": "json"},
                                "content": [{"type": "text", "text": assertions_text}],
                            },
                        ],
                    },
                    "issuetype": {"name": "Test"},
                }
            }

            create_ok, create_body, create_err = await _create_issue_limited(client, test_issue_payload)
            if not create_ok:
                story_success = False
                return {"scenario": scenario_name, "error": create_err}

            test_issue_key = (create_body or {}).get("key")
            if not test_issue_key:
                story_success = False
                return {"scenario": scenario_name, "error": "Missing test issue key"}

            link_tc_ok, link_tc_err = await _post_json_limited(
                client,
                link_url,
                {
                    "type": {"name": "Relates"},
                    "inwardIssue": {"key": test_issue_key},
                    "outwardIssue": {"key": test_execution_key},
                },
            )
            if not link_tc_ok:
                story_success = False
                return {
                    "scenario": scenario_name,
                    "test_issue_key": test_issue_key,
                    "error": link_tc_err,
                }

            return {
                "scenario": scenario_name,
                "test_issue_key": test_issue_key,
                "status": scenario_status,
            }

        created_issues = await asyncio.gather(*[_process_test_case(tc) for tc in test_cases]) if test_cases else []

        updated_execution_uids: list[str] = sorted(
            {str(tc.get("execution_uid")) for tc in test_cases if tc.get("execution_uid")}
        )

        logger.info(
            "xray_story_upload_complete story=%s exec_key=%s success=%s issues=%s ctx=%s",
            story_key,
            test_execution_key,
            story_success,
            len(created_issues),
            story_ctx,
        )

        return {
            "story_id": story_key,
            "test_execution_key": test_execution_key,
            "success": story_success,
            "created_issues": created_issues,
            "updated_execution_uids": updated_execution_uids,
            "db_test_case_count": len(test_cases),
        }

    http_timeout = float(settings.XRAY_HTTP_TIMEOUT_SECONDS)
    async with httpx.AsyncClient(timeout=http_timeout) as client:
        results = await asyncio.gather(*[_process_story(client, story_key) for story_key in target_issue_ids])

    overall_success = all(bool(result.get("success")) for result in results)
    logger.info(
        "xray_multi_story_upload_complete success=%s stories=%s concurrency=%s timeout=%s ctx=%s",
        overall_success,
        len(results),
        max_concurrency,
        http_timeout,
        log_ctx,
    )
    return {
        "success": overall_success,
        "stories": results,
    }

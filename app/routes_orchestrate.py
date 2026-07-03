from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from app.artifacts import persist_feature_files_from_output
from app.code_reader_client import build_code_scan_summary, call_code_scan
from app.db import DBError, get_test_cases_for_jira_key
from app.feature_creation_client import call_feature_creation_for_intent_plan
from app.gherkin_append import append_preview_files_to_story_workspace
from app.gherkin_from_db import build_materialize_files
from app.jira_feature_file_payloads import (
    enrich_qa_reuse_summary_with_scenario_counts,
    file_payloads_from_jira_feature_table,
    qa_reuse_summary_from_superagent_result,
)
from app.schemas import MergeStagedFeaturesRequest, OrchestrateRequest
from app.session_workspace import clear_story_workspace_tree, ensure_session
from app.superagent_client import call_superagent_agent_execute, trim_superagent_result

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/qa", tags=["orchestration"])


def _rpc_error_http_status(code: int | None) -> int:
    if code == -32000:
        return 502
    if code in (-32602, -32601):
        return 400
    return 502


@router.post("/orchestrate")
async def orchestrate(body: OrchestrateRequest, request: Request) -> dict[str, Any]:
    """
    Run full QA pipeline via superagent JSON-RPC agent.execute, persist feature files, return trimmed JSON.
    """
    ctx: dict[str, Any] = {}
    for hdr in ("x-correlation-id", "x-request-id", "X-Correlation-ID", "X-Request-ID"):
        v = request.headers.get(hdr)
        if v:
            key = "correlation_id" if "correlation" in hdr.lower() else "request_id"
            ctx[key] = v

    staged_preview = bool(body.qa_staged_merge_preview)

    inp = body.model_dump()
    inp.pop("qa_staged_merge_preview", None)

    # Clear only this story's feature tree so parallel multi-story orchestration and
    # mixed DB materialize + LLM runs do not wipe sibling stories under the session.
    if not staged_preview:
        clear_story_workspace_tree(body.session_id, body.story_id)
    ensure_session(body.session_id)

    if inp.get("qa_merge_saved_tests") and (body.issue_key or "").strip():
        ik = body.issue_key.strip()
        inp["issue_key"] = ik
        inp["qa_merge_saved_tests"] = True
        if not inp.get("db_test_case_rows"):
            try:
                inp["db_test_case_rows"] = get_test_cases_for_jira_key(ik)
            except DBError as exc:
                logger.warning("orchestrate_merge_fetch_db_rows_failed issue=%s err=%s", ik, exc)
                inp["db_test_case_rows"] = []

    if staged_preview:
        logger.info(
            "orchestrate_staged_merge_preview session=%s story=%s merge=%s",
            body.session_id,
            body.story_id,
            bool(inp.get("qa_merge_saved_tests")),
        )

    code_scan_fields: dict[str, Any] = {}
    if inp.get("code_aware_enabled") and str(inp.get("repo_url") or "").strip():
        selected_raw = inp.get("selected_files")
        has_explicit_selection = isinstance(selected_raw, list) and len(selected_raw) > 0
        prefetched_md = str(inp.get("code_scan_md") or "").strip()
        if has_explicit_selection:
            logger.info(
                "orchestrate_code_scan_selected session=%s story=%s repo=%s files=%s",
                body.session_id,
                body.story_id,
                inp.get("repo_url"),
                len(selected_raw),
            )
            code_scan_fields, scan_err = await call_code_scan(inp)
            if scan_err:
                logger.error(
                    "orchestrate_code_scan_failed session=%s story=%s err=%s",
                    body.session_id,
                    body.story_id,
                    scan_err,
                )
                raise HTTPException(
                    status_code=502,
                    detail={
                        "message": f"Code scan failed: {scan_err}",
                        "code": -32000,
                        "data": {"stage": "code_scan"},
                    },
                )
        elif prefetched_md:
            logger.info(
                "orchestrate_code_scan_reuse session=%s story=%s repo=%s md_chars=%s",
                body.session_id,
                body.story_id,
                inp.get("repo_url"),
                len(prefetched_md),
            )
            for key in (
                "code_scan_md",
                "code_scan_inventory",
                "code_scan_repo",
                "code_scan_repos",
                "scanned_files",
                "scanned_file_count",
                "scan_notes",
                "prior_art",
                "prior_art_found",
                "prior_art_sources",
                "scan_mode",
                "scan_scope",
                "target_layer",
                "language",
                "selected_files",
            ):
                if key in inp and inp[key] is not None:
                    code_scan_fields[key] = inp[key]
        else:
            logger.info(
                "orchestrate_code_scan_start session=%s story=%s repo=%s",
                body.session_id,
                body.story_id,
                inp.get("repo_url"),
            )
            code_scan_fields, scan_err = await call_code_scan(inp)
            if scan_err:
                logger.error(
                    "orchestrate_code_scan_failed session=%s story=%s err=%s",
                    body.session_id,
                    body.story_id,
                    scan_err,
                )
                raise HTTPException(
                    status_code=502,
                    detail={
                        "message": f"Code scan failed: {scan_err}",
                        "code": -32000,
                        "data": {"stage": "code_scan"},
                    },
                )
        inp.update(code_scan_fields)

    result, err = await call_superagent_agent_execute(inp, context=ctx)

    if err:
        code = err.get("code") if isinstance(err, dict) else None
        status = _rpc_error_http_status(int(code) if isinstance(code, int) else None)
        logger.error("superagent_rpc_error: %s", err)
        raise HTTPException(
            status_code=status,
            detail={
                "message": err.get("message", "Superagent error") if isinstance(err, dict) else str(err),
                "code": code,
                "data": err.get("data") if isinstance(err, dict) else {},
            },
        )

    assert result is not None

    top_error = result.get("error") if isinstance(result, dict) else None
    if isinstance(top_error, str) and top_error.strip():
        out = result.get("output")
        has_files = isinstance(out, dict) and isinstance(out.get("files"), list) and bool(out.get("files"))
        if not has_files:
            logger.error("superagent_orchestration_failed: %s", top_error)
            raise HTTPException(
                status_code=502,
                detail={
                    "message": top_error.strip(),
                    "code": -32000,
                    "data": {
                        "execution_id": (result.get("metadata") or {}).get("execution_id")
                        if isinstance(result.get("metadata"), dict)
                        else None,
                    },
                },
            )

    out = result.get("output")
    if isinstance(out, dict) and inp.get("qa_merge_saved_tests") and (body.issue_key or "").strip():
        summary = qa_reuse_summary_from_superagent_result(result)
        if isinstance(summary, dict):
            new_n = int(summary.get("new") or 0)
            reused_n = int(summary.get("reused") or 0)
            if new_n == 0 and reused_n > 0:
                ik = body.issue_key.strip()
                persisted: list[dict[str, Any]] = []
                from_jira_table = False
                try:
                    persisted = file_payloads_from_jira_feature_table(
                        session_id=body.session_id, story_id=body.story_id, jira_key=ik
                    )
                    from_jira_table = bool(persisted)
                except DBError as exc:
                    logger.warning(
                        "orchestrate_jira_feature_source_failed issue=%s err=%s",
                        ik,
                        exc,
                    )
                if not persisted:
                    rows = inp.get("db_test_case_rows")
                    if not isinstance(rows, list) or not rows:
                        try:
                            rows = get_test_cases_for_jira_key(ik)
                        except DBError as exc:
                            logger.warning(
                                "orchestrate_materialize_rows_failed issue=%s err=%s",
                                ik,
                                exc,
                            )
                            rows = []
                    built, _w = build_materialize_files(
                        session_id=body.session_id,
                        story_id=body.story_id,
                        issue_key=ik,
                        rows=list(rows) if isinstance(rows, list) else [],
                    )
                    persisted = [{"path": f["path"], "content": f["content"]} for f in built]
                if persisted:
                    out["files"] = persisted
                    manifest = out.get("manifest")
                    paths = [p["path"] for p in persisted]
                    if isinstance(manifest, dict):
                        out["manifest"] = {**manifest, "feature_files": paths}
                    else:
                        out["manifest"] = {"feature_files": paths}
                    logger.info(
                        "orchestrate_persisted_db_features issue=%s source=%s count=%s",
                        ik,
                        "jira_feature_source" if from_jira_table else "test_case_rows",
                        len(persisted),
                    )
    files = result.get("output", {}).get("files") if isinstance(result.get("output"), dict) else None
    if isinstance(files, list) and files and not staged_preview:
        try:
            persist_feature_files_from_output(
                session_id=body.session_id,
                story_id=body.story_id,
                files=files,
            )
        except ValueError as exc:
            logger.error("artifact_persist_failed: %s", exc)
            raise HTTPException(status_code=400, detail={"message": str(exc)}) from exc

    trimmed = trim_superagent_result(result)
    payload = trimmed.model_dump()
    out_pub = payload.get("output")
    if isinstance(out_pub, dict) and code_scan_fields:
        out_pub["code_scan_summary"] = build_code_scan_summary(code_scan_fields)
    if isinstance(out_pub, dict):
        if staged_preview:
            out_pub["qa_staged_merge_preview"] = True
            ip = out_pub.get("intent_plan")
            additional: list[dict[str, Any]] = []
            if isinstance(ip, list):
                additional = [x for x in ip if isinstance(x, dict) and x.get("origin") == "new"]
            out_pub["additional_intent_plan"] = additional
            out_pub["files"] = []
            if isinstance(out_pub.get("manifest"), dict):
                out_pub["manifest"] = {**out_pub["manifest"], "feature_files": []}

            fc_err: str | None = None
            if additional:
                add_files, fc_err = await call_feature_creation_for_intent_plan(
                    intent_plan=additional,
                    request_id=str(inp.get("request_id") or ""),
                    task_id=str(inp.get("task_id") or ""),
                    thread_id=str(inp.get("thread_id") or ""),
                    session_id=body.session_id,
                    story_id=body.story_id,
                    context=ctx,
                )
                out_pub["additional_files"] = add_files
                if fc_err:
                    out_pub["additional_files_error"] = fc_err
            else:
                out_pub["additional_files"] = []
            logger.info(
                "orchestrate_staged_preview_complete additional_intents=%s additional_files=%s fc_err=%s",
                len(additional),
                len(out_pub.get("additional_files") or []),
                fc_err,
            )

        qrs = out_pub.get("qa_reuse_summary")
        out_files = out_pub.get("files")
        add_files_for_count = (
            out_pub.get("additional_files") if staged_preview else None
        )
        count_files = (
            add_files_for_count
            if staged_preview and isinstance(add_files_for_count, list) and add_files_for_count
            else out_files
        )
        if isinstance(qrs, dict) and isinstance(count_files, list) and count_files:
            out_pub["qa_reuse_summary"] = enrich_qa_reuse_summary_with_scenario_counts(qrs, count_files)
    return payload


@router.post("/merge-staged-features")
async def merge_staged_features(body: MergeStagedFeaturesRequest) -> dict[str, Any]:
    """Append preview Gherkin scenarios into the story workspace (after user verification)."""
    session_id = (body.session_id or "").strip()
    story_id = (body.story_id or "").strip()
    if not session_id or not story_id:
        raise HTTPException(status_code=400, detail="session_id and story_id are required")
    files = body.files if isinstance(body.files, list) else []
    if not files:
        raise HTTPException(status_code=400, detail="files is required and must be non-empty")
    ensure_session(session_id)
    try:
        written, snapshots = append_preview_files_to_story_workspace(
            session_id=session_id,
            story_id=story_id,
            files=files,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail={"message": str(exc)}) from exc
    return {"written": written, "feature_snapshots": snapshots, "count": len(written)}

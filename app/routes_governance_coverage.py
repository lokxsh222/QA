"""Proxy QA coverage / governance analysis to QA-Agent-Governance JSON-RPC."""

from __future__ import annotations

import logging
import uuid
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.artifacts import persist_feature_files_from_output
from app.config import get_settings
from app.session_workspace import story_dir

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/qa", tags=["governance"])


class GovernanceFeatureFile(BaseModel):
    path: str = Field(..., min_length=1)
    content: str = Field(default="")


class GovernanceCoverageRequest(BaseModel):
    session_id: str = Field(..., min_length=1)
    story_id: str = Field(..., min_length=1)
    user_text: str = Field(default="", description="Story summary / spec excerpt for the LLM")
    intent_plan: list[Any] = Field(default_factory=list)
    openapi: dict[str, Any] = Field(default_factory=dict)
    files: list[GovernanceFeatureFile] = Field(
        default_factory=list,
        description="Optional in-memory feature files (e.g. Web App Playwright generation not yet on disk).",
    )
    governance_refinement_note: str | None = Field(
        default=None,
        description="Optional governance refinement text (scopes scoring to requested test types).",
    )
    governance_refinement_target_types: list[str] | None = Field(
        default=None,
        description="Test types to score: positive, negative, edge.",
    )


def _list_story_feature_files(session_id: str, story_id: str) -> list[dict[str, str]]:
    d = story_dir(session_id, story_id)
    if not d.is_dir():
        return []
    out: list[dict[str, str]] = []
    for p in sorted(d.rglob("*.feature")):
        try:
            out.append({"path": p.name, "content": p.read_text(encoding="utf-8")})
        except OSError as exc:
            logger.warning("governance_feature_read_failed path=%s err=%s", p, exc)
    return out


def _normalize_request_files(files: list[GovernanceFeatureFile]) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for entry in files:
        path = (entry.path or "").strip()
        if not path:
            continue
        name = path.replace("\\", "/").split("/")[-1] or "generated.feature"
        out.append({"path": name, "content": entry.content or ""})
    return out


def _collect_feature_files(
    session_id: str,
    story_id: str,
    request_files: list[GovernanceFeatureFile],
) -> list[dict[str, str]]:
    body_files = _normalize_request_files(request_files)
    if body_files:
        try:
            persist_feature_files_from_output(
                session_id=session_id,
                story_id=story_id,
                files=[{"path": f["path"], "content": f["content"]} for f in body_files],
            )
        except ValueError as exc:
            logger.warning(
                "governance_feature_persist_skipped session=%s story=%s err=%s",
                session_id,
                story_id,
                exc,
            )
        return body_files
    return _list_story_feature_files(session_id, story_id)


async def _call_governance_agent(
    *,
    base: str,
    rpc_body: dict[str, Any],
    timeout_seconds: float,
    verify_certs: bool,
) -> dict[str, Any]:
    url = f"{base.rstrip('/')}/rpc"
    timeout = httpx.Timeout(timeout_seconds, connect=30.0)
    async with httpx.AsyncClient(timeout=timeout, verify=verify_certs) as client:
        resp = await client.post(url, json=rpc_body)
        resp.raise_for_status()
        payload = resp.json()

    if not isinstance(payload, dict):
        raise HTTPException(status_code=502, detail="Invalid JSON-RPC response from governance agent")

    if payload.get("error"):
        err = payload["error"]
        if isinstance(err, dict):
            msg = str(err.get("message", err))
            code = err.get("code")
            raise HTTPException(status_code=502, detail=f"Governance agent error ({code}): {msg}")
        raise HTTPException(status_code=502, detail=str(err))

    result = payload.get("result")
    if not isinstance(result, dict):
        raise HTTPException(status_code=502, detail="Governance agent returned no result object")

    output = result.get("output")
    if not isinstance(output, dict):
        raise HTTPException(status_code=502, detail="Governance agent result missing output")

    cov = output.get("coverage_analysis")
    if not isinstance(cov, dict):
        raise HTTPException(
            status_code=502,
            detail="Governance agent returned no coverage_analysis (check LLM keys / agent logs).",
        )
    return cov


@router.post("/governance/coverage")
async def governance_coverage(body: GovernanceCoverageRequest) -> dict[str, Any]:
    """
    Run QA-Agent-Governance coverage analysis (LLM scores) for one story's workspace features.
    Requires the governance subagent to be running with valid LLM credentials.
    """
    settings = get_settings()
    base = settings.GOVERNANCE_AGENT_URL.rstrip("/")
    session_id = body.session_id.strip()
    story_id = body.story_id.strip()
    user_text = (body.user_text or "").strip()
    intent_plan = body.intent_plan if isinstance(body.intent_plan, list) else []

    files = _collect_feature_files(session_id, story_id, body.files)
    if not files and not intent_plan and not user_text:
        raise HTTPException(
            status_code=400,
            detail="No feature files on disk and no intent_plan / user_text. Generate tests first or pass context.",
        )

    request_id = str(uuid.uuid4())
    refinement_note = (body.governance_refinement_note or "").strip() or None
    target_types = body.governance_refinement_target_types
    if isinstance(target_types, list):
        target_types = [str(x).strip() for x in target_types if str(x).strip()]
    else:
        target_types = None

    rpc_body: dict[str, Any] = {
        "jsonrpc": "2.0",
        "id": request_id,
        "method": "agent.execute",
        "params": {
            "input": {
                "request_id": request_id,
                "session_id": session_id,
                "story_id": story_id,
                "user_text": user_text,
                "intent_plan": intent_plan,
                "files": files,
                "openapi": body.openapi if isinstance(body.openapi, dict) else {},
                "governance_refinement_note": refinement_note,
                "governance_refinement_target_types": target_types,
            },
            "context": {},
        },
    }

    try:
        cov = await _call_governance_agent(
            base=base,
            rpc_body=rpc_body,
            timeout_seconds=settings.GOVERNANCE_AGENT_RPC_TIMEOUT_SECONDS,
            verify_certs=settings.GOVERNANCE_AGENT_HTTPS_VERIFY_CERTS,
        )
    except HTTPException:
        raise
    except httpx.HTTPStatusError as exc:
        logger.error("governance_agent_http_error status=%s body=%s", exc.response.status_code, exc.response.text[:500])
        raise HTTPException(
            status_code=502,
            detail=f"Governance agent HTTP {exc.response.status_code}. Is QA-Agent-Governance running at {base}?",
        ) from exc
    except httpx.RequestError as exc:
        logger.error("governance_agent_request_error err=%s", exc)
        raise HTTPException(
            status_code=502,
            detail=f"Could not reach governance agent at {base}. Start QA-Agent-Governance (e.g. port 8004).",
        ) from exc

    return {"coverage_analysis": cov, "story_id": story_id}

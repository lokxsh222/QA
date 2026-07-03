"""Code Reader proxy endpoints for QA code-aware testing."""

from __future__ import annotations

import logging

from fastapi import APIRouter, HTTPException

from app.code_reader_client import build_code_scan_summary, call_code_reader_branches, call_code_scan
from app.schemas import (
    CodeScanBranchesRequest,
    CodeScanBranchesResponse,
    CodeScanRequest,
    CodeScanResponse,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/qa", tags=["code-scan"])


@router.post("/code-scan/branches", response_model=CodeScanBranchesResponse)
async def list_code_scan_branches(body: CodeScanBranchesRequest) -> CodeScanBranchesResponse:
    """List branches for a GitHub/Bitbucket repo via deployed Code Reader."""
    branches, default_branch, err = await call_code_reader_branches(
        body.repo_url,
        github_token=body.github_token,
        bitbucket_username=body.bitbucket_username,
        bitbucket_app_password=body.bitbucket_app_password,
    )
    if err:
        logger.warning("code_scan_branches_failed repo=%s err=%s", body.repo_url, err)
        raise HTTPException(
            status_code=502,
            detail={"message": err, "code": -32000},
        )
    return CodeScanBranchesResponse(branches=branches, default_branch=default_branch)


@router.post("/code-scan", response_model=CodeScanResponse)
async def run_code_scan(body: CodeScanRequest) -> CodeScanResponse:
    """Scan a repository via Code Reader (standalone, before orchestration)."""
    from typing import Any

    inp: dict[str, Any] = {
        "code_aware_enabled": True,
        "repo_url": body.repo_url.strip(),
        "branch": (body.branch or "main").strip() or "main",
        "scan_mode": (body.scan_mode or "codebase").strip() or "codebase",
        "user_text": "",
        "story_id": "setup-scan",
    }
    if body.target_layer:
        inp["target_layer"] = body.target_layer.strip()
    if body.github_token:
        inp["github_token"] = body.github_token
    if body.bitbucket_username:
        inp["bitbucket_username"] = body.bitbucket_username
    if body.bitbucket_app_password:
        inp["bitbucket_app_password"] = body.bitbucket_app_password

    scan_fields, err = await call_code_scan(inp)
    if err:
        logger.warning("code_scan_failed repo=%s err=%s", body.repo_url, err)
        raise HTTPException(
            status_code=502,
            detail={"message": err, "code": -32000},
        )
    return CodeScanResponse(
        summary=build_code_scan_summary(scan_fields),
        scan_fields=scan_fields,
    )

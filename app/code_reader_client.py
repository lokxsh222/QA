"""Call deployed Code Reader (code_scanner_agent) via JSON-RPC invoke before superagent."""

from __future__ import annotations

import logging
import re
import uuid
from typing import Any

import httpx

from app.config import get_settings

logger = logging.getLogger(__name__)

# Keys merged into orchestration input for downstream QA subagents.
_CODE_SCAN_MERGE_KEYS = (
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
)

# RPC metadata — not passed to superagent pipeline.
_STRIP_FROM_MERGE = frozenset({"latency_ms", "agent_id", "usage", "model", "filename", "stage", "feature_name", "ok"})


def _repo_auth_fields(inp: dict[str, Any]) -> dict[str, str]:
    """Optional GitHub/Bitbucket credentials for private repo access."""
    out: dict[str, str] = {}
    tok = str(inp.get("github_token") or "").strip()
    if tok:
        out["github_token"] = tok
    bb_user = str(inp.get("bitbucket_username") or "").strip()
    bb_pass = str(inp.get("bitbucket_app_password") or inp.get("bitbucket_token") or "").strip()
    if bb_user:
        out["bitbucket_username"] = bb_user
    if bb_pass:
        out["bitbucket_app_password"] = bb_pass
    return out


def _build_code_reader_input(inp: dict[str, Any]) -> dict[str, Any]:
    """Map QA orchestrate fields → Code Reader invoke input."""
    payload: dict[str, Any] = {
        "mode": (inp.get("scan_mode") or "codebase").strip() or "codebase",
        "repo_url": str(inp.get("repo_url") or "").strip(),
        "feature_brief": str(inp.get("user_text") or "").strip(),
        "feature_name": str(inp.get("story_id") or inp.get("issue_key") or "qa-story").strip(),
    }
    branch = str(inp.get("branch") or "").strip()
    if branch:
        payload["branch"] = branch
    target_layer = str(inp.get("target_layer") or "").strip().lower()
    if target_layer in ("frontend", "backend"):
        payload["target_layer"] = target_layer
    selected = inp.get("selected_files")
    if isinstance(selected, list) and selected:
        payload["selected_files"] = [str(x).strip() for x in selected if str(x).strip()]
    payload.update(_repo_auth_fields(inp))
    return payload


def _extract_scan_fields(result: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key in _CODE_SCAN_MERGE_KEYS:
        if key in result and result[key] is not None:
            out[key] = result[key]
    return out


async def _invoke_code_reader(reader_input: dict[str, Any]) -> tuple[dict[str, Any] | None, str | None]:
    """POST Code Reader /rpc invoke; returns (result dict, error_message)."""
    settings = get_settings()
    base = settings.CODE_READER_URL.rstrip("/")
    url = f"{base}/rpc"
    body = {
        "jsonrpc": "2.0",
        "id": str(uuid.uuid4()),
        "method": "invoke",
        "params": {"input": reader_input},
    }
    timeout = httpx.Timeout(settings.CODE_READER_RPC_TIMEOUT_SECONDS, connect=30.0)
    try:
        async with httpx.AsyncClient(
            timeout=timeout,
            verify=settings.CODE_READER_HTTPS_VERIFY_CERTS,
        ) as client:
            resp = await client.post(url, json=body)
            resp.raise_for_status()
            data = resp.json()
    except Exception as exc:
        logger.warning("code_reader_rpc_http_failed url=%s err=%s", url, exc)
        return None, f"code_reader_unreachable:{exc}"

    if not isinstance(data, dict):
        return None, "code_reader_invalid_json"

    if data.get("error"):
        err = data["error"]
        msg = err.get("message", str(err)) if isinstance(err, dict) else str(err)
        logger.warning("code_reader_rpc_error %s", msg)
        return None, msg

    result = data.get("result")
    if not isinstance(result, dict):
        return None, "code_reader_missing_result"

    if result.get("ok") is False:
        return None, str(result.get("error") or "code_reader_invoke_failed")

    return result, None


_GITHUB_REPO_RE = re.compile(
    r"^https?://(?:www\.)?github\.com/([^/]+)/([^/?#]+)",
    re.IGNORECASE,
)


async def _validate_github_repo_access(
    repo_url: str,
    *,
    github_token: str | None = None,
) -> str | None:
    """Return an error message when the GitHub repo is missing or inaccessible."""
    m = _GITHUB_REPO_RE.match((repo_url or "").strip())
    if not m:
        return None
    owner, repo = m.group(1), m.group(2).removesuffix(".git")
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    tok = (github_token or "").strip()
    if tok:
        headers["Authorization"] = f"Bearer {tok}"
    settings = get_settings()
    try:
        async with httpx.AsyncClient(
            timeout=15.0,
            follow_redirects=True,
            verify=settings.GITHUB_API_HTTPS_VERIFY_CERTS,
        ) as client:
            resp = await client.get(f"https://api.github.com/repos/{owner}/{repo}", headers=headers)
    except Exception as exc:
        return f"github_unreachable:{exc}"

    if resp.status_code == 404:
        return f"repository not found: {owner}/{repo}"
    if resp.status_code in (401, 403):
        return f"github access denied (HTTP {resp.status_code})"
    if resp.status_code != 200:
        return f"github API error (HTTP {resp.status_code})"
    return None


async def call_code_reader_branches(
    repo_url: str,
    *,
    github_token: str | None = None,
    bitbucket_username: str | None = None,
    bitbucket_app_password: str | None = None,
) -> tuple[list[str], str, str | None]:
    """List repository branches via Code Reader (mode=branches)."""
    url = (repo_url or "").strip()
    if not url:
        return [], "", "repo_url is required"

    gh_err = await _validate_github_repo_access(url, github_token=github_token)
    if gh_err:
        return [], "", gh_err

    reader_input: dict[str, Any] = {"mode": "branches", "repo_url": url}
    auth_inp: dict[str, Any] = {}
    tok = (github_token or "").strip()
    if tok:
        auth_inp["github_token"] = tok
    bb_user = (bitbucket_username or "").strip()
    bb_pass = (bitbucket_app_password or "").strip()
    if bb_user:
        auth_inp["bitbucket_username"] = bb_user
    if bb_pass:
        auth_inp["bitbucket_app_password"] = bb_pass
    reader_input.update(_repo_auth_fields(auth_inp))

    result, err = await _invoke_code_reader(reader_input)
    if err or not result:
        return [], "", err or "code_reader_branches_failed"

    raw = result.get("branches")
    branches: list[str] = []
    if isinstance(raw, list):
        seen: set[str] = set()
        for item in raw:
            name = str(item).strip()
            if name and name not in seen:
                seen.add(name)
                branches.append(name)

    default_branch = str(result.get("default_branch") or "").strip()
    if default_branch and default_branch not in branches:
        branches.insert(0, default_branch)
    elif default_branch:
        branches = [default_branch] + [b for b in branches if b != default_branch]

    if not branches:
        return [], "", "repository not found or no branches returned"

    return branches, default_branch, None


def build_code_scan_summary(scan_fields: dict[str, Any]) -> dict[str, Any]:
    """Lightweight summary for orchestrate response (UI preview)."""
    md = str(scan_fields.get("code_scan_md") or "")
    preview = md[:4000] + ("…" if len(md) > 4000 else "")
    repo = scan_fields.get("code_scan_repo")
    return {
        "code_scan_md_preview": preview,
        "code_scan_md_chars": len(md),
        "code_scan_repo": repo if isinstance(repo, dict) else None,
        "scanned_file_count": scan_fields.get("scanned_file_count"),
        "prior_art_found": scan_fields.get("prior_art_found"),
    }


async def call_code_scan(inp: dict[str, Any]) -> tuple[dict[str, Any], str | None]:
    """
    Invoke Code Reader when code_aware_enabled and repo_url are set.

    Returns (fields_to_merge_into_inp, error_message_or_None).
    """
    reader_input = _build_code_reader_input(inp)
    result, err = await _invoke_code_reader(reader_input)
    if err or not result:
        return {}, err or "code_scan failed"

    scan_fields = _extract_scan_fields(result)
    if not scan_fields.get("code_scan_md"):
        return {}, "code_reader_empty_scan"

    logger.info(
        "code_reader_scan_ok repo=%s scanned_files=%s md_chars=%s",
        (scan_fields.get("code_scan_repo") or {}).get("repo") if isinstance(scan_fields.get("code_scan_repo"), dict) else "?",
        scan_fields.get("scanned_file_count"),
        len(str(scan_fields.get("code_scan_md") or "")),
    )
    return scan_fields, None

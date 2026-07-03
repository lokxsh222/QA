"""Call QA-Agent-FeatureCreation JSON-RPC for intent_plan → Behave file payloads (no disk writes on worker)."""

from __future__ import annotations

import logging
import uuid
from typing import Any

import httpx

from app.config import get_settings

logger = logging.getLogger(__name__)


def _strip_origin_keys(intents: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for item in intents:
        if not isinstance(item, dict):
            continue
        out.append({k: v for k, v in item.items() if k != "origin"})
    return out


def _normalize_preview_paths(files: list[dict[str, Any]], basename: str) -> list[dict[str, Any]]:
    """Use a stable preview basename so paths do not depend on LLM slugs."""
    if not files:
        return []
    if not basename.lower().endswith(".feature"):
        basename = f"{basename}.feature"
    adjusted: list[dict[str, Any]] = []
    for i, entry in enumerate(files):
        content = entry.get("content")
        if not isinstance(content, str):
            content = str(content or "")
        name = basename if i == 0 else f"{basename[:-8]}_{i + 1}.feature"
        adjusted.append({"path": f"behave/features/preview/{name}", "content": content})
    return adjusted


async def call_feature_creation_for_intent_plan(
    *,
    intent_plan: list[dict[str, Any]],
    request_id: str,
    task_id: str,
    thread_id: str,
    session_id: str,
    story_id: str,
    context: dict[str, Any] | None = None,
    path_basename: str = "qa_staged_preview_additions.feature",
) -> tuple[list[dict[str, Any]], str | None]:
    """
    Returns (files list for BFF preview, error_message or None).
    On RPC/HTTP failure returns ([], error message).
    """
    settings = get_settings()
    base = settings.QA_FEATURE_CREATION_URL.rstrip("/")
    url = f"{base}/rpc"
    payload_intents = _strip_origin_keys(intent_plan)
    if not payload_intents:
        return [], None

    body = {
        "jsonrpc": "2.0",
        "id": str(uuid.uuid4()),
        "method": "agent.execute",
        "params": {
            "input": {
                "request_id": request_id,
                "task_id": task_id,
                "thread_id": thread_id,
                "session_id": session_id,
                "story_id": story_id,
                "intent_plan": payload_intents,
            },
            "context": context or {},
        },
    }

    timeout = httpx.Timeout(settings.QA_FEATURE_CREATION_RPC_TIMEOUT_SECONDS, connect=30.0)
    try:
        async with httpx.AsyncClient(
            timeout=timeout,
            verify=settings.QA_FEATURE_CREATION_HTTPS_VERIFY_CERTS,
        ) as client:
            resp = await client.post(url, json=body)
            resp.raise_for_status()
            data = resp.json()
    except Exception as exc:
        logger.warning("feature_creation_rpc_http_failed url=%s err=%s", url, exc)
        return [], f"feature_creation_unreachable:{exc}"

    if not isinstance(data, dict):
        return [], "feature_creation_invalid_json"

    if data.get("error"):
        err = data["error"]
        msg = err.get("message", str(err)) if isinstance(err, dict) else str(err)
        logger.warning("feature_creation_rpc_error %s", msg)
        return [], msg

    result = data.get("result")
    if not isinstance(result, dict):
        return [], "feature_creation_missing_result"

    out = result.get("output")
    if not isinstance(out, dict):
        return [], "feature_creation_missing_output"

    files = out.get("files")
    if not isinstance(files, list):
        return [], "feature_creation_missing_files"

    normalized = _normalize_preview_paths(
        [x for x in files if isinstance(x, dict)],
        path_basename,
    )
    return normalized, None

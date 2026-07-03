from __future__ import annotations

import logging
import uuid
from typing import Any

import httpx

from app.config import get_settings, resolved_superagent_base
from app.schemas import OrchestrationMetadataPublic, OrchestrateResponse

logger = logging.getLogger(__name__)


def build_rpc_body(
    orchestration_input: dict[str, Any],
    context: dict[str, Any] | None = None,
    rpc_id: str | int | None = None,
) -> dict[str, Any]:
    return {
        "jsonrpc": "2.0",
        "id": rpc_id if rpc_id is not None else str(uuid.uuid4()),
        "method": "agent.execute",
        "params": {
            "input": orchestration_input,
            "context": context or {},
        },
    }


def trim_superagent_result(result: dict[str, Any]) -> OrchestrateResponse:
    """Public shape for React: merged output + slim metadata; no agent_outputs/shared_state."""
    meta_raw = result.get("metadata") or {}
    metadata = None
    if isinstance(meta_raw, dict):
        _eid = meta_raw.get("execution_id") or meta_raw.get("execution_uid")
        metadata = OrchestrationMetadataPublic(
            execution_id=str(_eid) if _eid else None,
            workflow_id=meta_raw.get("workflow_id"),
            lifecycle_state=meta_raw.get("lifecycle_state"),
            visited_nodes=list(meta_raw.get("visited_nodes") or []),
            total_duration=meta_raw.get("total_duration"),
            node_durations=dict(meta_raw.get("node_durations") or {}),
        )

    out = result.get("output")
    if not isinstance(out, dict):
        out = {}

    ctx = result.get("context")
    if not isinstance(ctx, dict):
        ctx = {}

    qrs = ctx.get("qa_reuse_summary") if isinstance(ctx, dict) else None
    if isinstance(qrs, dict) and "qa_reuse_summary" not in out:
        out = {**out, "qa_reuse_summary": qrs}

    errors = result.get("errors")
    if not isinstance(errors, list):
        errors = []

    warnings = result.get("warnings")
    if not isinstance(warnings, list):
        warnings = []

    return OrchestrateResponse(
        output=out,
        metadata=metadata,
        context=ctx,
        errors=errors,
        warnings=warnings,
    )


async def call_superagent_agent_execute(
    orchestration_input: dict[str, Any],
    context: dict[str, Any] | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """
    POST JSON-RPC to superagent /rpc.
    Returns (result_dict, error_dict). Exactly one is non-None on completion.
    """
    settings = get_settings()
    base = resolved_superagent_base()
    url = f"{base}/rpc"
    body = build_rpc_body(orchestration_input, context=context)

    timeout = httpx.Timeout(settings.SUPERAGENT_RPC_TIMEOUT_SECONDS, connect=30.0)
    try:
        async with httpx.AsyncClient(
            timeout=timeout,
            verify=settings.SUPERAGENT_HTTPS_VERIFY_CERTS,
        ) as client:
            resp = await client.post(url, json=body)
            resp.raise_for_status()
            payload = resp.json()
    except httpx.HTTPStatusError as exc:
        logger.warning("superagent_http_error url=%s status=%s err=%s", url, exc.response.status_code, exc)
        return None, {
            "code": -32000,
            "message": f"Superagent returned HTTP {exc.response.status_code}",
            "data": {"url": url},
        }
    except httpx.RequestError as exc:
        logger.warning("superagent_unreachable url=%s err=%s", url, exc)
        return None, {
            "code": -32000,
            "message": (
                f"Cannot reach superagent at {base} ({type(exc).__name__}: {exc}). "
                "Ensure QA-Agent-Superagent is running and set SUPERAGENT_URL to its base URL "
                "(inside Docker or Azure Container Apps, 127.0.0.1 is only the BFF container itself)."
            ),
            "data": {"url": url, "superagent_url": base},
        }

    if not isinstance(payload, dict):
        return None, {"code": -32603, "message": "Invalid JSON-RPC response", "data": {}}

    if "error" in payload and payload["error"]:
        err = payload["error"]
        if isinstance(err, dict):
            return None, err
        return None, {"code": -32603, "message": str(err), "data": {}}

    result = payload.get("result")
    if not isinstance(result, dict):
        return None, {"code": -32603, "message": "Missing result object", "data": {}}

    return result, None

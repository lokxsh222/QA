from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from app.config import get_settings, resolved_frontend_poc_base

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/qa/frontend-poc", tags=["frontend-poc"])


class FrontendPocGenerateRequest(BaseModel):
    jira_markdown: str = Field(..., min_length=1)
    frontend_base_url: str = Field(..., min_length=1)
    run_snapshot: bool = True


class FrontendPocRunRequest(BaseModel):
    frontend_base_url: str = Field(..., min_length=1)
    scenario_names: list[str] | None = Field(
        default=None,
        description="Optional Behave -n filters (scenario name substrings) for scoped retest runs.",
    )
    generated_feature: str | None = Field(
        default=None,
        description="Gherkin from POST /generate (required on AKS when generate/run hit different pods).",
    )


def _stream_pad_line(payload: dict[str, Any]) -> bytes:
    line = json.dumps(payload, ensure_ascii=False)
    if len(line) + 1 < 4096:
        pad = 4096 - len(line) - 18
        if pad > 0:
            payload = {**payload, "_pad": " " * pad}
            line = json.dumps(payload, ensure_ascii=False)
    return (line + "\n").encode("utf-8")


async def _post_frontend_poc(
    path: str,
    payload: dict[str, Any],
    *,
    timeout_seconds: float,
    query: dict[str, str] | None = None,
) -> dict[str, Any]:
    base = resolved_frontend_poc_base()
    if not base:
        raise HTTPException(
            status_code=503,
            detail={
                "message": "FRONTEND_POC_URL is not configured on the BFF.",
            },
        )
    url = f"{base}{path}"
    timeout = httpx.Timeout(timeout_seconds, connect=30.0)
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, json=payload, params=query or {})
    except httpx.RequestError as exc:
        logger.warning("frontend_poc_unreachable url=%s err=%s", url, exc)
        raise HTTPException(
            status_code=502,
            detail={
                "message": (
                    f"Cannot reach frontend POC server at {base} ({type(exc).__name__}: {exc}). "
                    "In AKS, confirm qa-agent-frontend-testing Service port (FRONTEND_POC_K8S_PORT, default 80)."
                ),
            },
        ) from exc

    try:
        data = resp.json()
    except ValueError:
        data = {"message": resp.text[:500]}

    if resp.status_code >= 400:
        detail: Any = data
        if isinstance(data, dict) and "detail" in data:
            detail = data["detail"]
        raise HTTPException(status_code=resp.status_code, detail=detail)

    if not isinstance(data, dict):
        raise HTTPException(status_code=502, detail={"message": "Invalid JSON from frontend POC server"})
    return data


@router.post("/generate")
async def frontend_poc_generate(body: FrontendPocGenerateRequest) -> dict[str, Any]:
    """Proxy to QA-Agent-Frontend-Testing POST /generate (Playwright UI Gherkin)."""
    settings = get_settings()
    return await _post_frontend_poc(
        "/generate",
        body.model_dump(),
        timeout_seconds=settings.FRONTEND_POC_TIMEOUT_SECONDS,
    )


@router.post("/run")
async def frontend_poc_run(
    body: FrontendPocRunRequest,
    headless: bool | None = Query(default=None),
) -> dict[str, Any]:
    """Proxy to QA-Agent-Frontend-Testing POST /run (Behave + Playwright)."""
    settings = get_settings()
    query: dict[str, str] = {}
    if headless is not None:
        query["headless"] = "true" if headless else "false"
    return await _post_frontend_poc(
        "/run",
        body.model_dump(),
        timeout_seconds=settings.FRONTEND_POC_TIMEOUT_SECONDS,
        query=query or None,
    )


@router.post("/run/stream")
async def frontend_poc_run_stream(
    body: FrontendPocRunRequest,
    headless: bool | None = Query(default=None),
) -> StreamingResponse:
    """Stream Behave stdout/stderr NDJSON from QA-Agent-Frontend-Testing POST /run/stream."""
    settings = get_settings()
    base = resolved_frontend_poc_base()
    if not base:
        raise HTTPException(
            status_code=503,
            detail={"message": "FRONTEND_POC_URL is not configured on the BFF."},
        )

    query: dict[str, str] = {}
    if headless is not None:
        query["headless"] = "true" if headless else "false"
    url = f"{base}/run/stream"
    timeout = httpx.Timeout(settings.FRONTEND_POC_TIMEOUT_SECONDS, connect=30.0)

    async def proxy_stream() -> AsyncIterator[bytes]:
        yield _stream_pad_line({"type": "heartbeat", "stage": "proxy"})
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                async with client.stream(
                    "POST",
                    url,
                    json=body.model_dump(),
                    params=query or None,
                ) as resp:
                    if resp.status_code >= 400:
                        raw = await resp.aread()
                        try:
                            err_body = json.loads(raw) if raw else {}
                        except ValueError:
                            err_body = {"message": raw.decode("utf-8", errors="replace")[:500]}
                        detail = err_body.get("detail", err_body) if isinstance(err_body, dict) else err_body
                        msg = detail if isinstance(detail, str) else json.dumps(detail)
                        yield (json.dumps({"type": "error", "message": msg}) + "\n").encode("utf-8")
                        return
                    async for line in resp.aiter_lines():
                        if line:
                            yield (line + "\n").encode("utf-8")
        except httpx.RequestError as exc:
            logger.warning("frontend_poc_stream_unreachable url=%s err=%s", url, exc)
            msg = (
                f"Cannot reach frontend POC server at {base} ({type(exc).__name__}: {exc}). "
                "In AKS, confirm qa-agent-frontend-testing Service port (FRONTEND_POC_K8S_PORT, default 80)."
            )
            yield (json.dumps({"type": "error", "message": msg}) + "\n").encode("utf-8")

    return StreamingResponse(
        proxy_stream(),
        media_type="application/x-ndjson; charset=utf-8",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


def _safe_behave_video_name(name: str) -> bool:
    if not name.endswith(".webm") or len(name) > 240:
        return False
    if "/" in name or "\\" in name or ".." in name:
        return False
    stem = name[:-5]
    return all(c.isalnum() or c in "._@-" for c in stem)


@router.get("/behave-videos/{filename}")
async def frontend_poc_behave_video(filename: str, request: Request) -> Response:
    """Proxy Playwright `.webm` recordings from QA-Agent-Frontend-Testing."""
    if not _safe_behave_video_name(filename):
        raise HTTPException(status_code=400, detail="Invalid video filename")
    base = resolved_frontend_poc_base()
    if not base:
        raise HTTPException(status_code=503, detail={"message": "FRONTEND_POC_URL is not configured on the BFF."})
    url = f"{base}/behave-videos/{filename}"
    timeout = httpx.Timeout(120.0, connect=30.0)
    forward_headers: dict[str, str] = {}
    range_hdr = request.headers.get("range")
    if range_hdr:
        forward_headers["Range"] = range_hdr
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            async with client.stream("GET", url, headers=forward_headers or None) as resp:
                if resp.status_code >= 400:
                    raw = await resp.aread()
                    raise HTTPException(
                        status_code=resp.status_code,
                        detail={"message": raw.decode("utf-8", errors="replace")[:500]},
                    )
                passthrough = ("content-range", "accept-ranges", "content-length", "content-type", "cache-control")
                out_headers = {
                    k: v
                    for k, v in resp.headers.items()
                    if k.lower() in passthrough
                }
                if "content-type" not in {k.lower() for k in out_headers}:
                    out_headers["Content-Type"] = "video/webm"
                return StreamingResponse(
                    resp.aiter_bytes(),
                    status_code=resp.status_code,
                    headers=out_headers,
                )
    except HTTPException:
        raise
    except httpx.RequestError as exc:
        raise HTTPException(status_code=502, detail={"message": f"Cannot reach frontend POC server: {exc}"}) from exc

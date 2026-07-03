from __future__ import annotations

import logging
from collections.abc import AsyncIterator

import httpx
from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.config import get_settings, resolved_superagent_base

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/qa", tags=["orchestration"])


@router.get("/orchestration-status/stream")
async def orchestration_status_stream_proxy() -> StreamingResponse:
    """
    Proxy superagent SSE (global orchestration tracker) for browser EventSource.
    Same-origin with the BFF; avoids CORS to the superagent port.
    """

    settings = get_settings()
    url = f"{resolved_superagent_base()}/api/orchestration-status/stream"

    async def passthrough() -> AsyncIterator[bytes]:
        timeout = httpx.Timeout(None, connect=30.0)
        try:
            async with httpx.AsyncClient(
                timeout=timeout,
                verify=settings.SUPERAGENT_HTTPS_VERIFY_CERTS,
            ) as client:
                async with client.stream("GET", url) as resp:
                    resp.raise_for_status()
                    async for chunk in resp.aiter_bytes():
                        yield chunk
        except httpx.HTTPError as exc:
            logger.warning("orchestration_sse_proxy_upstream_error: %s", exc)
            yield b"event: error\ndata: {\"message\":\"upstream_unavailable\"}\n\n"

    return StreamingResponse(
        passthrough(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )

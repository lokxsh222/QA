from __future__ import annotations

import logging
import os

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)

logger = logging.getLogger(__name__)


def _drop_invalid_ssl_bundle_env() -> None:
    """Unset SSL bundle env vars that point at missing files.

    httpx uses ``SSL_CERT_FILE`` / ``REQUESTS_CA_BUNDLE`` when ``trust_env`` is true
    (default). A stale path breaks ``ssl.create_default_context`` with FileNotFoundError.
    """
    for key in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE"):
        raw = os.environ.get(key)
        if not raw:
            continue
        path = str(raw).strip().strip('"')
        if path and not os.path.isfile(path):
            del os.environ[key]
            logger.warning("Ignoring %s: not a file (%s); using default trust store", key, path)


_drop_invalid_ssl_bundle_env()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.asgi_mount import mount_with_base_path
from app.config import get_settings, resolved_frontend_poc_base
from app.routes_frontend_poc import router as frontend_poc_router
from app.routes_features import router as features_router
from app.routes_jira_browse import router as jira_browse_router
from app.routes_jira_xray import router as jira_xray_router
from app.routes_code_scan import router as code_scan_router
from app.routes_orchestrate import router as orchestrate_router
from app.routes_governance_coverage import router as governance_coverage_router
from app.routes_qa import (
    get_dashboard_metrics_route,
    jira_oauth_callback,
    jira_oauth_login,
    jira_oauth_test_me,
    router as qa_router,
)
from app.routes_superagent_stream import router as superagent_stream_router


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="QA Agent Backend", version="0.1.0")

    @app.on_event("startup")
    def _bootstrap_dashboard_db() -> None:
        logger.info("Frontend POC proxy target: %s", resolved_frontend_poc_base())
        try:
            from app.db_schema import ensure_dashboard_schema

            active = ensure_dashboard_schema()
            logger.info(
                "Dashboard DB ready (schema=%s); execute-step persistence enabled",
                active,
            )
        except Exception:
            logger.exception(
                "Dashboard DB bootstrap failed on startup — "
                "dashboard APIs will retry bootstrap per request"
            )

    origins_raw = (settings.CORS_ORIGINS or "*").strip()
    if origins_raw == "*":
        allow_origins = ["*"]
    else:
        allow_origins = [o.strip() for o in origins_raw.split(",") if o.strip()]

    app.add_middleware(
        CORSMiddleware,
        allow_origins=allow_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(qa_router)
    app.include_router(orchestrate_router)
    app.include_router(code_scan_router)
    app.include_router(frontend_poc_router)
    app.include_router(governance_coverage_router)
    app.include_router(superagent_stream_router)
    app.include_router(jira_browse_router)
    app.include_router(jira_xray_router)
    app.include_router(features_router)

    # Jira OAuth 3LO (handlers in app.routes_qa)
    app.add_api_route(
        "/api/qa/jira/login",
        jira_oauth_login,
        methods=["GET"],
        name="jira_oauth_login",
        tags=["jira-oauth"],
    )
    app.add_api_route(
        "/api/qa/jira/callback",
        jira_oauth_callback,
        methods=["GET"],
        name="jira_oauth_callback",
        tags=["jira-oauth"],
    )
    app.add_api_route(
        "/api/qa/jira/test/me",
        jira_oauth_test_me,
        methods=["GET"],
        name="jira_oauth_test_me",
        tags=["jira-oauth"],
    )

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {
            "status": "ok",
            "service": "qa-agent-backend",
        }

    app.add_api_route(
        "/api/dashboard/metrics",
        get_dashboard_metrics_route,
        methods=["GET"],
        name="dashboard_metrics_alias",
        tags=["qa-ingest"],
    )

    return app


def create_asgi_app() -> FastAPI:
    """Uvicorn factory for Docker/AKS when APP_BASE_PATH is set."""
    return mount_with_base_path(create_app(), title="qa-agent-backend-gateway", version="0.1.0")


# Uvicorn: `uvicorn app.main:create_app --factory` (local) or `create_asgi_app` (Docker/AKS).

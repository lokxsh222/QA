from __future__ import annotations

import os
from functools import lru_cache

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Azure ACA QA default host for agent service URLs when env vars are unset; override in .env for local dev.
_ACA_QA_HOST = "wonderfulmeadow-636ac82e.centralus.azurecontainerapps.io"
_ACA_DEFAULT_SUPERAGENT = f"https://qa-agent-superagent.{_ACA_QA_HOST}"


class Settings(BaseSettings):
    """BFF configuration; mirrors legacy env names where applicable."""

    PG_HOST: str | None = None
    PG_PORT: int | None = None
    PG_DB: str | None = None
    PG_USER: str | None = None
    PG_PASSWORD: str | None = None
    PG_SSLMODE: str | None = None
    PG_CONN_TIMEOUT: int = 10
    # Postgres schema for QA tables (CreateDB.sql creates objects here). Unqualified SQL uses this via SET search_path.
    PG_SCHEMA: str = "qa_agent"

    JIRA_BASE_URL: str | None = None
    JIRA_EMAIL: str | None = None
    JIRA_API_TOKEN: str | None = None

    # Atlassian OAuth 2.0 (3LO). TEMP defaults — env / .env overrides once DevOps configures them.
    JIRA_CLIENT_ID: str | None = _TEMP_JIRA_CLIENT_ID
    JIRA_CLIENT_SECRET: str | None = _TEMP_JIRA_CLIENT_SECRET
    JIRA_REDIRECT_URI: str | None = _TEMP_JIRA_REDIRECT_URI
    JIRA_OAUTH_FRONTEND_URL: str | None = _TEMP_JIRA_OAUTH_FRONTEND_URL

    WORKSPACE_ROOT: str = "workspace"
    LOG_DIR: str = ""  # default: {WORKSPACE_ROOT}/logs
    SESSION_TTL_HOURS: int = 48
    SESSION_TTL_MINUTES: int | None = None

    SUPERAGENT_URL: str = _ACA_DEFAULT_SUPERAGENT
    # Helm ConfigMap key SUPER_AGENT_URL (often a health probe URL, not the RPC base).
    SUPER_AGENT_URL: str = ""
    SUPERAGENT_K8S_URL: str | None = None
    SUPERAGENT_K8S_PORT: int = 80
    SUPERAGENT_RPC_TIMEOUT_SECONDS: float = 620.0
    # When superagent is HTTPS with a private/self-signed cert, set false (default for local QA).
    SUPERAGENT_HTTPS_VERIFY_CERTS: bool = False

    # QA-Agent-FeatureCreation JSON-RPC (staged merge preview: generate Gherkin for additional intents only).
    QA_FEATURE_CREATION_URL: str = f"https://qa-agent-feature-creation.{_ACA_QA_HOST}"
    QA_FEATURE_CREATION_RPC_TIMEOUT_SECONDS: float = 180.0
    QA_FEATURE_CREATION_HTTPS_VERIFY_CERTS: bool = False

    # QA-Agent-Governance JSON-RPC (coverage analysis); same default as superagent subAgents.
    GOVERNANCE_AGENT_URL: str = f"https://qa-agent-governance.{_ACA_QA_HOST}"
    GOVERNANCE_AGENT_RPC_TIMEOUT_SECONDS: float = 180.0
    GOVERNANCE_AGENT_HTTPS_VERIFY_CERTS: bool = False

    # QA-Agent-Frontend-Testing generate_server (Playwright UI Gherkin for Web App stories).
    # Local dev: override to http://127.0.0.1:8765 (see start_qa-stack-mac.sh).
    # AKS: both BFF and frontend-testing run in-cluster; resolved_frontend_poc_base() uses K8s DNS.
    FRONTEND_POC_URL: str = f"https://qa-agent-frontend-testing.{_ACA_QA_HOST}/qa-agent-frontend-testing"
    # Optional full URL override for AKS (Helm env FRONTEND_POC_K8S_URL).
    FRONTEND_POC_K8S_URL: str | None = None
    # K8s Service port (Helm: port 80 → targetPort 8080). Not the uvicorn port.
    FRONTEND_POC_K8S_PORT: int = 80
    FRONTEND_POC_TIMEOUT_SECONDS: float = 900.0

    # BA Code Reader (oreilly-reqdsgn-code-scanner) — optional BFF pre-step for code-aware QA.
    CODE_READER_URL: str = "https://az-dev.phtn.ai/sub-oreilly-reqdsgn-code-scanner"
    CODE_READER_RPC_TIMEOUT_SECONDS: float = 180.0
    CODE_READER_HTTPS_VERIFY_CERTS: bool = False
    # Direct GitHub API calls from BFF (repo access test / branch pre-check).
    GITHUB_API_HTTPS_VERIFY_CERTS: bool = False

    CORS_ORIGINS: str = "*"

    XRAY_UPLOAD_MAX_CONCURRENCY: int = 5
    XRAY_HTTP_TIMEOUT_SECONDS: float = 30.0

    # Issue type name when auto-creating defects from Behave failures (project-specific).
    JIRA_BUG_ISSUE_TYPE: str = "Bug"

    LOG_LEVEL: str = "INFO"

    # Max characters per stdout/stderr in GET /api/qa/dashboard/execution-report (default 512 KiB each).
    QA_EXECUTION_LOG_MAX_CHARS: int = 524_288

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    @model_validator(mode="after")
    def _temp_jira_oauth_fallback(self) -> Settings:
        """K8s often injects empty JIRA_* env vars; treat blank as unset and use TEMP defaults."""
        fallbacks = {
            "JIRA_CLIENT_ID": _TEMP_JIRA_CLIENT_ID,
            "JIRA_CLIENT_SECRET": _TEMP_JIRA_CLIENT_SECRET,
            "JIRA_REDIRECT_URI": _TEMP_JIRA_REDIRECT_URI,
            "JIRA_OAUTH_FRONTEND_URL": _TEMP_JIRA_OAUTH_FRONTEND_URL,
        }
        for field, fallback in fallbacks.items():
            if not (getattr(self, field) or "").strip():
                setattr(self, field, fallback)
        return self

    @model_validator(mode="after")
    def _superagent_url_fallback(self) -> Settings:
        """K8s ConfigMap often sets SUPERAGENT_URL="" while SUPER_AGENT_URL holds the ingress health URL."""
        if (self.SUPERAGENT_URL or "").strip():
            return self
        derived = _health_probe_url_to_service_base(self.SUPER_AGENT_URL)
        self.SUPERAGENT_URL = derived or _ACA_DEFAULT_SUPERAGENT
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()


_LOCAL_SUPERAGENT = "http://127.0.0.1:5001"
_K8S_SUPERAGENT_NAMESPACE = "phtnai-super-agent"
_K8S_SUPERAGENT_SVC = "qa-agent-superagent"
_K8S_SUPERAGENT_PATH = "/super-qa-agent"

_LOCAL_FRONTEND_POC = "http://127.0.0.1:8765"
# AKS QA: frontend-testing runs in phtnai-client (see ArgoCD qa-agent-frontend-testing-qa).
_K8S_QA_NAMESPACE = "phtnai-client"
_K8S_FRONTEND_POC_SVC = "qa-agent-frontend-testing"
_K8S_FRONTEND_POC_PATH = "/qa-agent-frontend-testing"
_ACA_DEFAULT_FRONTEND_POC = (
    f"https://qa-agent-frontend-testing.{_ACA_QA_HOST}/qa-agent-frontend-testing"
)


def _running_in_kubernetes() -> bool:
    """True when the BFF pod runs inside AKS/K8s (not local uvicorn)."""
    return bool(os.environ.get("KUBERNETES_SERVICE_HOST"))


def _health_probe_url_to_service_base(url: str) -> str:
    """Strip AKS probe suffixes from SUPER_AGENT_URL to get the service base path."""
    base = (url or "").strip().rstrip("/")
    if not base:
        return ""
    for suffix in ("/health/ready", "/health/live", "/health", "/ready", "/livez", "/readyz"):
        if base.endswith(suffix):
            return base[: -len(suffix)].rstrip("/")
    return base


def _is_local_superagent_url(url: str) -> bool:
    lowered = url.lower()
    return lowered in {_LOCAL_SUPERAGENT, "http://localhost:5001"}


def _is_aca_default_superagent_url(url: str) -> bool:
    return (url or "").strip().rstrip("/") == _ACA_DEFAULT_SUPERAGENT.rstrip("/")


def _k8s_in_cluster_superagent_base(*, port: int) -> str:
    host = f"{_K8S_SUPERAGENT_SVC}.{_K8S_SUPERAGENT_NAMESPACE}.svc.cluster.local"
    if port == 80:
        return f"http://{host}{_K8S_SUPERAGENT_PATH}"
    return f"http://{host}:{port}{_K8S_SUPERAGENT_PATH}"


def resolved_superagent_base() -> str:
    """BFF → superagent base URL (no trailing slash).

    Local dev: http://127.0.0.1:5001 (see start_qa-stack-mac.sh).
    AKS: in-cluster Service FQDN with /super-qa-agent prefix unless SUPERAGENT_URL is explicit.
    """
    settings = get_settings()
    explicit = (settings.SUPERAGENT_URL or "").strip().rstrip("/")

    k8s_override = (settings.SUPERAGENT_K8S_URL or "").strip().rstrip("/")
    if k8s_override:
        return k8s_override

    in_k8s = _running_in_kubernetes()
    if in_k8s:
        if explicit and not _is_local_superagent_url(explicit) and not _is_aca_default_superagent_url(explicit):
            return explicit
        return _k8s_in_cluster_superagent_base(port=settings.SUPERAGENT_K8S_PORT)

    if explicit and not _is_local_superagent_url(explicit) and not _is_aca_default_superagent_url(explicit):
        return explicit

    return _LOCAL_SUPERAGENT


def _is_local_frontend_poc_url(url: str) -> bool:
    lowered = url.lower()
    return lowered in {_LOCAL_FRONTEND_POC, "http://localhost:8765"}


def _is_aca_default_frontend_poc_url(url: str) -> bool:
    return (url or "").strip().rstrip("/") == _ACA_DEFAULT_FRONTEND_POC.rstrip("/")


def _k8s_in_cluster_frontend_poc_base(*, port: int) -> str:
    """In-cluster URL via K8s Service (port is the Service port, usually 80 not 8080)."""
    host = f"{_K8S_FRONTEND_POC_SVC}.{_K8S_QA_NAMESPACE}.svc.cluster.local"
    if port == 80:
        return f"http://{host}{_K8S_FRONTEND_POC_PATH}"
    return f"http://{host}:{port}{_K8S_FRONTEND_POC_PATH}"


def resolved_frontend_poc_base() -> str:
    """BFF → Frontend POC base URL (no trailing slash).

    Local dev: http://127.0.0.1:8765 (see start_qa-stack-mac.sh).
    AKS: in-cluster Service FQDN on FRONTEND_POC_K8S_PORT (default 80; container listens on 8080).
    """
    settings = get_settings()
    explicit = (settings.FRONTEND_POC_URL or "").strip().rstrip("/")

    k8s_override = (settings.FRONTEND_POC_K8S_URL or "").strip().rstrip("/")
    if k8s_override:
        return k8s_override

    in_k8s = _running_in_kubernetes()
    if in_k8s:
        if explicit and not _is_local_frontend_poc_url(explicit) and not _is_aca_default_frontend_poc_url(explicit):
            return explicit
        return _k8s_in_cluster_frontend_poc_base(port=settings.FRONTEND_POC_K8S_PORT)

    if explicit and not _is_local_frontend_poc_url(explicit) and not _is_aca_default_frontend_poc_url(explicit):
        return explicit

    return _LOCAL_FRONTEND_POC

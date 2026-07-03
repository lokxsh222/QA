"""Mount a FastAPI app under APP_BASE_PATH for AKS ingress and health probes."""
from __future__ import annotations

import os

from fastapi import FastAPI


def app_base_path() -> str:
    raw = os.environ.get("APP_BASE_PATH", "").strip()
    if not raw:
        return ""
    path = raw if raw.startswith("/") else f"/{raw}"
    return path.rstrip("/")


def mount_with_base_path(
    inner: FastAPI,
    *,
    title: str = "phtnai-gateway",
    version: str = "1.0.0",
) -> FastAPI:
    base_path = app_base_path()
    if not base_path:
        return inner
    root = FastAPI(title=title, version=version)
    root.mount(base_path, inner)
    return root

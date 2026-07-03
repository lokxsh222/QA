"""Resolve OpenAPI discovery URL and HTTP execution base from a user SUT URL."""

from __future__ import annotations

import logging
from typing import Any
from urllib.parse import urlparse, urlunparse

import httpx

logger = logging.getLogger(__name__)

OPENAPI_SUFFIXES = (
    "/openapi.json",
    "/openapi.yaml",
    "/api/openapi.json",
    "/api/openapi.yaml",
    "/swagger.json",
    "/v3/api-docs",
    "/api/v1/openapi.json",
)


def normalize_sut_url(url: str) -> str:
    return (url or "").strip().rstrip("/")


def origin_from_url(url: str) -> str:
    parsed = urlparse(normalize_sut_url(url))
    if not parsed.scheme or not parsed.netloc:
        return normalize_sut_url(url)
    return urlunparse((parsed.scheme, parsed.netloc, "", "", "", "")).rstrip("/")


def path_from_url(url: str) -> str:
    parsed = urlparse(normalize_sut_url(url))
    path = (parsed.path or "").rstrip("/")
    return path if path else "/"


def is_openapi_document(data: Any) -> bool:
    return isinstance(data, dict) and ("openapi" in data or "swagger" in data)


def openapi_url_candidates(sut_url: str) -> list[str]:
    base = normalize_sut_url(sut_url)
    origin = origin_from_url(sut_url)
    path = path_from_url(sut_url)
    if path == "/":
        path = ""

    bases: list[str] = []
    seen_bases: set[str] = set()

    def add_base(candidate: str) -> None:
        normalized = normalize_sut_url(candidate)
        if normalized and normalized not in seen_bases:
            seen_bases.add(normalized)
            bases.append(normalized)

    add_base(base)
    if origin != base:
        add_base(origin)
    if path:
        add_base(origin + path)
        if not path.endswith("/api"):
            add_base(origin + path + "/api")

    candidates: list[str] = []
    seen_urls: set[str] = set()
    for candidate_base in bases:
        for suffix in OPENAPI_SUFFIXES:
            url = candidate_base + suffix
            if url not in seen_urls:
                seen_urls.add(url)
                candidates.append(url)
    return candidates


def resolve_execution_base_url(sut_url: str, openapi: dict[str, Any]) -> str:
    sut_base = normalize_sut_url(sut_url)
    origin = origin_from_url(sut_url)
    paths = [
        p
        for p in (openapi.get("paths") or {})
        if isinstance(p, str) and p.startswith("/")
    ]
    if not paths:
        return sut_base

    sample = max(paths, key=len)
    if sut_base + sample == origin + sample:
        return sut_base
    return origin


class OpenApiDiscoveryError(RuntimeError):
    def __init__(self, sut_url: str, tried: list[str], last_error: str | None = None):
        self.sut_url = sut_url
        self.tried = list(tried)
        self.last_error = last_error
        preview = ", ".join(self.tried[:8])
        if len(self.tried) > 8:
            preview += f" (+{len(self.tried) - 8} more)"
        message = f"No OpenAPI document found for SUT {sut_url!r}. Tried: {preview}"
        if last_error:
            message += f". Last error: {last_error}"
        super().__init__(message)


def fetch_openapi_document_sync(
    sut_url: str,
    *,
    timeout: float = 15.0,
    verify_ssl: bool = False,
) -> dict[str, Any]:
    candidates = openapi_url_candidates(sut_url)
    last_error: str | None = None
    with httpx.Client(timeout=timeout, verify=verify_ssl) as client:
        for url in candidates:
            try:
                response = client.get(url)
                if response.status_code != 200:
                    last_error = f"HTTP {response.status_code} for {url}"
                    continue
                data = response.json()
                if is_openapi_document(data):
                    logger.info("openapi_discovered url=%s sut_url=%s", url, sut_url)
                    return data
                last_error = f"Not OpenAPI JSON at {url}"
            except Exception as exc:
                last_error = f"{url}: {exc}"
    raise OpenApiDiscoveryError(sut_url, candidates, last_error)


def resolve_execution_base_for_sut(
    sut_url: str,
    *,
    timeout: float = 15.0,
    verify_ssl: bool = False,
) -> str:
    """Resolve Behave ``API_BASE_URL`` from the user-facing SUT URL."""
    normalized = normalize_sut_url(sut_url)
    try:
        openapi = fetch_openapi_document_sync(
            normalized, timeout=timeout, verify_ssl=verify_ssl
        )
        execution_base = resolve_execution_base_url(normalized, openapi)
    except OpenApiDiscoveryError:
        logger.warning("execution_base_fallback sut_url=%s", normalized)
        return normalized
    if execution_base != normalized:
        logger.info(
            "execution_base_resolved sut_url=%s execution_base=%s",
            normalized,
            execution_base,
        )
    return execution_base

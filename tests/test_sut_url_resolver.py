from __future__ import annotations

from app.sut_url_resolver import (
    openapi_url_candidates,
    resolve_execution_base_for_sut,
    resolve_execution_base_url,
)


def test_openapi_candidates_dashboard_service():
    sut = "https://az-qa.phtn.ai/dashboard-service"
    candidates = openapi_url_candidates(sut)
    assert "https://az-qa.phtn.ai/dashboard-service/openapi.json" in candidates
    assert "https://az-qa.phtn.ai/dashboard-service/api/openapi.json" in candidates


def test_openapi_candidates_dutch_bros_style():
    sut = "https://example.com:4000"
    candidates = openapi_url_candidates(sut)
    assert "https://example.com:4000/openapi.json" in candidates


def test_execution_base_dashboard_service():
    sut = "https://az-qa.phtn.ai/dashboard-service/api"
    openapi = {
        "paths": {
            "/dashboard-service/api/v1/dashboard/finops-all": {"post": {}},
        }
    }
    assert resolve_execution_base_url(sut, openapi) == "https://az-qa.phtn.ai"


def test_execution_base_app_root():
    sut = "https://example.com:4000"
    openapi = {"paths": {"/api/users/me": {"get": {}}}}
    assert resolve_execution_base_url(sut, openapi) == sut


def test_resolve_execution_base_for_sut_uses_openapi(monkeypatch):
    sut = "https://az-qa.phtn.ai/dashboard-service"
    openapi = {
        "paths": {
            "/dashboard-service/api/v1/dashboard/finops-all": {"post": {}},
        }
    }

    monkeypatch.setattr(
        "app.sut_url_resolver.fetch_openapi_document_sync",
        lambda _sut, **kwargs: openapi,
    )
    assert resolve_execution_base_for_sut(sut) == "https://az-qa.phtn.ai"

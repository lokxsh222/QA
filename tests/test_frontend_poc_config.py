from __future__ import annotations

import os
from unittest.mock import patch

import pytest

from app.config import get_settings, resolved_frontend_poc_base


@pytest.fixture(autouse=True)
def _clear_settings_cache():
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_local_dev_defaults_to_localhost():
    with patch.dict(os.environ, {}, clear=True):
        os.environ.pop("KUBERNETES_SERVICE_HOST", None)
        get_settings.cache_clear()
        assert resolved_frontend_poc_base() == "http://127.0.0.1:8765"


def test_k8s_uses_in_cluster_default_url():
    with patch.dict(
        os.environ,
        {"KUBERNETES_SERVICE_HOST": "10.0.0.1"},
        clear=True,
    ):
        get_settings.cache_clear()
        assert (
            resolved_frontend_poc_base()
            == "http://qa-agent-frontend-testing.phtnai-client.svc.cluster.local/qa-agent-frontend-testing"
        )


def test_k8s_custom_service_port():
    with patch.dict(
        os.environ,
        {
            "KUBERNETES_SERVICE_HOST": "10.0.0.1",
            "FRONTEND_POC_K8S_PORT": "8080",
        },
        clear=True,
    ):
        get_settings.cache_clear()
        assert (
            resolved_frontend_poc_base()
            == "http://qa-agent-frontend-testing.phtnai-client.svc.cluster.local:8080/qa-agent-frontend-testing"
        )


def test_k8s_ignores_localhost_env_override():
    with patch.dict(
        os.environ,
        {
            "KUBERNETES_SERVICE_HOST": "10.0.0.1",
            "FRONTEND_POC_URL": "http://127.0.0.1:8765",
        },
        clear=True,
    ):
        get_settings.cache_clear()
        assert (
            resolved_frontend_poc_base()
            == "http://qa-agent-frontend-testing.phtnai-client.svc.cluster.local/qa-agent-frontend-testing"
        )


def test_k8s_honors_explicit_non_local_url():
    explicit = "https://qa-agent-frontend-testing.example.com/qa-agent-frontend-testing"
    with patch.dict(
        os.environ,
        {
            "KUBERNETES_SERVICE_HOST": "10.0.0.1",
            "FRONTEND_POC_URL": explicit,
        },
        clear=True,
    ):
        get_settings.cache_clear()
        assert resolved_frontend_poc_base() == explicit


def test_k8s_override_wins():
    override = "http://custom-frontend-testing:9090/base"
    with patch.dict(
        os.environ,
        {
            "KUBERNETES_SERVICE_HOST": "10.0.0.1",
            "FRONTEND_POC_K8S_URL": override,
            "FRONTEND_POC_URL": "http://127.0.0.1:8765",
        },
        clear=True,
    ):
        get_settings.cache_clear()
        assert resolved_frontend_poc_base() == override

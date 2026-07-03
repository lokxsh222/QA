from __future__ import annotations

import os
from unittest.mock import patch

import pytest

from app.config import get_settings, resolved_superagent_base


@pytest.fixture(autouse=True)
def _clear_settings_cache():
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_empty_superagent_url_derives_from_super_agent_health_url():
    health_url = "https://az-qa.phtn.ai/super-qa-agent/health/ready"
    with patch.dict(
        os.environ,
        {
            "SUPERAGENT_URL": "",
            "SUPER_AGENT_URL": health_url,
        },
        clear=True,
    ):
        get_settings.cache_clear()
        assert get_settings().SUPERAGENT_URL == "https://az-qa.phtn.ai/super-qa-agent"


def test_k8s_uses_in_cluster_default_url():
    with patch.dict(
        os.environ,
        {
            "KUBERNETES_SERVICE_HOST": "10.0.0.1",
            "SUPERAGENT_URL": "",
            "SUPER_AGENT_URL": "",
        },
        clear=True,
    ):
        get_settings.cache_clear()
        assert (
            resolved_superagent_base()
            == "http://qa-agent-superagent.phtnai-super-agent.svc.cluster.local/super-qa-agent"
        )


def test_k8s_honors_explicit_non_default_url():
    explicit = "https://az-qa.phtn.ai/super-qa-agent"
    with patch.dict(
        os.environ,
        {
            "KUBERNETES_SERVICE_HOST": "10.0.0.1",
            "SUPERAGENT_URL": explicit,
        },
        clear=True,
    ):
        get_settings.cache_clear()
        assert resolved_superagent_base() == explicit


def test_k8s_ignores_localhost_env_override():
    with patch.dict(
        os.environ,
        {
            "KUBERNETES_SERVICE_HOST": "10.0.0.1",
            "SUPERAGENT_URL": "http://127.0.0.1:5001",
        },
        clear=True,
    ):
        get_settings.cache_clear()
        assert (
            resolved_superagent_base()
            == "http://qa-agent-superagent.phtnai-super-agent.svc.cluster.local/super-qa-agent"
        )


def test_local_dev_defaults_to_localhost():
    with patch.dict(os.environ, {}, clear=True):
        os.environ.pop("KUBERNETES_SERVICE_HOST", None)
        get_settings.cache_clear()
        assert resolved_superagent_base() == "http://127.0.0.1:5001"


def test_k8s_override_wins():
    override = "http://custom-superagent:9090/base"
    with patch.dict(
        os.environ,
        {
            "KUBERNETES_SERVICE_HOST": "10.0.0.1",
            "SUPERAGENT_K8S_URL": override,
            "SUPERAGENT_URL": "http://127.0.0.1:5001",
        },
        clear=True,
    ):
        get_settings.cache_clear()
        assert resolved_superagent_base() == override

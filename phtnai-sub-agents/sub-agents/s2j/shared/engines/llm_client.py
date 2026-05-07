"""Generic LLM client that reads model_config + llm_providers from PHTN-AGENT.json."""

import json as _json
import logging
import os
from typing import Dict, Any, Optional

logger = logging.getLogger(__name__)

try:
    import httpx as _httpx
except ImportError:
    _httpx = None


class LLMClient:
    """Config-driven LLM client supporting OpenAI-compatible APIs."""

    def __init__(self, config: Dict[str, Any]):
        model_cfg = config.get("model_config", {})
        providers = config.get("llm_providers", {})

        self.provider = model_cfg.get("provider", "openai")
        self.model = model_cfg.get("primary_model", "gpt-5.4")
        self.params = model_cfg.get("parameters", {})

        self.base_url = ""
        self.api_key = ""
        if self.provider == "openai":
            openai_cfg = providers.get("openai", {})
            self.base_url = openai_cfg.get("base_url", "https://api.openai.com/v1")
            self.api_key = openai_cfg.get("api_key", "") or os.environ.get("OPENAI_API_KEY", "")

        self.enabled = self.provider not in ("none", "custom", "") and self.model not in ("none", "")

    def classify(self, system_prompt: str, user_text: str) -> Optional[Dict[str, Any]]:
        """Call LLM for classification. Returns parsed JSON or None on failure."""
        if not self.enabled or not _httpx:
            return None

        try:
            if self.provider == "openai":
                return self._openai_chat(system_prompt, user_text)
            return None
        except Exception as e:
            logger.warning(f"LLM classification failed ({e}), falling back to rules")
            return None

    def _openai_chat(self, system_prompt: str, user_text: str) -> Optional[Dict[str, Any]]:
        url = f"{self.base_url}/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        with _httpx.Client(timeout=30) as client:
            resp = client.post(url, headers=headers, json={
                "model": self.model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": f'Customer message: "{user_text}"'},
                ],
                "temperature": self.params.get("temperature", 0.1),
                "max_tokens": self.params.get("max_tokens", 200),
                "response_format": {"type": "json_object"},
            })
            resp.raise_for_status()
            content = resp.json()["choices"][0]["message"]["content"].strip()
            return _json.loads(content)

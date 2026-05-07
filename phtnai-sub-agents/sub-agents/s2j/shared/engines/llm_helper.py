"""Async OpenAI wrapper for S2J sub-agent engines.

Provides a single `llm_call` function used by all engines.
Gracefully degrades: if OPENAI_API_KEY is not set, returns None
so callers can fall back to rule-based logic.
"""

import asyncio
import json
import logging
import os
import time
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

_API_KEY: Optional[str] = os.environ.get("OPENAI_API_KEY")
_MODEL: str = os.environ.get("OPENAI_MODEL", "gpt-5.4")
_BASE_URL: str = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1")
_MAX_RETRIES: int = int(os.environ.get("OPENAI_MAX_RETRIES", "2"))
_TIMEOUT: int = int(os.environ.get("OPENAI_TIMEOUT", "300"))
_IS_LOCAL: bool = "localhost" in _BASE_URL or "127.0.0.1" in _BASE_URL

_client = None


def _get_client():
    global _client
    if _client is not None:
        return _client
    if not _API_KEY:
        return None
    try:
        from openai import AsyncOpenAI
        _client = AsyncOpenAI(
            api_key=_API_KEY,
            base_url=_BASE_URL,
            max_retries=_MAX_RETRIES,
            timeout=_TIMEOUT,
        )
        return _client
    except ImportError:
        logger.warning("openai package not installed — LLM features disabled")
        return None


def is_llm_available() -> bool:
    """Check whether LLM calls can be made."""
    return _get_client() is not None


async def llm_call(
    system_prompt: str,
    user_prompt: str,
    *,
    json_mode: bool = False,
    temperature: float = 0.2,
    max_tokens: int = 4096,
    model: Optional[str] = None,
) -> Optional[str]:
    """Make an async OpenAI chat completion call.

    Returns the assistant message content, or None if LLM is unavailable.
    """
    client = _get_client()
    if client is None:
        return None

    t0 = time.time()
    try:
        _used_model = model or _MODEL
        _token_key = "max_completion_tokens" if "gpt-5" in _used_model or "o1" in _used_model or "o3" in _used_model or "o4" in _used_model else "max_tokens"
        kwargs: Dict[str, Any] = {
            "model": _used_model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": temperature,
            _token_key: max_tokens,
        }
        if json_mode:
            if _IS_LOCAL:
                kwargs["messages"][0]["content"] += "\n\nIMPORTANT: You MUST respond with valid JSON only. No markdown, no explanation, just a JSON object."
            else:
                kwargs["response_format"] = {"type": "json_object"}

        resp = await client.chat.completions.create(**kwargs)
        content = resp.choices[0].message.content
        elapsed = time.time() - t0
        tokens = resp.usage.total_tokens if resp.usage else 0
        logger.info(f"LLM call completed in {elapsed:.1f}s ({tokens} tokens)")
        return content

    except Exception as exc:
        elapsed = time.time() - t0
        logger.error(f"LLM call failed after {elapsed:.1f}s: {exc}")
        return None


async def llm_json(
    system_prompt: str,
    user_prompt: str,
    **kwargs,
) -> Optional[Dict[str, Any]]:
    """Make an LLM call and parse the response as JSON.

    Returns parsed dict, or None on failure.
    """
    raw = await llm_call(system_prompt, user_prompt, json_mode=True, **kwargs)
    if raw is None:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        start = raw.find("{")
        end = raw.rfind("}") + 1
        if start >= 0 and end > start:
            try:
                return json.loads(raw[start:end])
            except json.JSONDecodeError:
                pass
        logger.warning("Failed to parse LLM JSON response")
        return None


async def llm_batch(
    system_prompt: str,
    prompts: List[str],
    *,
    concurrency: int = 1 if _IS_LOCAL else 3,
    **kwargs,
) -> List[Optional[str]]:
    """Run multiple LLM calls with bounded concurrency."""
    sem = asyncio.Semaphore(concurrency)

    async def _call(prompt: str) -> Optional[str]:
        async with sem:
            return await llm_call(system_prompt, prompt, **kwargs)

    return await asyncio.gather(*[_call(p) for p in prompts])

"""Build behave/features path+content payloads from jira_feature_source rows."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from app.config import get_settings
from app.db import get_jira_feature_sources
from app.session_workspace import story_dir


def file_payloads_from_jira_feature_table(
    *, session_id: str, story_id: str, jira_key: str
) -> list[dict[str, str]]:
    """
    Same path layout as materialize-tests-from-db: workspace-relative paths under
    behave/features/<session>/<story>/ so persist_feature_files_from_output matches Behave.
    """
    sources = get_jira_feature_sources(jira_key)
    workspace = Path(get_settings().WORKSPACE_ROOT).resolve()
    dest = story_dir(session_id, story_id).resolve()
    out: list[dict[str, str]] = []
    for row in sources:
        fn = (row.get("file_name") or "").strip()
        if not fn.lower().endswith(".feature"):
            continue
        full = dest / fn
        try:
            rel = str(full.resolve().relative_to(workspace)).replace(os.sep, "/")
        except ValueError:
            rel = f"behave/features/{session_id}/{story_id}/{fn}".replace(os.sep, "/")
        out.append({"path": rel, "content": str(row.get("content") or "")})
    return out


def qa_reuse_summary_from_superagent_result(result: dict[str, Any]) -> dict[str, Any] | None:
    """Read qa_reuse_summary from output or context."""
    out = result.get("output")
    if isinstance(out, dict):
        q = out.get("qa_reuse_summary")
        if isinstance(q, dict):
            return q
    ctx = result.get("context")
    if isinstance(ctx, dict):
        q = ctx.get("qa_reuse_summary")
        if isinstance(q, dict):
            return q
    return None


def count_gherkin_scenarios_in_file_payloads(files: list[Any]) -> int:
    """Count Scenario / Scenario Outline blocks across Behave .feature payloads."""
    if not isinstance(files, list) or not files:
        return 0
    n = 0
    for entry in files:
        if not isinstance(entry, dict):
            continue
        content = entry.get("content")
        if not isinstance(content, str) or not content.strip():
            continue
        for line in content.splitlines():
            s = line.strip()
            if s.startswith("Scenario:") or s.startswith("Scenario Outline:"):
                n += 1
    return n


def enrich_qa_reuse_summary_with_scenario_counts(
    summary: dict[str, Any], files: list[Any]
) -> dict[str, Any]:
    """Add reused_scenarios / new_scenarios aligned with Gherkin output (not intent rows).

    When the merge reports no newly generated intents (new==0), every emitted scenario
    is treated as DB-backed. Otherwise we split scenario totals in proportion to intent
    reuse vs new counts.
    """
    total = count_gherkin_scenarios_in_file_payloads(files)
    reused_i = int(summary.get("reused") or 0)
    new_i = int(summary.get("new") or 0)
    denom = reused_i + new_i

    if total == 0:
        out = {**summary, "reused_scenarios": 0, "new_scenarios": 0}
        return out

    if new_i == 0:
        reused_s, new_s = total, 0
    elif denom <= 0:
        reused_s, new_s = 0, total
    else:
        reused_s = int(round(total * reused_i / denom))
        if reused_s < 0:
            reused_s = 0
        if reused_s > total:
            reused_s = total
        new_s = total - reused_s

    return {**summary, "reused_scenarios": reused_s, "new_scenarios": new_s}

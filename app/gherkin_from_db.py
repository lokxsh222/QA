"""Build Gherkin .feature text from DB test_case rows for Behave + qa_assembler parser."""

from __future__ import annotations

import json
import re
from typing import Any, Mapping

_SAFE = re.compile(r"[^A-Za-z0-9._-]+")


def _slug(value: str, fallback: str) -> str:
    s = _SAFE.sub("_", (value or "").strip()).strip("._-")
    return s or fallback


def _endpoint_for_step(endpoint: str) -> str:
    ep = (endpoint or "").strip()
    if '"' in ep:
        raise ValueError("endpoint contains double quotes; cannot embed in Gherkin step")
    return ep


def _normalize_assertion_line(line: str) -> str:
    raw = (line or "").strip()
    if not raw:
        return ""
    if re.match(r"^(Given|When|Then|And|But)\b", raw, re.I):
        return raw
    return f"Then {raw}"


def row_materializable(row: Mapping[str, Any]) -> tuple[bool, str]:
    method = (row.get("method") or "").strip().upper()
    endpoint = (row.get("endpoint") or "").strip()
    if not method or not endpoint:
        return False, "missing method or endpoint"
    if '"' in endpoint:
        return False, "endpoint contains double quotes"
    return True, ""


def _scenario_block(row: dict[str, Any], index: int) -> str:
    name = (row.get("name") or f"scenario_{index + 1}").replace("\n", " ").strip() or f"scenario_{index + 1}"
    method = (row.get("method") or "").strip().upper()
    endpoint = _endpoint_for_step(str(row.get("endpoint") or ""))
    exp = row.get("expected_status")
    try:
        code = int(exp) if exp is not None else 200
    except (TypeError, ValueError):
        code = 200
    if code <= 0:
        code = 200

    lines = [
        f"  Scenario: {name}",
        f'    Given the request method is "{method}"',
        f'    Given the request endpoint is "{endpoint}"',
    ]

    payloads = row.get("payloads")
    if method != "GET" and payloads is not None:
        if isinstance(payloads, str) and payloads.strip():
            try:
                payloads = json.loads(payloads)
            except Exception:
                payloads = None
        if isinstance(payloads, dict):
            if len(payloads) == 0:
                lines.append("    Given the request body is empty")
            else:
                body_json = json.dumps(payloads, ensure_ascii=False, separators=(",", ":"))
                lines.append("    Given the request JSON body is:")
                lines.append('      """')
                lines.append(body_json)
                lines.append('      """')

    lines.append("    When the request is sent")
    lines.append(f"    Then the response status code should be {code}")

    assertions = row.get("assertions") or []
    if not isinstance(assertions, list):
        assertions = [assertions] if assertions else []
    for a in assertions:
        if not isinstance(a, str):
            a = str(a)
        norm = _normalize_assertion_line(a)
        if norm:
            lines.append(f"    {norm}")

    return "\n".join(lines)


def build_materialize_files(
    *,
    session_id: str,
    story_id: str,
    issue_key: str,
    rows: list[dict[str, Any]],
) -> tuple[list[dict[str, str]], list[str]]:
    """
    Returns (files with path+content for persist_feature_files_from_output, warnings).
    Paths use workspace-relative behave/features/<session>/<story>/... layout.
    """
    warnings: list[str] = []
    blocks: list[str] = []
    for i, row in enumerate(rows):
        ok, msg = row_materializable(row)
        if not ok:
            warnings.append(f"skip {row.get('name') or row.get('oid')}: {msg}")
            continue
        try:
            blocks.append(_scenario_block(row, i))
        except ValueError as e:
            warnings.append(f"skip {row.get('name') or row.get('oid')}: {e}")

    if not blocks:
        return [], warnings

    slug = _slug(issue_key, "issue")
    safe_session = _slug(session_id, "session")
    safe_story = _slug(story_id, "story")
    rel = f"behave/features/{safe_session}/{safe_story}/db_restored_{slug}.feature"

    title = f"Restored from database: {issue_key}"
    content = f"Feature: {title}\n\n" + "\n\n".join(blocks) + "\n"
    return [{"path": rel, "content": content}], warnings

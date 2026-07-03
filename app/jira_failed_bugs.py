"""Behave report parsing and Jira ADF helpers for publishing failed scenarios as bugs."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from app.session_workspace import _sanitize_segment


def load_behave_report_from_path(report_path: Path) -> Any:
    """Read and parse Behave ``json.pretty`` output. Raises ValueError if empty or not valid JSON."""
    raw = report_path.read_text(encoding="utf-8")
    if not raw.strip():
        raise ValueError(
            "report.json is empty. Wait until the test run has finished writing the report, then try again."
        )
    lead = raw.lstrip()
    if lead.startswith("Feature:") or lead.startswith("@"):
        raise ValueError(
            "report.json is plain-text output, not JSON (usually from an older Behave command order). "
            "Run the test suite again to regenerate the report."
        )
    try:
        return json.loads(raw)
    except json.JSONDecodeError as e:
        raise ValueError(f"Invalid report.json: {e}") from e


# Jira ADF / payload size guardrails
_MAX_ADF_TEXT = 12000
_MAX_ATTACHMENT_BYTES = 80000


def behave_feature_list(report_data: Any) -> list[dict[str, Any]]:
    if report_data is None:
        return []
    if isinstance(report_data, list):
        return [f for f in report_data if isinstance(f, dict)]
    if isinstance(report_data, dict):
        feats = report_data.get("features")
        if isinstance(feats, list):
            return [f for f in feats if isinstance(f, dict)]
    return []


def _looks_like_jira_issue_key(s: str) -> bool:
    """Heuristic: PROJECT-123 style keys used as workspace story folder names."""
    t = (s or "").strip()
    if "-" not in t:
        return False
    head, sep, tail = t.partition("-")
    if not head or not tail:
        return False
    if not head[0].isalpha():
        return False
    if not head.isalnum():
        return False
    tail_clean = tail.replace("_", "")
    return tail_clean.isdigit()


def infer_story_key_from_behave_uri(uri: str | None, session_id: str, fallback_story_key: str) -> str:
    """Resolve Jira story key from Behave feature URI (…/session/storyKey/file.feature)."""
    fb = (fallback_story_key or "").strip()
    if not fb or "-" not in fb:
        return fb
    if not uri or not isinstance(uri, str):
        return fb
    norm = uri.replace("\\", "/")
    parts = [p for p in norm.split("/") if p]

    sid = (session_id or "").strip()
    safe_sid = _sanitize_segment(sid, "session") if sid else ""

    for label in (sid, safe_sid):
        if not label:
            continue
        try:
            idx = parts.index(label)
        except ValueError:
            continue
        if idx + 1 < len(parts):
            cand = parts[idx + 1]
            if cand.endswith(".feature"):
                continue
            if _looks_like_jira_issue_key(cand):
                return cand
            cand2 = cand.replace("_", "-")
            if _looks_like_jira_issue_key(cand2):
                return cand2

    for i, p in enumerate(parts):
        if p.endswith(".feature") and i >= 1:
            cand = parts[i - 1]
            if _looks_like_jira_issue_key(cand):
                return cand
            cand2 = cand.replace("_", "-")
            if _looks_like_jira_issue_key(cand2):
                return cand2

    return fb


def _is_scenario_element(el: dict[str, Any]) -> bool:
    if el.get("type") == "background":
        return False
    if not el.get("name"):
        return False
    t = str(el.get("type") or "").lower()
    if not t:
        return True
    return t in ("scenario", "scenario_outline")


def iter_failed_scenarios(features: list[dict[str, Any]]) -> list[tuple[str, str, dict[str, Any], str | None]]:
    """Yield (feature_name, scenario_name, scenario_element, feature_uri) for failed/error scenarios."""
    out: list[tuple[str, str, dict[str, Any], str | None]] = []
    for feature in features:
        fname = str(feature.get("name") or "Feature")
        raw_uri = feature.get("uri")
        if isinstance(raw_uri, str):
            uri_s = raw_uri
        else:
            loc = feature.get("location")
            uri_s = loc if isinstance(loc, str) else None
        for el in feature.get("elements") or []:
            if not isinstance(el, dict):
                continue
            if not _is_scenario_element(el):
                continue
            st = str(el.get("status") or "").lower()
            if st not in ("failed", "error"):
                continue
            sname = str(el.get("name") or "Scenario")
            out.append((fname, sname, el, uri_s))
    return out


def _truncate(s: str, max_len: int) -> str:
    if len(s) <= max_len:
        return s
    return s[: max_len - 80] + "\n\n…(truncated)…\n"


def failure_digest_lines(element: dict[str, Any]) -> list[str]:
    lines: list[str] = []
    scenario_name = str(element.get("name") or "Scenario").strip()
    for step in element.get("steps") or []:
        if not isinstance(step, dict):
            continue
        res = step.get("result")
        if not isinstance(res, dict):
            continue
        st = str(res.get("status") or "").lower()
        if st not in ("failed", "error"):
            continue
        kw = str(step.get("keyword") or "").strip()
        nm = str(step.get("name") or "").strip()
        step_label = f"{kw} {nm}".strip() or "(step)"
        msg = res.get("error_message") or res.get("message") or ""
        msg = str(msg).strip()
        if not msg:
            stdout = res.get("stdout")
            if isinstance(stdout, str) and stdout.strip():
                msg = stdout.strip()
        if not msg:
            msg = _default_step_failure_message(step_label, scenario_name)
        dur = _step_duration_ms(res)
        if dur is not None:
            step_label = f"{step_label} ({dur} ms)"
        lines.append(f"{step_label}\n{msg}")
    if not lines and str(element.get("status") or "").lower() in ("failed", "error"):
        lines.append(
            f"Scenario: {scenario_name}\n{_default_scenario_failure_message(scenario_name)}"
        )
    return lines


def _step_duration_ms(result: dict[str, Any]) -> int | None:
    dur = result.get("duration")
    if dur is None:
        return None
    try:
        # Behave JSON uses seconds (float); some clients send milliseconds.
        val = float(dur)
    except (TypeError, ValueError):
        return None
    if val > 3600:
        return int(round(val))
    return int(round(val * 1000))


def _default_step_failure_message(step_label: str, scenario_name: str) -> str:
    if "playwright" in step_label.lower():
        return (
            f'Automated Web App (Playwright) run did not pass for scenario "{scenario_name}". '
            "Review the attached scenario dump and run logs; a screen recording may be available "
            "when PLAYWRIGHT_RECORD_VIDEO is enabled."
        )
    return (
        f'Step "{step_label}" failed during Behave execution. '
        "See the attached report for full step output and logs."
    )


def _default_scenario_failure_message(scenario_name: str) -> str:
    return (
        f'Scenario "{scenario_name}" is marked failed in the test report but no step-level '
        "error message was captured. Check the attached JSON and run_meta logs."
    )


def scenario_steps_summary(element: dict[str, Any]) -> list[str]:
    """Human-readable step list with pass/fail/skip status."""
    out: list[str] = []
    for step in element.get("steps") or []:
        if not isinstance(step, dict):
            continue
        kw = str(step.get("keyword") or "").strip()
        nm = str(step.get("name") or "").strip()
        label = f"{kw} {nm}".strip() or "(step)"
        res = step.get("result") if isinstance(step.get("result"), dict) else {}
        st = str(res.get("status") or "unknown").upper()
        dur = _step_duration_ms(res) if res else None
        line = f"[{st}] {label}"
        if dur is not None:
            line = f"{line} ({dur} ms)"
        out.append(line)
    return out


def _detect_run_source(element: dict[str, Any], run_meta: dict[str, Any] | None) -> str:
    if isinstance(run_meta, dict):
        src = str(run_meta.get("source") or "").strip()
        if src:
            return src
    for step in element.get("steps") or []:
        if not isinstance(step, dict):
            continue
        nm = str(step.get("name") or "").lower()
        if "playwright" in nm:
            return "frontend-poc (Web App Playwright)"
    return "behave"


def _run_environment_lines(
    run_meta: dict[str, Any] | None,
    *,
    session_id: str | None,
    feature_uri: str | None,
) -> list[str]:
    lines: list[str] = []
    if session_id:
        lines.append(f"Session: {session_id}")
    if feature_uri:
        lines.append(f"Feature file: {feature_uri}")
    if not isinstance(run_meta, dict):
        return lines
    for key, label in (
        ("frontend_base_url", "Frontend URL"),
        ("api_base_url", "API base URL"),
        ("started_at", "Run started"),
        ("finished_at", "Run finished"),
        ("returncode", "Process exit code"),
        ("source", "Run source"),
    ):
        val = run_meta.get(key)
        if val is not None and str(val).strip():
            lines.append(f"{label}: {val}")
    return lines


def _adf_text(text: str) -> dict[str, Any]:
    return {"type": "text", "text": text}


def _adf_paragraph(text: str) -> dict[str, Any]:
    return {"type": "paragraph", "content": [_adf_text(text)]}


def _adf_heading(text: str, level: int = 3) -> dict[str, Any]:
    return {"type": "heading", "attrs": {"level": level}, "content": [_adf_text(text)]}


def _adf_bullet_list(items: list[str]) -> dict[str, Any]:
    return {
        "type": "bulletList",
        "content": [
            {"type": "listItem", "content": [_adf_paragraph(item)]}
            for item in items
            if item.strip()
        ],
    }


def _adf_ordered_list(items: list[str]) -> dict[str, Any]:
    return {
        "type": "orderedList",
        "content": [
            {"type": "listItem", "content": [_adf_paragraph(item)]}
            for item in items
            if item.strip()
        ],
    }


def bug_description_adf(
    *,
    feature_name: str,
    scenario_name: str,
    status: str,
    digest_text: str,
    story_key: str,
    element: dict[str, Any] | None = None,
    run_meta: dict[str, Any] | None = None,
    session_id: str | None = None,
    feature_uri: str | None = None,
) -> dict[str, Any]:
    element = element or {}
    digest_text = _truncate(digest_text, _MAX_ADF_TEXT)
    digest_block = digest_text.strip() or _default_scenario_failure_message(scenario_name)
    run_source = _detect_run_source(element, run_meta)
    step_lines = scenario_steps_summary(element)

    content: list[dict[str, Any]] = [
        _adf_heading("Automated test failure"),
        _adf_paragraph(
            f'The QA Agent reported a failure for scenario "{scenario_name}" '
            f"under feature \"{feature_name}\" (linked to user story {story_key})."
        ),
        _adf_heading("Context", level=4),
        _adf_bullet_list(
            [
                f"User story: {story_key}",
                f"Feature: {feature_name}",
                f"Scenario: {scenario_name}",
                f"Status: {status}",
                f"Run type: {run_source}",
            ]
        ),
    ]

    if step_lines:
        content.append(_adf_heading("Scenario steps", level=4))
        if len(step_lines) <= 12:
            content.append(_adf_ordered_list(step_lines))
        else:
            content.append(
                {
                    "type": "codeBlock",
                    "attrs": {"language": "text"},
                    "content": [{"type": "text", "text": _truncate("\n".join(step_lines), 8000)}],
                }
            )

    content.extend(
        [
            _adf_heading("Failure details", level=4),
            {
                "type": "codeBlock",
                "attrs": {"language": "text"},
                "content": [{"type": "text", "text": digest_block}],
            },
        ]
    )

    env_lines = _run_environment_lines(run_meta, session_id=session_id, feature_uri=feature_uri)
    if env_lines:
        content.append(_adf_heading("Environment", level=4))
        content.append(_adf_bullet_list(env_lines))

    content.append(
        _adf_paragraph(
            "Full scenario JSON and run log excerpts are attached to this issue for debugging."
        )
    )

    return {"type": "doc", "version": 1, "content": content}


def build_brief_failure_summary(
    *,
    feature_name: str,
    scenario_name: str,
    story_key: str,
    status: str,
    element: dict[str, Any],
    digest_lines: list[str],
) -> str:
    """Compact text attachment when no Playwright video is available."""
    lines = [
        "QA Agent — failed scenario",
        f"Story: {story_key}",
        f"Feature: {feature_name}",
        f"Scenario: {scenario_name}",
        f"Status: {status}",
        "",
        "Failure:",
        *(digest_lines or ["(no step-level error captured)"]),
        "",
        "Steps:",
    ]
    step_lines = scenario_steps_summary(element)
    lines.extend(f"  - {s}" for s in step_lines if s.strip())
    if not step_lines:
        lines.append("  (none recorded)")
    return "\n".join(lines)


def resolve_scenario_video_filename(
    run_meta: dict[str, Any] | None,
    scenario_name: str,
) -> str | None:
    """Lookup Playwright `.webm` filename saved during Web App runs."""
    if not isinstance(run_meta, dict):
        return None
    videos = run_meta.get("scenario_videos")
    if not isinstance(videos, dict):
        return None
    target = (scenario_name or "").strip()
    if not target:
        return None
    if target in videos:
        fn = str(videos[target] or "").strip()
        return fn or None
    target_cf = target.casefold()
    for key, val in videos.items():
        if str(key or "").strip().casefold() == target_cf:
            fn = str(val or "").strip()
            return fn or None
    return None


def is_safe_behave_video_filename(name: str) -> bool:
    if not name.endswith(".webm") or len(name) > 240:
        return False
    if "/" in name or "\\" in name or ".." in name:
        return False
    stem = name[:-5]
    return all(c.isalnum() or c in "._@-" for c in stem)


def sanitize_filename_part(text: str, fallback: str) -> str:
    s = re.sub(r"[^A-Za-z0-9._-]+", "_", (text or "").strip())
    s = s.strip("._-")[:80]
    return s or fallback
    s = re.sub(r"[^A-Za-z0-9._-]+", "_", (text or "").strip())
    s = s.strip("._-")[:80]
    return s or fallback


def build_attachment_body(
    *,
    feature_name: str,
    scenario_name: str,
    scenario_element: dict[str, Any],
    run_meta_excerpt: str | None,
) -> str:
    payload = {
        "feature": feature_name,
        "scenario": scenario_name,
        "scenario_element": scenario_element,
    }
    raw = json.dumps(payload, ensure_ascii=False, indent=2)
    if run_meta_excerpt and run_meta_excerpt.strip():
        raw = raw + "\n\n--- run_meta (stdout/stderr excerpt) ---\n" + run_meta_excerpt.strip()
    encoded = raw.encode("utf-8")
    if len(encoded) <= _MAX_ATTACHMENT_BYTES:
        return raw
    head = encoded[: _MAX_ATTACHMENT_BYTES - 200].decode("utf-8", errors="ignore")
    return head + "\n\n…(attachment truncated for size)…\n"


def run_meta_log_excerpt(run_meta: dict[str, Any] | None, *, max_chars: int = 16000) -> str | None:
    if not run_meta or not isinstance(run_meta, dict):
        return None
    parts: list[str] = []
    for key in ("stdout", "stderr"):
        val = run_meta.get(key)
        if isinstance(val, str) and val.strip():
            parts.append(f"=== {key} ===\n{_truncate(val.strip(), max_chars // 2)}")
    if not parts:
        return None
    return _truncate("\n\n".join(parts), max_chars)

"""Append staged preview scenarios into existing Behave feature files under a story workspace."""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any

from app.artifacts import sanitize_for_persist
from app.session_workspace import story_dir, touch_session

logger = logging.getLogger(__name__)

_SCENARIO_LINE = re.compile(r"^(?P<indent>\s*)Scenario(?:\s+Outline)?:\s*(?P<title>.+?)\s*$")


def _scenario_titles_from_text(text: str) -> set[str]:
    titles: set[str] = set()
    for line in text.splitlines():
        m = _SCENARIO_LINE.match(line)
        if m:
            titles.add(m.group("title").strip().lower())
    return titles


def extract_scenario_blocks(gherkin: str) -> list[str]:
    """Split a .feature body into blocks starting at each Scenario / Scenario Outline line."""
    lines = gherkin.splitlines()
    blocks: list[str] = []
    current: list[str] = []
    for line in lines:
        if _SCENARIO_LINE.match(line):
            if current:
                blocks.append("\n".join(current).rstrip() + "\n")
            current = [line]
        elif current:
            current.append(line)
    if current:
        blocks.append("\n".join(current).rstrip() + "\n")
    return blocks


def _rename_block_if_title_conflict(block: str, used: set[str]) -> str:
    lines_list = block.splitlines()
    if not lines_list:
        return block
    m = _SCENARIO_LINE.match(lines_list[0])
    if not m:
        return block
    title = m.group("title").strip()
    indent = m.group("indent") or "  "
    new_title = title
    k = new_title.lower()
    n = 1
    while k in used:
        n += 1
        new_title = f"{title} ({n})"
        k = new_title.lower()
    used.add(k)
    first_line = f"{indent}Scenario: {new_title}"
    rest = lines_list[1:]
    return first_line + ("\n" + "\n".join(rest) if rest else "") + "\n"


def append_preview_files_to_story_workspace(
    *,
    session_id: str,
    story_id: str,
    files: list[dict[str, Any]],
) -> tuple[list[str], list[dict[str, str]]]:
    """
    Merge preview Gherkin into the story directory.

    When at least one non-preview .feature exists, append scenario blocks to the first
    such file (sorted by name). Otherwise write sanitized preview file(s) as new features
    (no destructive clear).

    Returns (absolute paths written/touched, snapshot list of {fileName, content} for all
    non-preview .feature files under the story for BFF/UI refresh).
    """
    if not files:
        return [], _snapshot_story_features(session_id, story_id)

    dest = story_dir(session_id, story_id)
    dest.mkdir(parents=True, exist_ok=True)

    existing = sorted(
        p
        for p in dest.glob("*.feature")
        if p.is_file() and not p.name.lower().startswith("qa_staged_preview_")
    )

    rel_written: list[str] = []

    if not existing:
        for i, entry in enumerate(files):
            if not isinstance(entry, dict):
                continue
            raw = entry.get("content")
            content = raw if isinstance(raw, str) else str(raw or "")
            name = f"qa_staged_applied_{i + 1}.feature" if i else "qa_staged_applied.feature"
            target = dest / name
            fixed, fix_msgs, err_msgs = sanitize_for_persist(content)
            if err_msgs:
                raise ValueError("Gherkin validation failed for staged apply: " + "; ".join(err_msgs[:10]))
            if fix_msgs:
                logger.info("gherkin_sanity_applied_staged file=%s fixes=%s", name, fix_msgs)
            target.write_text(fixed, encoding="utf-8")
            rel_written.append(str(target))
        touch_session(session_id)
        return rel_written, _snapshot_story_features(session_id, story_id)

    primary = existing[0]
    base_text = primary.read_text(encoding="utf-8")
    used_titles = _scenario_titles_from_text(base_text)
    appended: list[str] = []

    for entry in files:
        if not isinstance(entry, dict):
            continue
        raw = entry.get("content")
        gherkin = raw if isinstance(raw, str) else str(raw or "")
        for block in extract_scenario_blocks(gherkin):
            if not block.strip():
                continue
            block_adj = _rename_block_if_title_conflict(block, used_titles)
            appended.append(block_adj.rstrip("\n"))

    if not appended:
        touch_session(session_id)
        return rel_written, _snapshot_story_features(session_id, story_id)

    sep = "\n" if base_text.endswith("\n") else "\n\n"
    merged = base_text.rstrip() + sep + "\n".join(appended) + "\n"
    fixed, fix_msgs, err_msgs = sanitize_for_persist(merged)
    if err_msgs:
        raise ValueError("Gherkin validation failed after append: " + "; ".join(err_msgs[:10]))
    if fix_msgs:
        logger.info("gherkin_sanity_applied_after_append file=%s fixes=%s", primary.name, fix_msgs)
    primary.write_text(fixed, encoding="utf-8")
    rel_written.append(str(primary))
    touch_session(session_id)
    return rel_written, _snapshot_story_features(session_id, story_id)


def _snapshot_story_features(session_id: str, story_id: str) -> list[dict[str, str]]:
    """Return {fileName, content} for each non-preview .feature under the story."""
    dest = story_dir(session_id, story_id)
    if not dest.exists():
        return []
    out: list[dict[str, str]] = []
    for p in sorted(dest.glob("*.feature")):
        if not p.is_file() or p.name.lower().startswith("qa_staged_preview_"):
            continue
        out.append({"fileName": p.name, "content": p.read_text(encoding="utf-8")})
    return out

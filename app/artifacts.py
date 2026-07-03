from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any

from app.config import get_settings
from app.gherkin_feature_sanity import sanitize_for_persist
from app.session_workspace import story_dir, touch_session

logger = logging.getLogger(__name__)


def _workspace_root() -> Path:
    return Path(get_settings().WORKSPACE_ROOT).resolve()


def safe_resolve_under_workspace(relative_path: str, workspace: Path) -> Path:
    """Resolve a repo-relative path under WORKSPACE_ROOT; reject traversal."""
    if not relative_path or relative_path.strip() == "":
        raise ValueError("empty path")
    p = (workspace / relative_path).resolve()
    try:
        p.relative_to(workspace)
    except ValueError as exc:
        raise ValueError(f"path escapes workspace: {relative_path!r}") from exc
    return p


def clear_story_feature_files(session_id: str, story_id: str) -> int:
    """Remove existing *.feature under the story directory (legacy parity)."""
    features_dir = story_dir(session_id, story_id)
    if not features_dir.exists():
        return 0
    deleted = 0
    for existing_file in features_dir.rglob("*.feature"):
        if existing_file.is_file():
            existing_file.unlink()
            deleted += 1
    if deleted:
        logger.info("cleared_existing_feature_files deleted=%s path=%s", deleted, features_dir)
    return deleted


def persist_feature_files_from_output(
    *,
    session_id: str,
    story_id: str,
    files: list[dict[str, Any]] | None,
) -> list[str]:
    """
    Write superagent `result.output.files` under the canonical per-story path:
    `behave/features/{sanitized_session}/{sanitized_story}/*.feature`.

    Paths in the superagent output often repeat session/story from the *agent's* state;
    those may not match the BFF request. We always use the request `session_id` and
    `story_id` so that Behave (which runs on `behave/features/<session>/`... ) finds
    the files. Basenames and ordering come from the returned `path` entries; collisions
    get a numeric suffix.
    """
    if not files:
        return []

    workspace = _workspace_root()
    workspace.mkdir(parents=True, exist_ok=True)

    clear_story_feature_files(session_id, story_id)
    dest = story_dir(session_id, story_id)
    dest.mkdir(parents=True, exist_ok=True)

    written: list[str] = []
    used: set[str] = set()
    for i, entry in enumerate(files):
        content = entry.get("content")
        if content is None:
            content = ""
        if not isinstance(content, str):
            content = str(content)
        rel_path = entry.get("path")
        base = os.path.basename(rel_path) if isinstance(rel_path, str) and rel_path.strip() else ""
        if not base:
            base = f"feature_{i + 1}.feature"
        if not base.lower().endswith(".feature"):
            base = f"{Path(base).stem}.feature"
        name = base
        stem = Path(name).stem
        n = 0
        while name in used:
            n += 1
            name = f"{stem}_{n}.feature"
        used.add(name)

        fixed_text, fix_msgs, err_msgs = sanitize_for_persist(content)
        if err_msgs:
            raise ValueError(
                f"Gherkin validation failed for {name!r}: " + "; ".join(err_msgs[:10])
            )
        if fix_msgs:
            logger.info("gherkin_sanity_applied file=%s fixes=%s", name, fix_msgs)

        target = dest / name
        target.write_text(fixed_text, encoding="utf-8")
        rel_out = str(target.resolve().relative_to(workspace.resolve())).replace(os.sep, "/")
        written.append(rel_out)
        logger.info("feature_file_written path=%s", target)

    touch_session(session_id)
    return written

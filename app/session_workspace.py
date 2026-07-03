from __future__ import annotations

import json
import re
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import logging

from app.config import get_settings


METADATA_FILENAME = "session_metadata.json"
logger = logging.getLogger(__name__)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    candidate = value.strip()
    if candidate.endswith("Z"):
        candidate = candidate[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(candidate)
    except ValueError:
        return None


def _sanitize_segment(value: str, fallback: str) -> str:
    sanitized = re.sub(r"[^A-Za-z0-9._-]+", "_", (value or "").strip())
    sanitized = sanitized.strip("._-")
    return sanitized or fallback


def features_root_dir() -> Path:
    settings = get_settings()
    return Path(settings.WORKSPACE_ROOT).resolve() / "behave" / "features"


def reports_root_dir() -> Path:
    settings = get_settings()
    return Path(settings.WORKSPACE_ROOT).resolve() / "behave" / "reports"


def session_dir(session_id: str) -> Path:
    safe_session_id = _sanitize_segment(session_id, "session")
    return features_root_dir() / safe_session_id


def story_dir(session_id: str, story_id: str) -> Path:
    safe_story = _sanitize_segment(story_id, "story")
    return session_dir(session_id) / safe_story


def session_reports_dir(session_id: str) -> Path:
    safe_session_id = _sanitize_segment(session_id, "session")
    return reports_root_dir() / safe_session_id


def metadata_path(session_id: str) -> Path:
    return session_dir(session_id) / METADATA_FILENAME


def _read_metadata(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _write_metadata(path: Path, payload: dict[str, Any]) -> dict[str, Any]:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return payload


def ensure_session(session_id: str) -> dict[str, Any]:
    path = metadata_path(session_id)
    existing = _read_metadata(path)
    now = _iso(_utcnow())
    is_new_session = not bool(existing)

    created_at = existing.get("created_at") or now
    payload = {
        "session_id": session_id,
        "created_at": created_at,
        "last_modified_at": existing.get("last_modified_at") or now,
        "is_finalized": bool(existing.get("is_finalized", False)),
    }
    written = _write_metadata(path, payload)
    if is_new_session:
        logger.info(
            "session_started session=%s path=%s created_at=%s",
            session_id,
            path,
            written.get("created_at"),
        )
    return written


def touch_session(session_id: str) -> dict[str, Any]:
    existing = ensure_session(session_id)
    existing["last_modified_at"] = _iso(_utcnow())
    return _write_metadata(metadata_path(session_id), existing)


def mark_session_finalized(session_id: str) -> dict[str, Any]:
    existing = ensure_session(session_id)
    existing["is_finalized"] = True
    existing["last_modified_at"] = _iso(_utcnow())
    return _write_metadata(metadata_path(session_id), existing)


def clear_story_workspace_tree(session_id: str, story_id: str) -> None:
    """Remove behave/features/<session>/<story>/ entirely (one story only; keeps sibling stories)."""
    root = story_dir(session_id, story_id)
    if root.exists() and root.is_dir():
        shutil.rmtree(root, ignore_errors=True)


def delete_session(session_id: str) -> None:
    feature_root = session_dir(session_id)
    feature_deleted = False
    if feature_root.exists() and feature_root.is_dir():
        shutil.rmtree(feature_root, ignore_errors=True)
        feature_deleted = True

    report_root = session_reports_dir(session_id)
    reports_deleted = False
    if report_root.exists() and report_root.is_dir():
        shutil.rmtree(report_root, ignore_errors=True)
        reports_deleted = True

    if feature_deleted or reports_deleted:
        logger.info(
            "session_deleted session=%s feature_dir=%s reports_dir=%s feat=%s rep=%s reason=%s",
            session_id,
            feature_root,
            report_root,
            feature_deleted,
            reports_deleted,
            "explicit_delete",
        )


def clear_session_workspace(session_id: str) -> None:
    """Clear feature files and reports for a session before a new generation run.
    Preserves session metadata (session_metadata.json)."""
    feature_root = session_dir(session_id)
    report_root = session_reports_dir(session_id)
    story_dirs_removed = 0
    reports_removed = False

    if feature_root.exists() and feature_root.is_dir():
        for child in feature_root.iterdir():
            if child.is_dir():
                shutil.rmtree(child, ignore_errors=True)
                story_dirs_removed += 1
            elif child.name != METADATA_FILENAME:
                try:
                    child.unlink()
                except OSError:
                    pass

    if report_root.exists() and report_root.is_dir():
        shutil.rmtree(report_root, ignore_errors=True)
        reports_removed = True

    if story_dirs_removed > 0 or reports_removed:
        logger.info(
            "session_workspace_cleared session=%s feature_dir=%s reports_dir=%s stories=%s rep=%s",
            session_id,
            feature_root,
            report_root,
            story_dirs_removed,
            reports_removed,
        )


def resolve_story_id(story_id: str | None, jira_issue_key: str | None, fallback: str) -> str:
    source = (story_id or jira_issue_key or fallback or "story").strip()
    return _sanitize_segment(source, "story")


def _is_stale(metadata: dict[str, Any], ttl_delta: timedelta) -> bool:
    if metadata.get("is_finalized") is True:
        return False
    reference_time = _parse_iso(metadata.get("last_modified_at")) or _parse_iso(metadata.get("created_at"))
    if reference_time is None:
        return False
    return reference_time <= (_utcnow() - ttl_delta)


def cleanup_stale_sessions() -> dict[str, int]:
    settings = get_settings()
    ttl_minutes = (
        settings.SESSION_TTL_MINUTES
        if settings.SESSION_TTL_MINUTES is not None
        else int(settings.SESSION_TTL_HOURS) * 60
    )
    ttl_minutes = max(1, int(ttl_minutes))
    root = features_root_dir()
    root.mkdir(parents=True, exist_ok=True)
    reports_root = reports_root_dir()
    reports_root.mkdir(parents=True, exist_ok=True)

    scanned = 0
    deleted = 0
    skipped = 0

    for child in root.iterdir():
        if not child.is_dir():
            continue
        scanned += 1
        metadata = _read_metadata(child / METADATA_FILENAME)
        if not metadata:
            skipped += 1
            continue
        if _is_stale(metadata, timedelta(minutes=ttl_minutes)):
            shutil.rmtree(child, ignore_errors=True)
            report_child = reports_root / child.name
            report_deleted = False
            if report_child.exists() and report_child.is_dir():
                shutil.rmtree(report_child, ignore_errors=True)
                report_deleted = True
            logger.info(
                "session_deleted session=%s feature_dir=%s reports_dir=%s feat=%s rep=%s reason=stale_ttl ttl=%s",
                child.name,
                child,
                report_child,
                True,
                report_deleted,
                ttl_minutes,
            )
            deleted += 1
        else:
            skipped += 1

    # Remove report sessions that no longer have a corresponding feature session.
    for report_child in reports_root.iterdir():
        if not report_child.is_dir():
            continue
        paired_feature_dir = root / report_child.name
        if not paired_feature_dir.exists():
            shutil.rmtree(report_child, ignore_errors=True)
            logger.info(
                "session_deleted session=%s feature_dir=%s reports_dir=%s feat=%s rep=%s reason=orphan_reports",
                report_child.name,
                paired_feature_dir,
                report_child,
                False,
                True,
            )

    logger.info(
        "session_cleanup_complete scanned=%s deleted=%s skipped=%s ttl=%s",
        scanned,
        deleted,
        skipped,
        ttl_minutes,
    )

    return {"scanned": scanned, "deleted": deleted, "skipped": skipped}

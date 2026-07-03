from __future__ import annotations

import logging
import os
import tempfile
import zipfile

from fastapi import APIRouter, BackgroundTasks, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.gherkin_feature_sanity import sanitize_for_persist
from app.session_workspace import cleanup_stale_sessions, resolve_story_id, story_dir, touch_session

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/features", tags=["features"])


class FeatureFilePutBody(BaseModel):
    session_id: str = Field(..., min_length=1)
    story_id: str = Field(..., min_length=1)
    file_name: str = Field(..., min_length=1)
    content: str = Field(default="")
    jira_key: str | None = Field(
        default=None,
        description="When set, sync workspace *.feature files to jira_feature_source after write.",
    )


@router.get("/download/all")
def download_all_features(
    background_tasks: BackgroundTasks,
    session_id: str,
    story_id: str | None = None,
) -> FileResponse:
    if not session_id:
        raise HTTPException(status_code=400, detail="session_id is required")
    resolved = resolve_story_id(story_id, None, "story")
    features_dir = story_dir(session_id, resolved)
    feature_files = list(features_dir.rglob("*.feature"))
    if not feature_files:
        logger.error("No feature files in %s", features_dir)
        raise HTTPException(status_code=404, detail="No feature files found")
    with tempfile.NamedTemporaryFile(delete=False, suffix=".zip") as tmp_zip:
        with zipfile.ZipFile(tmp_zip.name, "w") as zipf:
            for f in feature_files:
                zipf.write(f, arcname=f.name)
        tmp_zip.flush()
    zip_path = tmp_zip.name

    def cleanup() -> None:
        try:
            os.remove(zip_path)
        except OSError as e:
            logger.warning("temp_zip_delete_failed path=%s err=%s", zip_path, e)

    background_tasks.add_task(cleanup)
    background_tasks.add_task(cleanup_stale_sessions)
    return FileResponse(zip_path, media_type="application/zip", filename="features.zip")


@router.put("/file")
def put_feature_file(
    background_tasks: BackgroundTasks,
    body: FeatureFilePutBody,
) -> dict[str, str | bool]:
    """
    Write or overwrite a single .feature file under behave/features/<session>/<story>/.
    Content is validated with the same sanitizer used for orchestration output.
    """
    session_id = (body.session_id or "").strip()
    story_raw = (body.story_id or "").strip()
    if not session_id:
        raise HTTPException(status_code=400, detail="session_id is required")
    if not story_raw:
        raise HTTPException(status_code=400, detail="story_id is required")

    base = os.path.basename((body.file_name or "").strip())
    if not base or base != (body.file_name or "").strip():
        raise HTTPException(status_code=400, detail="file_name must be a basename only (no path segments)")
    if not base.lower().endswith(".feature"):
        raise HTTPException(status_code=400, detail="file_name must end with .feature")

    resolved_story = resolve_story_id(story_raw, None, "story")
    fixed_text, fix_msgs, err_msgs = sanitize_for_persist(body.content or "")
    if err_msgs:
        raise HTTPException(
            status_code=400,
            detail="Gherkin validation failed: " + "; ".join(err_msgs[:20]),
        )

    dest_dir = story_dir(session_id, resolved_story)
    dest_dir.mkdir(parents=True, exist_ok=True)
    target = dest_dir / base
    target.write_text(fixed_text, encoding="utf-8")
    touch_session(session_id)
    logger.info("feature_file_put path=%s fixes=%s", target, fix_msgs)

    db_synced = False
    jk = (body.jira_key or "").strip()
    if jk:
        try:
            from app.db import persist_jira_feature_files_from_disk

            n = persist_jira_feature_files_from_disk(session_id, resolved_story, jk)
            db_synced = n > 0
        except Exception as exc:
            logger.warning(
                "feature_file_put_jira_sync_failed session=%s story=%s jira_key=%s err=%s",
                session_id,
                resolved_story,
                jk,
                exc,
            )

    background_tasks.add_task(cleanup_stale_sessions)

    return {
        "ok": True,
        "path": str(target),
        "content": fixed_text,
        "db_synced": db_synced,
    }

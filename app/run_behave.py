from __future__ import annotations

import asyncio
import json
import logging
import os
import subprocess
import sys
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator, Literal

from app.config import get_settings
from app.session_workspace import session_dir, session_reports_dir, story_dir, touch_session
from app.sut_url_resolver import normalize_sut_url, resolve_execution_base_for_sut

logger = logging.getLogger(__name__)

# Windows / broken-Python installs sometimes print this to stderr before Behave runs.
_STDERR_PYTHON_PREFIX_NOISE = "Could not find platform independent libraries"


@dataclass(frozen=True)
class BehaveRunContext:
    command: list[str]
    cwd: str
    env: dict[str, str]
    run_id: str
    started: datetime
    reports_dir: Path
    report_json_path: str
    junit_dir: str
    log_path: str
    session_id: str
    api_base_url: str
    sut_url: str
    meta: dict[str, Any]


def build_behave_run_context(
    *,
    api_base_url: str,
    session_id: str,
    meta: dict[str, Any],
    story_scope_ids: list[str] | None = None,
    scenario_name_filters: list[str] | None = None,
) -> BehaveRunContext:
    if not (api_base_url or "").strip():
        raise ValueError("api_base_url is required")
    sut_url = normalize_sut_url(api_base_url)
    execution_base_url = resolve_execution_base_for_sut(sut_url, verify_ssl=False)
    s = get_settings()
    if not (session_id or "").strip():
        raise ValueError("session_id is required")
    now = datetime.now(timezone.utc)
    run_id = f"{now.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}"

    work_root = Path(s.WORKSPACE_ROOT).resolve()
    log_dir = s.LOG_DIR.strip() if s.LOG_DIR else str(work_root / "logs")
    Path(log_dir).mkdir(parents=True, exist_ok=True)

    touch_session(session_id)
    reports_dir = session_reports_dir(session_id)
    reports_dir.mkdir(parents=True, exist_ok=True)
    report_json_path = str(reports_dir / "report.json")
    junit_dir = str(reports_dir / "junit")
    Path(junit_dir).mkdir(parents=True, exist_ok=True)

    behave_root = work_root / "behave"
    behave_root.mkdir(parents=True, exist_ok=True)

    raw_scope = [str(x).strip() for x in (story_scope_ids or []) if str(x).strip()]
    seen_scope: set[str] = set()
    deduped_scope: list[str] = []
    for scope_key in raw_scope:
        if scope_key not in seen_scope:
            seen_scope.add(scope_key)
            deduped_scope.append(scope_key)

    feature_rel_paths: list[str] = []
    if deduped_scope:
        missing_features: list[str] = []
        for sid in deduped_scope:
            one_story = story_dir(session_id, sid)
            one_story.mkdir(parents=True, exist_ok=True)
            if not list(one_story.rglob("*.feature")):
                missing_features.append(sid)
                continue
            try:
                feature_rel_paths.append(one_story.resolve().relative_to(behave_root.resolve()).as_posix())
            except ValueError as exc:
                raise ValueError(
                    f"Story feature root {one_story} is not under {behave_root}. "
                    f"Check WORKSPACE_ROOT and behave/features layout."
                ) from exc
        if missing_features:
            raise ValueError(
                f"No .feature files for stor{'y' if len(missing_features) == 1 else 'ies'} "
                f"{', '.join(missing_features)} under session {session_dir(session_id)}. "
                f"Generate tests for those stories first."
            )
        if not feature_rel_paths:
            raise ValueError(
                f"No runnable story folders after filtering for session {session_dir(session_id)}."
            )
    else:
        features_scope = session_dir(session_id)
        features_scope.mkdir(parents=True, exist_ok=True)
        feature_globs = list(features_scope.rglob("*.feature"))
        if not feature_globs:
            raise ValueError(
                f"No .feature files under the Behave feature root {features_scope}. "
                f"Generate tests for this session first. "
                f"WORKSPACE_ROOT is {work_root} — BFF and superagent must use the same workspace."
            )
        try:
            features_rel = features_scope.resolve().relative_to(behave_root.resolve())
        except ValueError as exc:
            raise ValueError(
                f"Feature root {features_scope} is not under {behave_root}. "
                f"Check WORKSPACE_ROOT and behave/features layout."
            ) from exc
        feature_rel_paths = [features_rel.as_posix()]
    raw_name_filters = [str(x).strip() for x in (scenario_name_filters or []) if str(x).strip()]
    seen_filters: set[str] = set()
    deduped_name_filters: list[str] = []
    for nm in raw_name_filters:
        key = nm.casefold()
        if key in seen_filters:
            continue
        seen_filters.add(key)
        deduped_name_filters.append(nm)
    env = os.environ.copy()
    env["API_BASE_URL"] = execution_base_url
    env["SUT_URL"] = sut_url
    env["QA_PAYLOAD_LOG"] = str(Path(log_dir) / f"payloads_{run_id}.log")

    # Order matters: each ``-o`` applies to the *previous* ``-f``. Put ``json.pretty`` + outfile
    # before ``plain`` so ``report.json`` is valid JSON; ``plain`` stays on stdout for streaming.
    command = [
        sys.executable,
        "-u",
        "-m",
        "behave",
        *feature_rel_paths,
        *[part for name in deduped_name_filters for part in ("-n", name)],
        "-f",
        "json.pretty",
        "-o",
        report_json_path,
        "-f",
        "plain",
        "--no-capture",
    ]
    log_path = str(Path(log_dir) / f"run_{run_id}.log")
    return BehaveRunContext(
        command=command,
        cwd=str(behave_root),
        env=env,
        run_id=run_id,
        started=now,
        reports_dir=reports_dir,
        report_json_path=report_json_path,
        junit_dir=junit_dir,
        log_path=log_path,
        session_id=session_id,
        api_base_url=execution_base_url,
        sut_url=sut_url,
        meta=meta,
    )


def _finalize_run_meta(
    ctx: BehaveRunContext,
    *,
    returncode: int,
    stdout: str,
    stderr: str,
    finished: datetime,
) -> dict[str, Any]:
    duration_ms = int((finished - ctx.started).total_seconds() * 1000)
    run_meta: dict[str, Any] = {
        "run_id": ctx.run_id,
        "api_base_url": ctx.api_base_url,
        "sut_url": ctx.sut_url,
        "request_id": ctx.meta.get("request_id"),
        "task_id": ctx.meta.get("task_id"),
        "thread_id": ctx.meta.get("thread_id"),
        "session_id": ctx.session_id,
        "story_id": ctx.meta.get("story_id"),
        "started_at": ctx.started.isoformat().replace("+00:00", "Z"),
        "finished_at": finished.isoformat().replace("+00:00", "Z"),
        "duration_ms": duration_ms,
        "returncode": returncode,
        "stdout": stdout,
        "stderr": stderr,
        "report_json_path": ctx.report_json_path,
        "junit_dir": ctx.junit_dir,
        "log_path": ctx.log_path,
    }
    (ctx.reports_dir / "run_meta.json").write_text(
        json.dumps(run_meta, ensure_ascii=True, indent=2), encoding="utf-8"
    )
    logger.info(
        "behave_finished returncode=%s session=%s duration_ms=%s",
        returncode,
        ctx.session_id,
        duration_ms,
    )
    return run_meta


def run_behave_in_session(
    *,
    api_base_url: str,
    session_id: str,
    meta: dict[str, Any],
    story_scope_ids: list[str] | None = None,
    scenario_name_filters: list[str] | None = None,
) -> dict[str, Any]:
    ctx = build_behave_run_context(
        api_base_url=api_base_url,
        session_id=session_id,
        meta=meta,
        story_scope_ids=story_scope_ids,
        scenario_name_filters=scenario_name_filters,
    )
    result = subprocess.run(
        ctx.command,
        capture_output=True,
        text=True,
        env=ctx.env,
        cwd=ctx.cwd,
    )
    finished = datetime.now(timezone.utc)
    return _finalize_run_meta(
        ctx,
        returncode=int(result.returncode),
        stdout=str(result.stdout or ""),
        stderr=str(result.stderr or ""),
        finished=finished,
    )


StreamEvent = tuple[Literal["line"], str, str] | tuple[Literal["result"], dict[str, Any]]


async def async_stream_behave_in_session(
    *,
    api_base_url: str,
    session_id: str,
    meta: dict[str, Any],
    story_scope_ids: list[str] | None = None,
    scenario_name_filters: list[str] | None = None,
) -> AsyncIterator[StreamEvent]:
    """
    Run Behave and yield stdout/stderr lines as they arrive, then a single ``result`` event
    with the same ``run_meta`` shape as ``run_behave_in_session``.
    """
    ctx = build_behave_run_context(
        api_base_url=api_base_url,
        session_id=session_id,
        meta=meta,
        story_scope_ids=story_scope_ids,
        scenario_name_filters=scenario_name_filters,
    )
    proc = await asyncio.create_subprocess_exec(
        *ctx.command,
        cwd=ctx.cwd,
        env=ctx.env,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout_parts: list[str] = []
    stderr_parts: list[str] = []
    q: asyncio.Queue[tuple[str, str] | None] = asyncio.Queue()

    async def pump(reader: asyncio.StreamReader | None, channel: str) -> None:
        if reader is None:
            await q.put(None)
            return
        try:
            while True:
                bline = await reader.readline()
                if not bline:
                    break
                text = bline.decode("utf-8", errors="replace").rstrip("\r\n")
                if channel == "stderr" and _STDERR_PYTHON_PREFIX_NOISE in text:
                    continue
                if channel == "stdout":
                    stdout_parts.append(text + "\n")
                else:
                    stderr_parts.append(text + "\n")
                await q.put((channel, text))
        finally:
            await q.put(None)

    assert proc.stdout is not None and proc.stderr is not None
    t1 = asyncio.create_task(pump(proc.stdout, "stdout"))
    t2 = asyncio.create_task(pump(proc.stderr, "stderr"))
    finished_pumps = 0
    try:
        while finished_pumps < 2:
            item = await q.get()
            if item is None:
                finished_pumps += 1
                continue
            ch, text = item
            yield ("line", ch, text)
    except asyncio.CancelledError:
        if proc.returncode is None:
            try:
                proc.kill()
            except ProcessLookupError:
                pass
        raise
    finally:
        await asyncio.gather(t1, t2, return_exceptions=True)

    rc = int(await proc.wait())
    finished = datetime.now(timezone.utc)
    stdout_full = "".join(stdout_parts)
    stderr_full = "".join(stderr_parts)
    run_meta = _finalize_run_meta(ctx, returncode=rc, stdout=stdout_full, stderr=stderr_full, finished=finished)
    yield ("result", run_meta)

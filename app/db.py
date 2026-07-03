from __future__ import annotations

import contextlib
import hashlib
import json
import os
from datetime import datetime
from typing import Any, Iterable, Mapping, Sequence

import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Json

import logging

from app.config import get_settings
from app.session_workspace import session_reports_dir, story_dir

logger = logging.getLogger(__name__)


class DBError(RuntimeError):
    pass


def _env_first(value: str | None, env_key: str) -> str | None:
    env_val = os.getenv(env_key)
    return env_val if env_val is not None else value


@contextlib.contextmanager
def get_connection():
    """Yield a psycopg connection configured from settings/env.

    Autocommit is disabled; callers are responsible for committing or rolling back.
    """
    settings = get_settings()

    host = _env_first(settings.PG_HOST, "PG_HOST")
    port = _env_first(str(settings.PG_PORT) if settings.PG_PORT else None, "PG_PORT")
    dbname = _env_first(settings.PG_DB, "PG_DB")
    user = _env_first(settings.PG_USER, "PG_USER")
    password = _env_first(settings.PG_PASSWORD, "PG_PASSWORD")
    sslmode = _env_first(settings.PG_SSLMODE, "PG_SSLMODE")
    timeout = settings.PG_CONN_TIMEOUT or 10

    if not (host and dbname and user):
        raise DBError("PG_HOST, PG_DB, and PG_USER must be set")

    conn_kwargs: dict[str, Any] = {
        "host": host,
        "dbname": dbname,
        "user": user,
        "connect_timeout": timeout,
        "row_factory": dict_row,
    }
    if port:
        try:
            conn_kwargs["port"] = int(port)
        except ValueError as exc:
            raise DBError("PG_PORT must be an integer") from exc
    if password:
        conn_kwargs["password"] = password
    if sslmode:
        conn_kwargs["sslmode"] = sslmode

    conn = None
    try:
        conn = psycopg.connect(**conn_kwargs)
        with conn.cursor() as cur:
            # Bare connection before search_path — used only to detect existing tables.
            from app.db_schema import resolve_search_path_schema

            schema = resolve_search_path_schema(conn)
            cur.execute(sql.SQL("SET search_path TO {}").format(sql.Identifier(schema)))
        yield conn
        conn.commit()
    except Exception as exc:
        if conn is not None:
            conn.rollback()
        logger.error("db_connection_error: %s", exc)
        raise
    finally:
        if conn is not None:
            conn.close()


def _clean_payload(value: Any) -> Any:
    """Recursively drop None and empty dict/list values to stabilize hashing."""
    if isinstance(value, dict):
        cleaned = {
            k: _clean_payload(v)
            for k, v in value.items()
            if v is not None and v != {} and v != []
        }
        return cleaned
    if isinstance(value, list):
        return [
            _clean_payload(v)
            for v in value
            if v is not None and v != {} and v != []
        ]
    return value


def compute_intent_hash(endpoint: str, name: str, payloads: Any) -> str:
    cleaned = _clean_payload(payloads)
    payload_json = json.dumps(cleaned, sort_keys=True, separators=(",", ":"))
    canonical = f"{endpoint}\n{name}\n{payload_json}"
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _execute(conn, sql: str, params: Mapping[str, Any]) -> Mapping[str, Any]:
    logger.info("db_query_start sql=%s", sql)
    with conn.cursor() as cur:
        cur.execute(sql, params)
        row = cur.fetchone()
    logger.info("db_query_success")
    return row or {}


def _query_all(conn, sql: str, params: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    logger.info("db_query_start sql=%s", sql)
    with conn.cursor() as cur:
        cur.execute(sql, params)
        rows = cur.fetchall() or []
    logger.info("db_query_success")
    return rows


def _to_iso(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


def _normalize_status(status: str | None) -> str:
    if not status:
        return "Pending"
    lowered = status.strip().lower()
    if lowered in {"passed", "pass", "ok", "success", "completed"}:
        return "Passed"
    if lowered in {"failed", "fail", "error"}:
        return "Failed"
    if lowered in {"blocked"}:
        return "Blocked"
    return "Pending"


def _execution_uid_matches_run(execution_uid: str, run_id: str | None) -> bool:
    """Check if execution_uid matches run_id (exact or story-scoped run_id::story_id)."""
    if not run_id:
        return False
    if execution_uid == run_id:
        return True
    if execution_uid.startswith(run_id + "::"):
        return True
    return False


def _build_dashboard_from_report(report: list) -> dict[str, Any]:
    """Build dashboard payload from a Behave JSON report."""
    feature_agg: dict[str, dict[str, int]] = {}
    total_steps = 0
    total_scenarios = 0
    passed = 0
    failed = 0
    pending = 0

    for feature in report if isinstance(report, list) else []:
        feature_name = str(feature.get("name") or "Unknown Feature")
        feature_agg.setdefault(feature_name, {"passed": 0, "failed": 0, "pending": 0})
        elements = feature.get("elements", []) or []
        for scenario in elements:
            status = scenario.get("status")
            if not status:
                steps = scenario.get("steps", []) or []
                if steps:
                    status = (steps[-1].get("result") or {}).get("status")
            lowered = str(status or "").lower()
            if lowered == "passed":
                feature_agg[feature_name]["passed"] += 1
                passed += 1
            elif lowered == "failed":
                feature_agg[feature_name]["failed"] += 1
                failed += 1
            else:
                feature_agg[feature_name]["pending"] += 1
                pending += 1

            total_scenarios += 1
            total_steps += len(scenario.get("steps", []) or [])

    total_tests = total_scenarios
    success_rate = int(round((passed / total_tests) * 100)) if total_tests else 0

    return {
        "cards": {
            "total_tests": total_tests,
            "test_scenarios": total_scenarios,
            "test_steps": total_steps,
            "success_rate": success_rate,
            "passed": passed,
            "failed": failed,
            "pending": pending,
        },
        "chart_data": [
            {
                "name": name,
                "passed": counts["passed"],
                "failed": counts["failed"],
                "pending": counts["pending"],
            }
            for name, counts in feature_agg.items()
        ],
        "test_case_status_data": [
            {"status": "Passed", "value": passed},
            {"status": "Failed", "value": failed},
            {"status": "Pending", "value": pending},
        ],
    }


def _workspace_dashboard_if_latest(execution_uid: str, session_id: str | None = None) -> dict[str, Any] | None:
    """Build dashboard from workspace report, restricted to the execution's session.

    When session_id is present, only checks that session's reports dir. Avoids
    cross-session data. When session_id is absent (legacy rows), returns None.
    """
    if not session_id:
        return None

    candidate_dir = session_reports_dir(session_id)
    if not candidate_dir.exists():
        return None

    run_meta_path = candidate_dir / "run_meta.json"
    report_path = candidate_dir / "report.json"
    if not run_meta_path.exists() or not report_path.exists():
        return None
    try:
        run_meta = json.loads(run_meta_path.read_text(encoding="utf-8"))
        run_id = run_meta.get("run_id")
        if not _execution_uid_matches_run(execution_uid, run_id):
            return None
        report = json.loads(report_path.read_text(encoding="utf-8"))
        return _build_dashboard_from_report(report)
    except Exception:
        return None


def list_dashboard_executions(start_at: str | None = None) -> list[dict[str, Any]]:
    from app.db_schema import ensure_dashboard_schema

    ensure_dashboard_schema()
    sql = """
    SELECT
        tes.execution_uid,
        jd.key AS jira_issue_key,
        tes.started_at,
        tes.finished_at,
        tes.created_at,
        tes.updated_at,
        (
            SELECT CASE
                WHEN NOT EXISTS (
                    SELECT 1 FROM test_case tc2 WHERE tc2.execution_uid = tes.execution_uid
                ) THEN NULL
                WHEN EXISTS (
                    SELECT 1 FROM test_case tc2
                    WHERE tc2.execution_uid = tes.execution_uid
                      AND lower(COALESCE(tc2.status, '')) = 'failed'
                ) THEN 'failed'
                WHEN NOT EXISTS (
                    SELECT 1 FROM test_case tc2
                    WHERE tc2.execution_uid = tes.execution_uid
                      AND lower(COALESCE(tc2.status, '')) <> 'passed'
                ) THEN 'passed'
                ELSE 'working'
            END
        ) AS status
    FROM test_execution_set tes
    LEFT JOIN jira_details jd
        ON jd.oid = tes.jira_details_id
    WHERE (
        %(start_at)s::timestamptz IS NULL
        OR COALESCE(tes.finished_at, tes.started_at, tes.updated_at, tes.created_at) >= %(start_at)s::timestamptz
    )
    ORDER BY COALESCE(tes.finished_at, tes.started_at, tes.updated_at, tes.created_at) DESC NULLS LAST;
    """
    with get_connection() as conn:
        rows = _query_all(conn, sql, {"start_at": start_at})

    seen: set[str] = set()
    items: list[dict[str, Any]] = []
    for row in rows:
        execution_uid = str(row.get("execution_uid") or "")
        if not execution_uid or execution_uid in seen:
            continue
        seen.add(execution_uid)
        items.append(
            {
                "execution_uid": execution_uid,
                "jira_issue_key": row.get("jira_issue_key"),
                "status": row.get("status"),
                "started_at": _to_iso(row.get("started_at")),
                "finished_at": _to_iso(row.get("finished_at")),
            }
        )
    return items


def list_project_dashboard_metrics(project_keys: Sequence[str] | None = None) -> list[dict[str, Any]]:
    """Roll up dashboard fields by Jira **project** key (prefix of ``jira_details.key`` before the first ``-``).

    v1 semantics (see FRONTEND_API.md):

    - **tests_generated** — ``COUNT(DISTINCT test_case.intent_hash)`` for all rows whose execution is tied
      to a story key in that project.
    - **pass_rate_pct** — ``round(100 * passed / total)`` on test cases for the **latest** execution in that
      project only (latest by ``COALESCE(finished_at, started_at, updated_at, created_at)``).
    - **last_execution_at** — timestamp of that latest execution.

    If ``project_keys`` is empty or only blanks, returns an empty list (caller should not query unbounded).
    Keys are matched case-insensitively (normalized to upper in SQL).
    """
    norm_keys = [str(k).strip().upper() for k in (project_keys or []) if str(k).strip()]
    if not norm_keys:
        return []

    sql = """
    WITH exec_rows AS (
        SELECT
            tes.execution_uid,
            UPPER(TRIM(SPLIT_PART(jd.key, '-', 1))) AS project_key,
            COALESCE(tes.finished_at, tes.started_at, tes.updated_at, tes.created_at) AS run_at
        FROM test_execution_set tes
        INNER JOIN jira_details jd ON jd.oid = tes.jira_details_id
        WHERE jd.key IS NOT NULL
          AND POSITION('-' IN jd.key) > 0
          AND TRIM(SPLIT_PART(jd.key, '-', 1)) <> ''
          AND UPPER(TRIM(SPLIT_PART(jd.key, '-', 1))) = ANY(%(keys)s::text[])
    ),
    ranked AS (
        SELECT
            execution_uid,
            project_key,
            run_at,
            ROW_NUMBER() OVER (
                PARTITION BY project_key
                ORDER BY run_at DESC NULLS LAST, execution_uid DESC
            ) AS rn
        FROM exec_rows
    ),
    latest AS (
        SELECT execution_uid, project_key, run_at AS last_execution_at
        FROM ranked
        WHERE rn = 1
    ),
    latest_totals AS (
        SELECT
            l.project_key,
            l.last_execution_at,
            COUNT(tc.oid)::int AS total_tests,
            COUNT(*) FILTER (WHERE lower(COALESCE(tc.status, '')) = 'passed')::int AS passed
        FROM latest l
        LEFT JOIN test_case tc ON tc.execution_uid = l.execution_uid
        GROUP BY l.project_key, l.last_execution_at
    ),
    distinct_tests AS (
        SELECT
            UPPER(TRIM(SPLIT_PART(jd.key, '-', 1))) AS project_key,
            COUNT(DISTINCT tc.intent_hash)::int AS tests_generated
        FROM test_case tc
        INNER JOIN test_execution_set tes ON tes.execution_uid = tc.execution_uid
        INNER JOIN jira_details jd ON jd.oid = tes.jira_details_id
        WHERE jd.key IS NOT NULL
          AND POSITION('-' IN jd.key) > 0
          AND TRIM(SPLIT_PART(jd.key, '-', 1)) <> ''
          AND UPPER(TRIM(SPLIT_PART(jd.key, '-', 1))) = ANY(%(keys)s::text[])
        GROUP BY 1
    )
    SELECT
        lt.project_key,
        COALESCE(dt.tests_generated, 0)::int AS tests_generated,
        CASE
            WHEN COALESCE(lt.total_tests, 0) > 0 THEN
                ROUND(100.0 * lt.passed::numeric / NULLIF(lt.total_tests, 0))::int
            ELSE NULL
        END AS pass_rate_pct,
        lt.last_execution_at
    FROM latest_totals lt
    LEFT JOIN distinct_tests dt ON dt.project_key = lt.project_key
    ORDER BY lt.project_key ASC;
    """
    with get_connection() as conn:
        rows = _query_all(conn, sql, {"keys": norm_keys})

    out: list[dict[str, Any]] = []
    for row in rows:
        pk = str(row.get("project_key") or "").strip()
        if not pk:
            continue
        out.append(
            {
                "project_key": pk,
                "tests_generated": int(row.get("tests_generated") or 0),
                "pass_rate_pct": int(row.get("pass_rate_pct"))
                if row.get("pass_rate_pct") is not None
                else None,
                "last_execution_at": _to_iso(row.get("last_execution_at")),
            }
        )
    return out


def list_project_runner_dashboard_metrics(project_keys: Sequence[str] | None = None) -> list[dict[str, Any]]:
    """Roll up dashboard fields by Jira project key and test runner (``test_execution_set`` runner columns).

    - **runner_group** — stable grouping key: ``runner_account_id``, else ``runner_display_name``, else ``UNKNOWN``.
    - **stories_run** — distinct ``jira_details.key`` with at least one execution in that group.
    - **tests_generated** — ``COUNT(DISTINCT test_case.intent_hash)`` for test cases tied to those executions.
    - **pass_rate_pct** — passed / total test cases across all runs in the group (not latest-only).
    - **last_execution_at** / **latest_execution_uid** — from the newest run in the group.
    """
    norm_keys = [str(k).strip().upper() for k in (project_keys or []) if str(k).strip()]
    if not norm_keys:
        return []

    sql = """
    WITH exec_rows AS (
        SELECT
            tes.execution_uid,
            UPPER(TRIM(SPLIT_PART(jd.key, '-', 1))) AS project_key,
            COALESCE(
                NULLIF(TRIM(tes.runner_account_id), ''),
                NULLIF(TRIM(tes.runner_display_name), ''),
                'UNKNOWN'
            ) AS runner_group,
            NULLIF(TRIM(tes.runner_account_id), '') AS runner_account_id,
            NULLIF(TRIM(tes.runner_display_name), '') AS runner_display_name,
            COALESCE(tes.finished_at, tes.started_at, tes.updated_at, tes.created_at) AS run_at,
            jd.key AS story_key
        FROM test_execution_set tes
        INNER JOIN jira_details jd ON jd.oid = tes.jira_details_id
        WHERE jd.key IS NOT NULL
          AND POSITION('-' IN jd.key) > 0
          AND TRIM(SPLIT_PART(jd.key, '-', 1)) <> ''
          AND UPPER(TRIM(SPLIT_PART(jd.key, '-', 1))) = ANY(%(keys)s::text[])
    ),
    exec_agg AS (
        SELECT
            project_key,
            runner_group,
            MAX(runner_account_id) AS runner_account_id,
            MAX(runner_display_name) AS runner_display_name,
            COUNT(DISTINCT story_key)::int AS stories_run,
            COUNT(DISTINCT execution_uid)::int AS executions_run,
            MAX(run_at) AS last_execution_at
        FROM exec_rows
        GROUP BY project_key, runner_group
    ),
    ranked AS (
        SELECT
            project_key,
            runner_group,
            execution_uid,
            run_at,
            ROW_NUMBER() OVER (
                PARTITION BY project_key, runner_group
                ORDER BY run_at DESC NULLS LAST, execution_uid DESC
            ) AS rn
        FROM exec_rows
    ),
    latest AS (
        SELECT project_key, runner_group, execution_uid AS latest_execution_uid
        FROM ranked
        WHERE rn = 1
    ),
    tc_agg AS (
        SELECT
            UPPER(TRIM(SPLIT_PART(jd.key, '-', 1))) AS project_key,
            COALESCE(
                NULLIF(TRIM(tes.runner_account_id), ''),
                NULLIF(TRIM(tes.runner_display_name), ''),
                'UNKNOWN'
            ) AS runner_group,
            COUNT(DISTINCT tc.intent_hash)::int AS tests_generated,
            COUNT(*)::int AS total_tests,
            COUNT(*) FILTER (WHERE lower(COALESCE(tc.status, '')) = 'passed')::int AS passed_tests
        FROM test_case tc
        INNER JOIN test_execution_set tes ON tes.execution_uid = tc.execution_uid
        INNER JOIN jira_details jd ON jd.oid = tes.jira_details_id
        WHERE jd.key IS NOT NULL
          AND POSITION('-' IN jd.key) > 0
          AND TRIM(SPLIT_PART(jd.key, '-', 1)) <> ''
          AND UPPER(TRIM(SPLIT_PART(jd.key, '-', 1))) = ANY(%(keys)s::text[])
        GROUP BY project_key, runner_group
    )
    SELECT
        ea.project_key,
        ea.runner_group,
        ea.runner_account_id,
        ea.runner_display_name,
        ea.stories_run,
        ea.executions_run,
        ea.last_execution_at,
        lu.latest_execution_uid,
        COALESCE(ta.tests_generated, 0)::int AS tests_generated,
        COALESCE(ta.total_tests, 0)::int AS total_tests,
        COALESCE(ta.passed_tests, 0)::int AS passed_tests,
        CASE
            WHEN COALESCE(ta.total_tests, 0) > 0 THEN
                ROUND(100.0 * ta.passed_tests::numeric / NULLIF(ta.total_tests, 0))::int
            ELSE NULL
        END AS pass_rate_pct
    FROM exec_agg ea
    LEFT JOIN latest lu
        ON lu.project_key = ea.project_key AND lu.runner_group = ea.runner_group
    LEFT JOIN tc_agg ta
        ON ta.project_key = ea.project_key AND ta.runner_group = ea.runner_group
    ORDER BY ea.project_key ASC, ea.last_execution_at DESC NULLS LAST, ea.runner_group ASC;
    """
    with get_connection() as conn:
        rows = _query_all(conn, sql, {"keys": norm_keys})

    out: list[dict[str, Any]] = []
    for row in rows:
        pk = str(row.get("project_key") or "").strip()
        rg = str(row.get("runner_group") or "").strip() or "UNKNOWN"
        if not pk:
            continue
        acc = row.get("runner_account_id")
        disp = row.get("runner_display_name")
        acc_s = str(acc).strip() if acc else ""
        disp_s = str(disp).strip() if disp else ""
        if rg == "UNKNOWN":
            label = "Unknown"
        else:
            label = disp_s or acc_s or rg
        out.append(
            {
                "project_key": pk,
                "runner_group": rg,
                "runner_account_id": acc_s or None,
                "runner_display_name": label,
                "stories_run": int(row.get("stories_run") or 0),
                "executions_run": int(row.get("executions_run") or 0),
                "tests_generated": int(row.get("tests_generated") or 0),
                "total_tests": int(row.get("total_tests") or 0),
                "passed_tests": int(row.get("passed_tests") or 0),
                "pass_rate_pct": int(row.get("pass_rate_pct"))
                if row.get("pass_rate_pct") is not None
                else None,
                "last_execution_at": _to_iso(row.get("last_execution_at")),
                "latest_execution_uid": str(row.get("latest_execution_uid") or "").strip() or None,
            }
        )
    return out


def execution_log_max_chars() -> int:
    """Upper bound for stdout/stderr returned by execution report API."""
    raw = get_settings().QA_EXECUTION_LOG_MAX_CHARS
    try:
        n = int(raw)
    except (TypeError, ValueError):
        n = 524_288
    return max(4_096, min(n, 8_388_608))  # clamp 4 KiB .. 8 MiB


def _truncate_execution_log(text: str | None, max_chars: int) -> tuple[str, bool]:
    if text is None or text == "":
        return "", False
    if len(text) <= max_chars:
        return text, False
    suffix = (
        f"\n\n[TRUNCATED: original length {len(text)} characters; "
        f"showing first {max_chars} per QA_EXECUTION_LOG_MAX_CHARS]\n"
    )
    head = max_chars - len(suffix)
    if head <= 0:
        return suffix.strip(), True
    return text[:head] + suffix, True


def list_story_executions_for_projects(project_keys: Sequence[str] | None = None) -> list[dict[str, Any]]:
    """One row per test_execution_set row (per execution_uid) with story + runner + per-run test counts."""
    norm_keys = [str(k).strip().upper() for k in (project_keys or []) if str(k).strip()]
    if not norm_keys:
        return []

    sql = """
    WITH tc_counts AS (
        SELECT
            execution_uid,
            COUNT(*)::int AS total_tests,
            COUNT(*) FILTER (WHERE lower(COALESCE(status, '')) = 'passed')::int AS passed_tests,
            COUNT(*) FILTER (WHERE lower(COALESCE(status, '')) = 'failed')::int AS failed_tests
        FROM test_case
        GROUP BY execution_uid
    )
    SELECT
        UPPER(TRIM(SPLIT_PART(jd.key, '-', 1))) AS project_key,
        COALESCE(
            NULLIF(TRIM(tes.runner_account_id), ''),
            NULLIF(TRIM(tes.runner_display_name), ''),
            'UNKNOWN'
        ) AS runner_group,
        NULLIF(TRIM(tes.runner_account_id), '') AS runner_account_id,
        NULLIF(TRIM(tes.runner_display_name), '') AS runner_display_name,
        jd.key AS story_key,
        jd.summary AS story_summary,
        tes.execution_uid,
        tes.started_at,
        tes.finished_at,
        COALESCE(tes.finished_at, tes.started_at, tes.updated_at, tes.created_at) AS run_at,
        tes.returncode,
        COALESCE(tc.total_tests, 0)::int AS total_tests,
        COALESCE(tc.passed_tests, 0)::int AS passed_tests,
        COALESCE(tc.failed_tests, 0)::int AS failed_tests
    FROM test_execution_set tes
    INNER JOIN jira_details jd ON jd.oid = tes.jira_details_id
    LEFT JOIN tc_counts tc ON tc.execution_uid = tes.execution_uid
    WHERE jd.key IS NOT NULL
      AND POSITION('-' IN jd.key) > 0
      AND TRIM(SPLIT_PART(jd.key, '-', 1)) <> ''
      AND UPPER(TRIM(SPLIT_PART(jd.key, '-', 1))) = ANY(%(keys)s::text[])
    ORDER BY project_key ASC, runner_group ASC, story_key ASC, run_at DESC NULLS LAST, tes.execution_uid DESC;
    """
    with get_connection() as conn:
        rows = _query_all(conn, sql, {"keys": norm_keys})

    out: list[dict[str, Any]] = []
    for row in rows:
        pk = str(row.get("project_key") or "").strip()
        rg = str(row.get("runner_group") or "").strip() or "UNKNOWN"
        if not pk:
            continue
        acc = row.get("runner_account_id")
        disp = row.get("runner_display_name")
        acc_s = str(acc).strip() if acc else ""
        disp_s = str(disp).strip() if disp else ""
        if rg == "UNKNOWN":
            label = "Unknown"
        else:
            label = disp_s or acc_s or rg
        ex_uid = str(row.get("execution_uid") or "").strip()
        if not ex_uid:
            continue
        out.append(
            {
                "project_key": pk,
                "runner_group": rg,
                "runner_account_id": acc_s or None,
                "runner_display_name": label,
                "story_key": str(row.get("story_key") or "").strip() or None,
                "story_summary": str(row.get("story_summary") or "").strip() or None,
                "execution_uid": ex_uid,
                "started_at": _to_iso(row.get("started_at")),
                "finished_at": _to_iso(row.get("finished_at")),
                "run_at": _to_iso(row.get("run_at")),
                "returncode": int(row["returncode"]) if row.get("returncode") is not None else None,
                "total_tests": int(row.get("total_tests") or 0),
                "passed_tests": int(row.get("passed_tests") or 0),
                "failed_tests": int(row.get("failed_tests") or 0),
            }
        )
    return out


def get_execution_report_bundle(execution_uid: str) -> dict[str, Any]:
    """Load one execution with Jira story context, truncated logs, and compact test case rows."""
    uid = (execution_uid or "").strip()
    if not uid:
        raise DBError("execution_uid is required")

    sql = """
    SELECT
        tes.execution_uid,
        tes.stdout,
        tes.stderr,
        tes.returncode,
        tes.api_base_url,
        tes.request_id,
        tes.task_id,
        tes.thread_id,
        tes.started_at,
        tes.finished_at,
        tes.duration_ms,
        tes.runner_account_id,
        tes.runner_display_name,
        jd.key AS story_key,
        jd.summary AS story_summary
    FROM test_execution_set tes
    INNER JOIN jira_details jd ON jd.oid = tes.jira_details_id
    WHERE tes.execution_uid = %(execution_uid)s
    LIMIT 1;
    """
    tc_sql = """
    SELECT
        name,
        method,
        endpoint,
        status,
        comments
    FROM test_case
    WHERE execution_uid = %(execution_uid)s
    ORDER BY COALESCE(name, ''), endpoint NULLS LAST;
    """

    max_chars = execution_log_max_chars()
    with get_connection() as conn:
        row = _execute(conn, sql, {"execution_uid": uid})
        if not row or not str(row.get("execution_uid") or "").strip():
            raise DBError("No execution found for execution_uid")
        tc_rows = _query_all(conn, tc_sql, {"execution_uid": uid})

    story_key = str(row.get("story_key") or "").strip()
    project_key = ""
    if story_key and "-" in story_key:
        project_key = story_key.split("-", 1)[0].strip().upper()

    raw_out = row.get("stdout")
    raw_err = row.get("stderr")
    out_s = raw_out if isinstance(raw_out, str) else (str(raw_out) if raw_out is not None else "")
    err_s = raw_err if isinstance(raw_err, str) else (str(raw_err) if raw_err is not None else "")
    stdout, stdout_truncated = _truncate_execution_log(out_s or None, max_chars)
    stderr, stderr_truncated = _truncate_execution_log(err_s or None, max_chars)

    rac = row.get("runner_account_id")
    rdn = row.get("runner_display_name")
    acc_s = str(rac).strip() if rac else ""
    disp_s = str(rdn).strip() if rdn else ""
    rg = (
        acc_s
        or disp_s
        or "UNKNOWN"
    )
    if rg == "UNKNOWN":
        runner_label = "Unknown"
    else:
        runner_label = disp_s or acc_s or rg

    test_cases: list[dict[str, Any]] = []
    for tr in tc_rows:
        test_cases.append(
            {
                "name": tr.get("name"),
                "method": tr.get("method"),
                "endpoint": tr.get("endpoint"),
                "status": tr.get("status"),
                "comments": tr.get("comments"),
            }
        )

    rc = row.get("returncode")
    return {
        "execution_uid": uid,
        "project_key": project_key or None,
        "story_key": story_key or None,
        "story_summary": str(row.get("story_summary") or "").strip() or None,
        "runner_group": rg if isinstance(rg, str) else str(rg),
        "runner_account_id": acc_s or None,
        "runner_display_name": runner_label,
        "started_at": _to_iso(row.get("started_at")),
        "finished_at": _to_iso(row.get("finished_at")),
        "duration_ms": int(row["duration_ms"]) if row.get("duration_ms") is not None else None,
        "returncode": int(rc) if rc is not None else None,
        "api_base_url": str(row.get("api_base_url") or "").strip() or None,
        "request_id": str(row.get("request_id") or "").strip() or None,
        "task_id": str(row.get("task_id") or "").strip() or None,
        "thread_id": str(row.get("thread_id") or "").strip() or None,
        "stdout": stdout,
        "stderr": stderr,
        "stdout_truncated": stdout_truncated,
        "stderr_truncated": stderr_truncated,
        "log_max_chars_applied": max_chars,
        "test_cases": test_cases,
    }


def _build_fallback_dashboard(conn, execution_uid: str, request_json: dict[str, Any] | None = None) -> dict[str, Any]:
    req = request_json or {}
    session_id = req.get("session_id") if isinstance(req, dict) else None
    workspace_payload = _workspace_dashboard_if_latest(execution_uid, session_id)

    total_sql = """
    SELECT
        COUNT(*) AS total_tests,
        COUNT(*) FILTER (WHERE lower(COALESCE(tc.status, '')) = 'passed') AS passed,
        COUNT(*) FILTER (WHERE lower(COALESCE(tc.status, '')) = 'failed') AS failed,
        COUNT(*) FILTER (
            WHERE lower(COALESCE(tc.status, '')) NOT IN ('passed', 'failed')
        ) AS pending
    FROM test_case tc
    WHERE tc.execution_uid = %(execution_uid)s;
    """
    totals_row = _execute(conn, total_sql, {"execution_uid": execution_uid})

    method_sql = """
    SELECT
        UPPER(COALESCE(tc.method, 'UNKNOWN')) AS method,
        COUNT(*)::int AS count
    FROM test_case tc
    WHERE tc.execution_uid = %(execution_uid)s
    GROUP BY UPPER(COALESCE(tc.method, 'UNKNOWN'))
    ORDER BY count DESC, method ASC;
    """
    method_rows = _query_all(conn, method_sql, {"execution_uid": execution_uid})

    status_sql = """
    SELECT
        COALESCE(tc.status, 'unknown') AS status,
        COUNT(*)::int AS value
    FROM test_case tc
    WHERE tc.execution_uid = %(execution_uid)s
    GROUP BY COALESCE(tc.status, 'unknown')
    ORDER BY value DESC;
    """
    status_rows = _query_all(conn, status_sql, {"execution_uid": execution_uid})

    feature_sql = """
    SELECT
        COALESCE(jd.summary, jd.key, 'Execution') AS name,
        COUNT(*) FILTER (WHERE lower(COALESCE(tc.status, '')) = 'passed')::int AS passed,
        COUNT(*) FILTER (WHERE lower(COALESCE(tc.status, '')) = 'failed')::int AS failed,
        COUNT(*) FILTER (
            WHERE lower(COALESCE(tc.status, '')) NOT IN ('passed', 'failed')
        )::int AS pending
    FROM test_execution_set tes
    LEFT JOIN test_case tc
        ON tc.execution_uid = tes.execution_uid
    LEFT JOIN jira_details jd
        ON jd.oid = tes.jira_details_id
    WHERE tes.execution_uid = %(execution_uid)s
    GROUP BY COALESCE(jd.summary, jd.key, 'Execution')
    ORDER BY name ASC;
    """
    feature_rows = _query_all(conn, feature_sql, {"execution_uid": execution_uid})

    passed = int(totals_row.get("passed") or 0)
    failed = int(totals_row.get("failed") or 0)
    pending = int(totals_row.get("pending") or 0)
    total_tests = int(totals_row.get("total_tests") or 0)
    success_rate = int(round((passed / total_tests) * 100)) if total_tests else 0

    if workspace_payload is not None:
        workspace_payload["test_case_method_data"] = [
            {
                "method": str(row.get("method") or "UNKNOWN"),
                "count": int(row.get("count") or 0),
            }
            for row in method_rows
        ]
        return workspace_payload

    return {
        "cards": {
            "total_tests": total_tests,
            "test_scenarios": total_tests,
            "test_steps": 0,
            "success_rate": success_rate,
            "passed": passed,
            "failed": failed,
            "pending": pending,
        },
        "chart_data": [
            {
                "name": str(row.get("name") or "Execution"),
                "passed": int(row.get("passed") or 0),
                "failed": int(row.get("failed") or 0),
                "pending": int(row.get("pending") or 0),
            }
            for row in feature_rows
        ],
        "test_case_status_data": [
            {
                "status": _normalize_status(str(row.get("status") or "")),
                "value": int(row.get("value") or 0),
            }
            for row in status_rows
        ],
        "test_case_method_data": [
            {
                "method": str(row.get("method") or "UNKNOWN"),
                "count": int(row.get("count") or 0),
            }
            for row in method_rows
        ],
    }


def get_dashboard_summary_for_execution(execution_uid: str) -> dict[str, Any]:
    if not execution_uid:
        raise DBError("execution_uid is required")

    from app.db_schema import ensure_dashboard_schema

    ensure_dashboard_schema()
    sql = """
    SELECT
        tes.execution_uid,
        tes.response_json,
        tes.request_json
    FROM test_execution_set tes
    WHERE tes.execution_uid = %(execution_uid)s
    ORDER BY COALESCE(tes.finished_at, tes.started_at, tes.updated_at, tes.created_at) DESC NULLS LAST
    LIMIT 1;
    """

    with get_connection() as conn:
        row = _execute(conn, sql, {"execution_uid": execution_uid})
        if not row:
            raise DBError("No execution found for execution_uid")

        response_json = row.get("response_json") or {}
        if isinstance(response_json, str):
            try:
                response_json = json.loads(response_json)
            except Exception:
                response_json = {}
        dashboard_payload = response_json.get("dashboard") if isinstance(response_json, dict) else None

        if not isinstance(dashboard_payload, dict):
            request_json = row.get("request_json") or {}
            if isinstance(request_json, str):
                try:
                    request_json = json.loads(request_json)
                except Exception:
                    request_json = {}
            dashboard_payload = _build_fallback_dashboard(conn, execution_uid, request_json)

    dashboard_payload["execution_uid"] = execution_uid
    return dashboard_payload


def upsert_jira_details(conn, payload: Mapping[str, Any]) -> str:
    sql = """
        INSERT INTO jira_details (
            oid,
            key, summary, description, jira_base_url, status, assignee, reporter,
            created, updated, labels, comments, attachments,
            jira_internal_id, epic_id, epic_name,
            created_at, updated_at
        ) VALUES (
            COALESCE(%(oid)s, gen_random_uuid()),
            %(key)s, %(summary)s, %(description)s, %(jira_base_url)s, %(status)s, %(assignee)s, %(reporter)s,
            %(created)s, %(updated)s, %(labels)s, %(comments)s, %(attachments)s,
            %(jira_internal_id)s, %(epic_id)s, %(epic_name)s,
            COALESCE(%(created_at)s::timestamptz, now()),
            COALESCE(%(updated_at)s::timestamptz, now())
        )
    ON CONFLICT (key)
    DO UPDATE SET
      summary = EXCLUDED.summary,
      description = EXCLUDED.description,
      jira_base_url = COALESCE(EXCLUDED.jira_base_url, jira_details.jira_base_url),
      status = EXCLUDED.status,
      assignee = EXCLUDED.assignee,
      reporter = EXCLUDED.reporter,
      created = EXCLUDED.created,
      updated = EXCLUDED.updated,
      labels = EXCLUDED.labels,
      comments = EXCLUDED.comments,
      attachments = EXCLUDED.attachments,
            jira_internal_id = COALESCE(EXCLUDED.jira_internal_id, jira_details.jira_internal_id),
            epic_id = COALESCE(EXCLUDED.epic_id, jira_details.epic_id),
            epic_name = COALESCE(EXCLUDED.epic_name, jira_details.epic_name),
      created_at = COALESCE(jira_details.created_at, EXCLUDED.created_at),
      updated_at = now()
        RETURNING oid;
    """
    params = {
        "oid": payload.get("oid"),
        "key": payload.get("key"),
        "summary": payload.get("summary"),
        "description": payload.get("description"),
        "jira_base_url": payload.get("jira_base_url"),
        "status": payload.get("status"),
        "assignee": payload.get("assignee"),
        "reporter": payload.get("reporter"),
        "created": payload.get("created"),
        "updated": payload.get("updated"),
        "labels": payload.get("labels"),
        "comments": Json(payload.get("comments")) if payload.get("comments") is not None else None,
        "attachments": Json(payload.get("attachments")) if payload.get("attachments") is not None else None,
        "jira_internal_id": payload.get("jira_internal_id"),
        "epic_id": payload.get("epic_id"),
        "epic_name": payload.get("epic_name"),
        "created_at": payload.get("created_at"),
        "updated_at": payload.get("updated_at"),
    }
    if not params["key"]:
        raise DBError("jira_details.key is required")
    try:
        row = _execute(conn, sql, params)
    except psycopg.errors.UndefinedColumn:
        conn.rollback()
        legacy_sql = """
        INSERT INTO jira_details (
            oid,
            key, summary, description, jira_base_url, status, assignee, reporter,
            created, updated, labels, comments, attachments,
            created_at, updated_at
        ) VALUES (
            COALESCE(%(oid)s, gen_random_uuid()),
            %(key)s, %(summary)s, %(description)s, %(jira_base_url)s, %(status)s, %(assignee)s, %(reporter)s,
            %(created)s, %(updated)s, %(labels)s, %(comments)s, %(attachments)s,
            COALESCE(%(created_at)s::timestamptz, now()),
            COALESCE(%(updated_at)s::timestamptz, now())
        )
        ON CONFLICT (key)
        DO UPDATE SET
            summary = EXCLUDED.summary,
            description = EXCLUDED.description,
            jira_base_url = COALESCE(EXCLUDED.jira_base_url, jira_details.jira_base_url),
            status = EXCLUDED.status,
            assignee = EXCLUDED.assignee,
            reporter = EXCLUDED.reporter,
            created = EXCLUDED.created,
            updated = EXCLUDED.updated,
            labels = EXCLUDED.labels,
            comments = EXCLUDED.comments,
            attachments = EXCLUDED.attachments,
            created_at = COALESCE(jira_details.created_at, EXCLUDED.created_at),
            updated_at = now()
        RETURNING oid;
        """
        row = _execute(conn, legacy_sql, params)
    return str(row.get("oid"))


def upsert_test_case(conn, payload: Mapping[str, Any]) -> str:
    if not payload.get("intent_hash"):
        raise DBError("test_case.intent_hash is required")
    sql = """
        INSERT INTO test_case (
            oid, name, method, endpoint, execution_uid, payloads, expected_status, assertions, intent_hash, status, comments,
            created_at, updated_at
        ) VALUES (
            COALESCE(%(oid)s, gen_random_uuid()), %(name)s, %(method)s, %(endpoint)s, %(execution_uid)s, %(payloads)s::jsonb, %(expected_status)s, %(assertions)s, %(intent_hash)s, %(status)s, %(comments)s,
            COALESCE(%(created_at)s::timestamptz, now()),
            COALESCE(%(updated_at)s::timestamptz, now())
        )
        ON CONFLICT (intent_hash)
        DO UPDATE SET
            name = EXCLUDED.name,
            method = COALESCE(EXCLUDED.method, test_case.method),
            endpoint = COALESCE(EXCLUDED.endpoint, test_case.endpoint),
            execution_uid = COALESCE(EXCLUDED.execution_uid, test_case.execution_uid),
            payloads = EXCLUDED.payloads,
            expected_status = EXCLUDED.expected_status,
            assertions = EXCLUDED.assertions,
            status = EXCLUDED.status,
            comments = EXCLUDED.comments,
            updated_at = now()
        RETURNING oid;
    """
    params = {
                "oid": payload.get("oid"),
        "name": payload.get("name"),
        "method": payload.get("method"),
        "endpoint": payload.get("endpoint"),
        "execution_uid": payload.get("execution_uid"),
        "payloads": Json(payload.get("payloads") or {}),
        "expected_status": payload.get("expected_status"),
        "assertions": payload.get("assertions") or [],
        "intent_hash": payload.get("intent_hash"),
        "status": payload.get("status"),
        "comments": payload.get("comments"),
        "created_at": payload.get("created_at"),
        "updated_at": payload.get("updated_at"),
    }
    row = _execute(conn, sql, params)
    return str(row.get("oid"))


def upsert_test_execution_set(conn, payload: Mapping[str, Any]) -> str:
        if not payload.get("execution_uid"):
                raise DBError("test_execution_set.execution_uid is required")
        if not payload.get("jira_details_id"):
                raise DBError("test_execution_set.jira_details_id is required")
        sql = """
        INSERT INTO test_execution_set (
            oid, jira_details_id, execution_uid,
            request_json, response_json, returncode,
            stdout, stderr, api_base_url, request_id, task_id, thread_id,
            started_at, finished_at, duration_ms, notes,
            runner_account_id, runner_display_name,
            created_at, updated_at
        ) VALUES (
            COALESCE(%(oid)s, gen_random_uuid()), %(jira_details_id)s, %(execution_uid)s,
            %(request_json)s::jsonb, %(response_json)s::jsonb, %(returncode)s,
            %(stdout)s, %(stderr)s, %(api_base_url)s, %(request_id)s, %(task_id)s, %(thread_id)s,
            %(started_at)s, %(finished_at)s, %(duration_ms)s, %(notes)s,
            %(runner_account_id)s, %(runner_display_name)s,
            COALESCE(%(created_at)s::timestamptz, now()),
            COALESCE(%(updated_at)s::timestamptz, now())
        )
        ON CONFLICT (execution_uid)
        DO UPDATE SET
            execution_uid = EXCLUDED.execution_uid,
            request_json = EXCLUDED.request_json,
            response_json = EXCLUDED.response_json,
            returncode = EXCLUDED.returncode,
            stdout = EXCLUDED.stdout,
            stderr = EXCLUDED.stderr,
            api_base_url = EXCLUDED.api_base_url,
            request_id = COALESCE(EXCLUDED.request_id, test_execution_set.request_id),
            task_id = COALESCE(EXCLUDED.task_id, test_execution_set.task_id),
            thread_id = COALESCE(EXCLUDED.thread_id, test_execution_set.thread_id),
            started_at = EXCLUDED.started_at,
            finished_at = EXCLUDED.finished_at,
            duration_ms = EXCLUDED.duration_ms,
            notes = EXCLUDED.notes,
            runner_account_id = COALESCE(
                NULLIF(TRIM(EXCLUDED.runner_account_id), ''),
                test_execution_set.runner_account_id
            ),
            runner_display_name = COALESCE(
                NULLIF(TRIM(EXCLUDED.runner_display_name), ''),
                test_execution_set.runner_display_name
            ),
            updated_at = now()
        RETURNING oid;
        """
        rac = payload.get("runner_account_id")
        rdn = payload.get("runner_display_name")
        params = {
                "oid": payload.get("oid"),
                "jira_details_id": payload.get("jira_details_id"),
                "execution_uid": payload.get("execution_uid"),
                "request_json": Json(payload.get("request_json") or {}),
                "response_json": Json(payload.get("response_json") or {}),
                "returncode": payload.get("returncode"),
                "stdout": payload.get("stdout"),
                "stderr": payload.get("stderr"),
                "api_base_url": payload.get("api_base_url"),
                "request_id": payload.get("request_id"),
                "task_id": payload.get("task_id"),
                "thread_id": payload.get("thread_id"),
                "started_at": payload.get("started_at"),
                "finished_at": payload.get("finished_at"),
                "duration_ms": payload.get("duration_ms"),
                "notes": payload.get("notes"),
                "runner_account_id": (str(rac).strip() or None) if rac is not None else None,
                "runner_display_name": (str(rdn).strip() or None) if rdn is not None else None,
                "created_at": payload.get("created_at"),
                "updated_at": payload.get("updated_at"),
        }
        row = _execute(conn, sql, params)
        return str(row.get("oid"))


def ingest_snapshot(
    jira_details: Mapping[str, Any] | None,
    test_cases: Sequence[Mapping[str, Any]],
    executions: Sequence[Mapping[str, Any]],
) -> dict[str, Any]:
    """Insert or update jira_details, test_case, and test_execution_set in one transaction."""
    from app.db_schema import ensure_dashboard_schema

    ensure_dashboard_schema()
    results: dict[str, Any] = {"jira_details_id": None, "test_case_ids": [], "execution_ids": []}

    with get_connection() as conn:
        jira_id = None
        if jira_details:
            jira_id = upsert_jira_details(conn, jira_details)
            results["jira_details_id"] = jira_id

        run_execution_uid = next(
            (str(ex.get("execution_uid")) for ex in executions if ex.get("execution_uid")),
            None,
        )

        for tc in test_cases:
            tc_intent = tc.get("intent_hash")
            if not tc_intent:
                # compute if not provided
                tc_intent = compute_intent_hash(
                    tc.get("endpoint", ""), tc.get("name", ""), tc.get("payloads", {})
                )
                tc = {**tc, "intent_hash": tc_intent}
            if run_execution_uid and not tc.get("execution_uid"):
                tc = {**tc, "execution_uid": run_execution_uid}
            tc_id = upsert_test_case(conn, tc)
            results["test_case_ids"].append(tc_id)

        for ex in executions:
            if not ex.get("jira_details_id"):
                ex = {**ex, "jira_details_id": jira_id}
            exec_id = upsert_test_execution_set(conn, ex)
            results["execution_ids"].append(exec_id)

    return results


def get_test_cases_for_jira_key(issue_key: str) -> list[dict[str, Any]]:
    """Return test case summaries linked to a Jira issue key.

    Joins test_execution_set and jira_details; includes method, endpoint, expected_status
    for materializing Gherkin from DB.
    """
    if not issue_key:
        raise DBError("issue_key is required")

    sql = """
    SELECT DISTINCT ON (tc.oid)
        tc.oid AS oid,
        tc.name AS name,
        tc.method AS method,
        tc.endpoint AS endpoint,
        tc.expected_status AS expected_status,
        tc.payloads AS payloads,
        tc.assertions AS assertions,
        tc.status AS last_status,
        tes.execution_uid AS execution_uid,
        tes.request_json AS request_json,
        tes.response_json AS response_json
    FROM test_case tc
    JOIN test_execution_set tes
        ON tes.execution_uid IS NOT NULL
       AND tc.execution_uid IS NOT NULL
       AND tes.execution_uid = tc.execution_uid
    JOIN jira_details jd
        ON jd.oid = tes.jira_details_id
    WHERE jd.key = %(issue_key)s
    ORDER BY tc.oid, tes.started_at DESC;
    """

    with get_connection() as conn:
        rows = _query_all(conn, sql, {"issue_key": issue_key})

    results: list[dict[str, Any]] = []
    for row in rows:
        payloads = row.get("payloads")
        if isinstance(payloads, (str, bytes)) and payloads:
            try:
                payloads = json.loads(payloads)
            except Exception:
                payloads = payloads
        # parse request/response JSON if present
        req = row.get("request_json") or {}
        resp = row.get("response_json") or {}
        assertions = row.get("assertions") or []
        if isinstance(req, (str, bytes)) and req:
            try:
                req = json.loads(req)
            except Exception:
                pass
        if isinstance(resp, (str, bytes)) and resp:
            try:
                resp = json.loads(resp)
            except Exception:
                pass
        # Parse assertions if stored as JSON text
        if isinstance(assertions, (str, bytes)) and assertions:
            try:
                assertions = json.loads(assertions)
            except Exception:
                # keep as raw string in a single-item list
                assertions = [str(assertions)]
        if assertions is None:
            assertions = []
        if not isinstance(assertions, list):
            assertions = [assertions]

        results.append(
            {
                "oid": str(row.get("oid") or ""),
                "name": row.get("name"),
                "method": row.get("method"),
                "endpoint": row.get("endpoint"),
                "expected_status": row.get("expected_status"),
                "payloads": payloads,
                "last_status": row.get("last_status"),
                "execution_uid": row.get("execution_uid"),
                "request_json": req,
                "response_json": resp,
                "assertions": assertions,
            }
        )

    return results


def get_jira_feature_sources(jira_key: str) -> list[dict[str, Any]]:
    """Return stored .feature rows for a Jira issue key, ordered by file_name."""
    if not (jira_key or "").strip():
        raise DBError("jira_key is required")
    sql = """
    SELECT file_name, content, updated_at
    FROM jira_feature_source
    WHERE jira_key = %(jira_key)s
    ORDER BY file_name ASC;
    """
    with get_connection() as conn:
        rows = _query_all(conn, sql, {"jira_key": jira_key.strip()})
    return [
        {
            "file_name": str(r.get("file_name") or ""),
            "content": str(r.get("content") or ""),
            "updated_at": r.get("updated_at"),
        }
        for r in rows
    ]


def replace_jira_feature_sources(conn, jira_key: str, files: Sequence[tuple[str, str]]) -> None:
    """Replace all stored .feature bodies for jira_key (caller owns transaction on conn)."""
    key = (jira_key or "").strip()
    if not key:
        raise DBError("jira_key is required")
    with conn.cursor() as cur:
        cur.execute("DELETE FROM jira_feature_source WHERE jira_key = %(k)s", {"k": key})
        for file_name, content in files:
            fn = (file_name or "").strip()
            if not fn or not fn.lower().endswith(".feature"):
                continue
            cur.execute(
                """
                INSERT INTO jira_feature_source (jira_key, file_name, content, updated_at)
                VALUES (%(jk)s, %(fn)s, %(c)s, now())
                """,
                {"jk": key, "fn": fn, "c": content or ""},
            )


def persist_jira_feature_files_from_disk(session_id: str, story_id: str, jira_key: str) -> int:
    """
    Read *.feature from workspace behave/features/<session>/<story>/ and store in jira_feature_source.
    Returns number of files stored (0 if directory missing or empty).
    """
    key = (jira_key or "").strip()
    if not key:
        return 0
    root = story_dir(session_id, story_id)
    if not root.is_dir():
        return 0
    pairs: list[tuple[str, str]] = []
    for path in sorted(root.glob("*.feature"), key=lambda p: p.name.lower()):
        try:
            pairs.append((path.name, path.read_text(encoding="utf-8")))
        except OSError:
            logger.warning("jira_feature_source_skip_read path=%s", path)
    if not pairs:
        return 0
    with get_connection() as conn:
        replace_jira_feature_sources(conn, key, pairs)
    return len(pairs)

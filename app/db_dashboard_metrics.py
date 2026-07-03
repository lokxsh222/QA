"""Aggregated QA dashboard metrics across Postgres (filter-aware)."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

from app.db import _execute, get_connection
from app.db_schema import ensure_dashboard_schema

logger = logging.getLogger(__name__)


@dataclass
class DashboardMetricsFilters:
    range_start: str | None = None
    projects: list[str] | None = None
    domains: list[str] | None = None
    platforms: list[str] | None = None


def _build_filter_sql(filters: DashboardMetricsFilters) -> tuple[str, dict[str, Any]]:
    """WHERE fragments for jira_details + test_execution_set joins."""
    clauses: list[str] = []
    params: dict[str, Any] = {}

    if filters.range_start:
        clauses.append(
            """
            COALESCE(
                tes.finished_at, tes.started_at, tes.updated_at, tes.created_at,
                tc.updated_at, tc.created_at, jd.updated_at, jd.created_at
            ) >= %(range_start)s::timestamptz
            """
        )
        params["range_start"] = filters.range_start

    if filters.projects:
        clauses.append(
            """
            (
                jd.epic_name = ANY(%(projects)s)
                OR jd.summary = ANY(%(projects)s)
                OR jd.key = ANY(%(projects)s)
            )
            """
        )
        params["projects"] = filters.projects

    if filters.domains:
        clauses.append(
            """
            EXISTS (
                SELECT 1
                FROM unnest(COALESCE(jd.labels, ARRAY[]::text[])) AS lbl
                WHERE EXISTS (
                    SELECT 1 FROM unnest(%(domains)s::text[]) AS d
                    WHERE lbl ILIKE ('%%' || d || '%%')
                )
            )
            """
        )
        params["domains"] = filters.domains

    if filters.platforms:
        clauses.append(
            """
            (
                EXISTS (
                    SELECT 1
                    FROM unnest(COALESCE(jd.labels, ARRAY[]::text[])) AS lbl
                    WHERE EXISTS (
                        SELECT 1 FROM unnest(%(platforms)s::text[]) AS p
                        WHERE lbl ILIKE ('%%' || p || '%%')
                    )
                )
                OR (
                    'API' = ANY(%(platforms)s)
                    AND UPPER(COALESCE(tc.method, '')) IN ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS')
                )
            )
            """
        )
        params["platforms"] = filters.platforms

    if not clauses:
        return "", params
    return " AND " + " AND ".join(clauses), params


def get_dashboard_metrics(filters: DashboardMetricsFilters) -> dict[str, Any]:
    """Compute dashboard KPIs + chart slices for the filtered execution population."""
    ensure_dashboard_schema()
    where_extra, params = _build_filter_sql(filters)

    sql = f"""
    WITH base AS (
        SELECT
            tes.execution_uid,
            tes.response_json,
            tes.request_json,
            tes.started_at,
            tes.finished_at,
            tes.created_at AS tes_created_at,
            jd.oid AS jira_oid,
            jd.key AS jira_key,
            jd.summary,
            jd.description,
            jd.status AS jira_status,
            jd.epic_name,
            jd.labels,
            tc.oid AS tc_oid,
            tc.status AS tc_status,
            tc.method,
            tc.comments AS tc_comments,
            tc.name AS tc_name,
            tc.created_at AS tc_created_at,
            COALESCE(
                tes.finished_at, tes.started_at, tes.updated_at, tes.created_at,
                tc.updated_at, tc.created_at
            ) AS activity_at
        FROM test_execution_set tes
        LEFT JOIN jira_details jd ON jd.oid = tes.jira_details_id
        LEFT JOIN test_case tc ON tc.execution_uid = tes.execution_uid
        WHERE 1=1
        {where_extra}
    ),
    stories AS (
        SELECT DISTINCT jira_key, epic_name, summary, description, jira_status, labels
        FROM base
        WHERE jira_key IS NOT NULL
    ),
    agg_cases AS (
        SELECT
            COUNT(DISTINCT tc_oid) FILTER (WHERE tc_oid IS NOT NULL) AS total_cases,
            COUNT(DISTINCT tc_oid) FILTER (
                WHERE tc_oid IS NOT NULL
                  AND lower(COALESCE(tc_status, '')) IN ('passed', 'failed')
            ) AS executed_cases,
            COUNT(DISTINCT tc_oid) FILTER (
                WHERE tc_oid IS NOT NULL AND lower(COALESCE(tc_status, '')) = 'passed'
            ) AS passed_cases,
            COUNT(DISTINCT tc_oid) FILTER (
                WHERE tc_oid IS NOT NULL AND lower(COALESCE(tc_status, '')) = 'failed'
            ) AS failed_cases,
            COUNT(DISTINCT tc_oid) FILTER (
                WHERE tc_oid IS NOT NULL
                  AND (
                    lower(COALESCE(tc_comments, '')) LIKE '%%critical%%'
                    OR lower(COALESCE(tc_name, '')) LIKE '%%critical%%'
                  )
                  AND lower(COALESCE(tc_status, '')) = 'failed'
            ) AS critical_failures
        FROM base
    ),
    quality_scores AS (
        SELECT AVG(q.score) AS avg_quality
        FROM (
            SELECT DISTINCT ON (execution_uid)
                execution_uid,
                COALESCE(
                    NULLIF((response_json->'coverage_analysis'->>'overall_score')::numeric, 0),
                    NULLIF((response_json->'coverage_analysis'->'dimensions'->>'test_design_quality_clear')::numeric, 0),
                    NULLIF((response_json->'dashboard'->'cards'->>'success_rate')::numeric, 0)
                ) AS score
            FROM base
            WHERE response_json IS NOT NULL
            ORDER BY execution_uid, activity_at DESC NULLS LAST
        ) q
        WHERE q.score IS NOT NULL
    ),
    readiness AS (
        SELECT
            COUNT(*) AS total_stories,
            COUNT(*) FILTER (
                WHERE COALESCE(length(trim(description)), 0) >= 20
                  AND lower(COALESCE(jira_status, '')) NOT IN ('blocked', 'to do', 'todo', 'backlog')
            ) AS ready_stories
        FROM stories
    ),
    projects AS (
        SELECT COUNT(DISTINCT COALESCE(epic_name, summary, jira_key)) AS projects_executed
        FROM base
        WHERE execution_uid IS NOT NULL
    ),
    generated AS (
        SELECT COUNT(DISTINCT tc_oid) AS generated_tests
        FROM base
        WHERE tc_oid IS NOT NULL
    ),
    daily_chart AS (
        SELECT
            to_char(date_trunc('day', activity_at), 'Dy') AS day,
            date_trunc('day', activity_at) AS day_sort,
            COUNT(DISTINCT tc_oid) FILTER (WHERE lower(COALESCE(tc_status, '')) = 'passed') AS passed,
            COUNT(DISTINCT tc_oid) FILTER (WHERE lower(COALESCE(tc_status, '')) = 'failed') AS failed,
            COUNT(DISTINCT tc_oid) FILTER (
                WHERE lower(COALESCE(tc_status, '')) NOT IN ('passed', 'failed')
                  AND tc_oid IS NOT NULL
            ) AS pending
        FROM base
        WHERE activity_at IS NOT NULL AND tc_oid IS NOT NULL
        GROUP BY 1, 2
        ORDER BY day_sort ASC
        LIMIT 14
    )
    SELECT
        (SELECT total_stories FROM readiness) AS total_stories,
        (SELECT ready_stories FROM readiness) AS ready_stories,
        (SELECT projects_executed FROM projects) AS projects_executed,
        (SELECT total_cases FROM agg_cases) AS total_cases_executed,
        (SELECT generated_tests FROM generated) AS generated_tests,
        (SELECT executed_cases FROM agg_cases) AS tests_executed,
        (SELECT passed_cases FROM agg_cases) AS passed_cases,
        (SELECT failed_cases FROM agg_cases) AS failed_cases,
        (SELECT critical_failures FROM agg_cases) AS critical_failures,
        (SELECT avg_quality FROM quality_scores) AS avg_test_case_quality,
        (SELECT COALESCE(json_agg(json_build_object(
            'day', day,
            'passed', passed,
            'failed', failed,
            'blocked', 0,
            'notExecuted', pending
        ) ORDER BY day_sort), '[]'::json) FROM daily_chart) AS chart_data
    ;
    """

    with get_connection() as conn:
        data = _execute(conn, sql, params)

    total_stories = int(data.get("total_stories") or 0)
    ready_stories = int(data.get("ready_stories") or 0)
    total_cases = int(data.get("total_cases_executed") or 0)
    executed = int(data.get("tests_executed") or 0)
    passed = int(data.get("passed_cases") or 0)
    failed = int(data.get("failed_cases") or 0)
    critical = int(data.get("critical_failures") or 0)
    generated = int(data.get("generated_tests") or 0)
    projects_executed = int(data.get("projects_executed") or 0)

    readiness_pct = round((ready_stories / total_stories) * 100, 1) if total_stories else 0.0
    pass_rate = round((passed / executed) * 100, 1) if executed else 0.0

    avg_quality_raw = data.get("avg_test_case_quality")
    if avg_quality_raw is not None:
        avg_quality = round(float(avg_quality_raw), 1)
    else:
        avg_quality = pass_rate

    qa_confidence = round(
        min(100.0, max(0.0, pass_rate * 0.55 + avg_quality * 0.35 - critical * 4.0)),
        1,
    )

    pending_reviews = max(0, total_stories - ready_stories)
    coverage_pct = round((executed / generated) * 100, 1) if generated else 0.0

    chart_raw = data.get("chart_data")
    chart_data: list[dict[str, Any]] = []
    if isinstance(chart_raw, list):
        chart_data = chart_raw
    elif isinstance(chart_raw, str):
        import json

        try:
            chart_data = json.loads(chart_raw)
        except Exception:
            chart_data = []

    return {
        "avgTestCaseQuality": avg_quality,
        "requirementReadiness": readiness_pct,
        "projectsExecuted": projects_executed,
        "totalCasesExecuted": total_cases,
        "totalStories": total_stories,
        "generatedTests": generated,
        "testsExecuted": executed,
        "passRate": pass_rate,
        "bugsFound": failed,
        "qaConfidence": qa_confidence,
        "hints": {
            "avgTestCaseQuality": f"{avg_quality:.1f}% composite score",
            "requirementReadiness": f"{pending_reviews} pending reviews" if pending_reviews else "All stories ready",
            "projectsExecuted": "with executions in range",
            "totalCasesExecuted": "Across filtered projects",
            "totalStories": "Distinct Jira stories in database",
            "generatedTests": "Test cases stored (AI pipeline)",
            "testsExecuted": f"{coverage_pct:.0f}% executed vs generated",
            "passRate": "Passed / executed cases",
            "bugsFound": f"{critical} critical" if critical else "From failed test cases",
            "qaConfidence": "Derived from pass rate, quality, and critical failures",
        },
        "bugSeverity": {
            "critical": critical,
            "high": max(0, failed - critical),
            "medium": 0,
            "low": 0,
        },
        "chart_data": chart_data,
        "test_case_status_data": [
            {"status": "Passed", "value": passed},
            {"status": "Failed", "value": failed},
            {"status": "Pending", "value": max(0, total_cases - passed - failed)},
        ],
    }

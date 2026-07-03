"""Idempotent Postgres bootstrap for QA dashboard tables."""

from __future__ import annotations

import logging
import re

from app.config import get_settings

logger = logging.getLogger(__name__)

_schema_ready = False
_active_schema: str | None = None


def _safe_schema_name(name: str) -> str:
    cleaned = (name or "qa_agent").strip() or "qa_agent"
    if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", cleaned):
        raise ValueError(f"Invalid PG_SCHEMA: {name!r}")
    return cleaned


def get_active_schema() -> str:
    if _active_schema:
        return _active_schema
    return _safe_schema_name(get_settings().PG_SCHEMA or "qa_agent")


def _table_exists(conn, schema: str, table: str) -> bool:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT 1
            FROM information_schema.tables
            WHERE table_schema = %(schema)s AND table_name = %(table)s
            LIMIT 1
            """,
            {"schema": schema, "table": table},
        )
        return cur.fetchone() is not None


def _column_exists(conn, schema: str, table: str, column: str) -> bool:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = %(schema)s
              AND table_name = %(table)s
              AND column_name = %(column)s
            LIMIT 1
            """,
            {"schema": schema, "table": table, "column": column},
        )
        return cur.fetchone() is not None


def _apply_additive_migrations(conn, schema: str) -> None:
    """Additive columns/indexes on existing dashboard tables (safe to run repeatedly)."""
    s = _safe_schema_name(schema)
    if not _table_exists(conn, s, "test_execution_set"):
        return
    with conn.cursor() as cur:
        if not _column_exists(conn, s, "test_execution_set", "runner_account_id"):
            cur.execute(
                f"ALTER TABLE {s}.test_execution_set "
                "ADD COLUMN IF NOT EXISTS runner_account_id TEXT"
            )
            logger.info("Applied migration: %s.test_execution_set.runner_account_id", s)
        if not _column_exists(conn, s, "test_execution_set", "runner_display_name"):
            cur.execute(
                f"ALTER TABLE {s}.test_execution_set "
                "ADD COLUMN IF NOT EXISTS runner_display_name TEXT"
            )
            logger.info("Applied migration: %s.test_execution_set.runner_display_name", s)
        cur.execute(
            f"""
            CREATE INDEX IF NOT EXISTS idx_test_execution_set_runner_account_id
            ON {s}.test_execution_set (runner_account_id)
            WHERE runner_account_id IS NOT NULL AND trim(runner_account_id) <> ''
            """
        )


def _count_execution_rows(conn, schema: str) -> int:
    if not _table_exists(conn, schema, "test_execution_set"):
        return 0
    s = _safe_schema_name(schema)
    with conn.cursor() as cur:
        cur.execute(f"SELECT COUNT(*)::int AS n FROM {s}.test_execution_set")
        row = cur.fetchone()
    return int((row or {}).get("n") or 0)


def resolve_search_path_schema(conn) -> str:
    """Pick schema with dashboard tables; prefer the one that has the most execution rows."""
    global _active_schema
    if _active_schema:
        return _active_schema

    preferred = _safe_schema_name(get_settings().PG_SCHEMA or "qa_agent")
    ordered: list[str] = []
    seen: set[str] = set()
    for candidate in (preferred, "public", "qa_agent"):
        if candidate not in seen:
            seen.add(candidate)
            ordered.append(candidate)

    best_schema = preferred
    best_count = -1
    for schema in ordered:
        count = _count_execution_rows(conn, schema)
        if count > best_count:
            best_count = count
            best_schema = schema

    if best_count >= 0:
        _active_schema = best_schema
        logger.info(
            "Postgres search_path schema resolved to %s (%s execution rows)",
            best_schema,
            best_count,
        )
        return best_schema

    _active_schema = preferred
    return preferred


def _bootstrap_statements(schema: str) -> tuple[str, ...]:
    s = _safe_schema_name(schema)
    return (
        f"CREATE SCHEMA IF NOT EXISTS {s}",
        f"""
        CREATE TABLE IF NOT EXISTS {s}.jira_details (
            oid UUID PRIMARY KEY,
            key TEXT UNIQUE,
            summary TEXT,
            description TEXT,
            jira_base_url TEXT,
            status TEXT,
            assignee TEXT,
            reporter TEXT,
            created TIMESTAMPTZ,
            updated TIMESTAMPTZ,
            labels TEXT[],
            comments JSONB,
            attachments JSONB,
            jira_internal_id TEXT,
            epic_id TEXT,
            epic_name TEXT,
            created_at TIMESTAMPTZ,
            updated_at TIMESTAMPTZ
        )
        """,
        f"""
        CREATE TABLE IF NOT EXISTS {s}.test_execution_set (
            oid UUID PRIMARY KEY,
            jira_details_id UUID REFERENCES {s}.jira_details(oid),
            execution_uid TEXT UNIQUE NOT NULL,
            request_json JSONB,
            response_json JSONB,
            returncode INT,
            stdout TEXT,
            stderr TEXT,
            api_base_url TEXT,
            request_id TEXT,
            task_id TEXT,
            thread_id TEXT,
            started_at TIMESTAMPTZ,
            finished_at TIMESTAMPTZ,
            duration_ms BIGINT,
            notes TEXT,
            created_at TIMESTAMPTZ,
            updated_at TIMESTAMPTZ
        )
        """,
        f"""
        CREATE TABLE IF NOT EXISTS {s}.test_case (
            oid UUID PRIMARY KEY,
            name TEXT,
            method TEXT,
            endpoint TEXT,
            execution_uid TEXT,
            payloads JSONB,
            expected_status INT,
            assertions TEXT[],
            intent_hash TEXT UNIQUE,
            status TEXT,
            comments TEXT,
            created_at TIMESTAMPTZ,
            updated_at TIMESTAMPTZ
        )
        """,
        f"CREATE INDEX IF NOT EXISTS idx_test_execution_set_jira_details_id ON {s}.test_execution_set(jira_details_id)",
        f"CREATE INDEX IF NOT EXISTS idx_test_execution_set_started_at ON {s}.test_execution_set(started_at)",
        f"CREATE INDEX IF NOT EXISTS idx_test_execution_set_finished_at ON {s}.test_execution_set(finished_at)",
        f"CREATE INDEX IF NOT EXISTS idx_test_case_execution_uid ON {s}.test_case(execution_uid)",
        f"CREATE INDEX IF NOT EXISTS idx_jira_details_key ON {s}.jira_details(key)",
        f"CREATE INDEX IF NOT EXISTS idx_jira_details_epic_name ON {s}.jira_details(epic_name)",
    )


def ensure_dashboard_schema(force: bool = False) -> str:
    """Create configured schema + core tables if missing. Returns active schema name."""
    global _schema_ready, _active_schema
    if _schema_ready and not force:
        return get_active_schema()

    # Import here to avoid circular import at module load.
    from app.db import get_connection

    schema = _safe_schema_name(get_settings().PG_SCHEMA or "qa_agent")

    try:
        with get_connection() as conn:
            resolved = resolve_search_path_schema(conn)
            if _table_exists(conn, resolved, "test_execution_set"):
                _apply_additive_migrations(conn, resolved)
                _active_schema = resolved
                _schema_ready = True
                return resolved

            with conn.cursor() as cur:
                for stmt in _bootstrap_statements(schema):
                    cur.execute(stmt.strip())
            _apply_additive_migrations(conn, schema)
            _active_schema = schema
            logger.info("Dashboard schema bootstrapped (schema=%s)", schema)
            _schema_ready = True
            return schema
    except Exception as exc:
        _schema_ready = False
        _active_schema = None
        logger.exception("ensure_dashboard_schema_failed: %s", exc)
        raise

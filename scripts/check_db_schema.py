"""Check Postgres QA tables and run dashboard schema bootstrap."""
from __future__ import annotations

import sys

from app.config import get_settings
from app.db_schema import ensure_dashboard_schema

import psycopg
from psycopg.rows import dict_row


def main() -> int:
    s = get_settings()
    print(f"PG: host={s.PG_HOST} db={s.PG_DB} user={s.PG_USER} schema={s.PG_SCHEMA}")
    try:
        ensure_dashboard_schema()
        print("ensure_dashboard_schema: OK")
    except Exception as exc:
        print(f"ensure_dashboard_schema: FAILED — {exc}")
        return 1

    conn = psycopg.connect(
        host=s.PG_HOST,
        dbname=s.PG_DB,
        user=s.PG_USER,
        password=s.PG_PASSWORD,
        port=int(s.PG_PORT or 5432),
        row_factory=dict_row,
    )
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT table_schema, table_name
            FROM information_schema.tables
            WHERE table_name IN ('test_execution_set', 'jira_details', 'test_case')
            ORDER BY 1, 2
            """
        )
        rows = cur.fetchall()
    conn.close()
    if not rows:
        print("No QA tables found in any schema.")
        return 1
    for r in rows:
        print(f"  {r['table_schema']}.{r['table_name']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

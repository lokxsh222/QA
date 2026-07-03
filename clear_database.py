#!/usr/bin/env python3
"""Clear all QA-related data from the database for a clean slate.

Run from the QA-Agent repo root (same folder as this file), with a venv that has
QA-Agent-Backend dependencies (psycopg, pydantic-settings), e.g.:

    .\\.venv\\Scripts\\python.exe clear_database.py

Uses PG_* from the environment. Loads the first existing file among:
  - <repo>/.env
  - <repo>/QA-Agent-Backend/.env
"""
from __future__ import annotations

import logging
import os
import sys
from pathlib import Path

# --- path + env (must run before importing app.*) ---------------------------------
_script_dir = Path(__file__).resolve().parent
_repo_root = _script_dir
_backend_dir = _repo_root / "QA-Agent-Backend"
if not _backend_dir.is_dir():
    print(f"Error: expected backend at {_backend_dir}", file=sys.stderr)
    sys.exit(1)
_backend_str = str(_backend_dir)
if _backend_str not in sys.path:
    sys.path.insert(0, _backend_str)


def _load_env_file(path: Path) -> None:
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


# Prefer repo-root .env, then backend .env (do not override vars already set in shell)
for _candidate in (_repo_root / ".env", _backend_dir / ".env"):
    _load_env_file(_candidate)

from app.config import get_settings  # noqa: E402
from app.db import DBError, get_connection  # noqa: E402

get_settings.cache_clear()

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logger = logging.getLogger("clear_db")


def clear_database() -> None:
    """Truncate jira_details, test_case, test_execution_set, jira_feature_source."""
    try:
        with get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    TRUNCATE TABLE
                        public.test_execution_set,
                        public.test_case,
                        public.jira_feature_source,
                        public.jira_details
                    CASCADE;
                """)
        logger.info(
            "database_cleared tables=%s",
            [
                "jira_details",
                "test_case",
                "test_execution_set",
                "jira_feature_source",
            ],
        )
        print("Database cleared successfully.")
    except DBError as e:
        logger.error("db_error: %s", e)
        print(f"Error: {e}", file=sys.stderr)
        raise
    except Exception as e:
        logger.error("unexpected_error: %s", e)
        print(f"Error: {e}", file=sys.stderr)
        raise


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Clear all QA data from the database")
    parser.add_argument("--yes", "-y", action="store_true", help="Skip confirmation prompt")
    args = parser.parse_args()

    if not args.yes:
        print(
            "This will DELETE all data from jira_details, test_case, "
            "test_execution_set, and jira_feature_source."
        )
        try:
            reply = input("Are you sure? [y/N] ").strip().lower()
        except EOFError:
            reply = "n"
        if reply not in ("y", "yes"):
            print("Aborted.")
            sys.exit(0)

    try:
        clear_database()
    except Exception:
        sys.exit(1)

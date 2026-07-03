"""Unit tests for jira_feature_source DB helpers (no live Postgres)."""

from unittest.mock import MagicMock

import pytest

from app.db import DBError, get_jira_feature_sources, replace_jira_feature_sources


def test_get_jira_feature_sources_requires_jira_key():
    with pytest.raises(DBError, match="jira_key"):
        get_jira_feature_sources("")


def test_replace_jira_feature_sources_requires_jira_key():
    conn = MagicMock()
    with pytest.raises(DBError, match="jira_key"):
        replace_jira_feature_sources(conn, "", [("a.feature", "x")])


def test_replace_jira_feature_sources_delete_then_inserts_only_feature_files():
    conn = MagicMock()
    cur = MagicMock()
    cm = MagicMock()
    cm.__enter__.return_value = cur
    cm.__exit__.return_value = None
    conn.cursor.return_value = cm

    replace_jira_feature_sources(
        conn,
        "PROJ-42",
        [("readme.txt", "no"), ("first.feature", "Feature: A\n"), ("second.feature", "Feature: B\n")],
    )

    assert cur.execute.call_count == 3
    first_sql = cur.execute.call_args_list[0][0][0].strip()
    assert first_sql.startswith("DELETE FROM public.jira_feature_source")
    inserts = [c[0][1] for c in cur.execute.call_args_list[1:]]
    assert inserts[0]["fn"] == "first.feature"
    assert inserts[0]["c"] == "Feature: A\n"
    assert inserts[1]["fn"] == "second.feature"
    assert inserts[1]["jk"] == "PROJ-42"


def test_replace_jira_feature_sources_second_call_overwrites_same_file_name():
    conn = MagicMock()
    cur = MagicMock()
    cm = MagicMock()
    cm.__enter__.return_value = cur
    cm.__exit__.return_value = None
    conn.cursor.return_value = cm

    replace_jira_feature_sources(conn, "K-1", [("only.feature", "v1")])
    assert cur.execute.call_count == 2
    replace_jira_feature_sources(conn, "K-1", [("only.feature", "v2")])
    assert cur.execute.call_count == 4
    last_params = cur.execute.call_args_list[-1][0][1]
    assert last_params["c"] == "v2"

"""Unit tests for dashboard metrics SQL helpers (no live DB required)."""

from __future__ import annotations

from app.db_dashboard_metrics import DashboardMetricsFilters, _build_filter_sql


def test_build_filter_sql_empty():
    clause, params = _build_filter_sql(DashboardMetricsFilters())
    assert clause == ""
    assert params == {}


def test_build_filter_sql_time_and_project():
    clause, params = _build_filter_sql(
        DashboardMetricsFilters(
            range_start="2026-01-01T00:00:00Z",
            projects=["Payments Reconciliation"],
        )
    )
    assert "range_start" in clause
    assert "epic_name" in clause
    assert params["range_start"] == "2026-01-01T00:00:00Z"
    assert params["projects"] == ["Payments Reconciliation"]

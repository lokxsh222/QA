"""Tests for Gherkin scenario counts on qa_reuse_summary enrichment."""

from app.jira_feature_file_payloads import (
    count_gherkin_scenarios_in_file_payloads,
    enrich_qa_reuse_summary_with_scenario_counts,
)

_TWO_SCENARIOS = (
    "Feature: F\n"
    "  Scenario: A\n"
    '    Given the request method is "GET"\n'
    "  Scenario: B\n"
    '    Given the request method is "POST"\n'
)


def test_count_gherkin_scenarios_in_file_payloads():
    files = [{"path": "x.feature", "content": _TWO_SCENARIOS}]
    assert count_gherkin_scenarios_in_file_payloads(files) == 2
    assert count_gherkin_scenarios_in_file_payloads([]) == 0
    assert count_gherkin_scenarios_in_file_payloads([{"path": "x", "content": ""}]) == 0


def test_enrich_all_db_when_new_intents_zero():
    summary = {"reused": 99, "new": 0, "coverage_sufficient": True}
    files = [{"path": "a.feature", "content": _TWO_SCENARIOS}]
    out = enrich_qa_reuse_summary_with_scenario_counts(summary, files)
    assert out["reused_scenarios"] == 2
    assert out["new_scenarios"] == 0
    assert out["reused"] == 99


def test_enrich_proportional_when_mixed_intents():
    summary = {"reused": 40, "new": 20, "coverage_sufficient": False}
    # 9 scenarios; 40/60 reused -> expect round(9 * 40/60) = 6
    content = "Feature: F\n" + "".join(f"  Scenario: S{i}\n    Given x\n" for i in range(9))
    files = [{"path": "m.feature", "content": content}]
    out = enrich_qa_reuse_summary_with_scenario_counts(summary, files)
    assert out["reused_scenarios"] + out["new_scenarios"] == 9
    assert out["reused_scenarios"] == 6
    assert out["new_scenarios"] == 3


def test_enrich_zero_scenarios():
    summary = {"reused": 5, "new": 1, "coverage_sufficient": False}
    out = enrich_qa_reuse_summary_with_scenario_counts(summary, [])
    assert out["reused_scenarios"] == 0
    assert out["new_scenarios"] == 0

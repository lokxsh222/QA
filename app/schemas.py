from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class DashboardExecutionOption(BaseModel):
    execution_uid: str
    jira_issue_key: str | None = None
    status: str | None = None
    started_at: str | None = None
    finished_at: str | None = None


class ProjectDashboardMetricsRow(BaseModel):
    """Per-Jira-project rollups for the Projects table (see GET /api/qa/dashboard/project-metrics)."""

    project_key: str
    tests_generated: int = 0
    pass_rate_pct: int | None = None
    last_execution_at: str | None = None


class ProjectRunnerDashboardMetricsRow(BaseModel):
    """Per Jira project + test runner rollups (see GET /api/qa/dashboard/project-runner-metrics)."""

    project_key: str
    runner_group: str
    runner_account_id: str | None = None
    runner_display_name: str
    stories_run: int = 0
    executions_run: int = 0
    tests_generated: int = 0
    total_tests: int = 0
    passed_tests: int = 0
    pass_rate_pct: int | None = None
    last_execution_at: str | None = None
    latest_execution_uid: str | None = None


class StoryRunnerExecutionRow(BaseModel):
    """One row per execution_uid for Projects drill-down (GET /api/qa/dashboard/story-runner-executions)."""

    project_key: str
    runner_group: str
    runner_account_id: str | None = None
    runner_display_name: str
    story_key: str | None = None
    story_summary: str | None = None
    execution_uid: str
    started_at: str | None = None
    finished_at: str | None = None
    run_at: str | None = None
    returncode: int | None = None
    total_tests: int = 0
    passed_tests: int = 0
    failed_tests: int = 0


class ExecutionReportTestCaseRow(BaseModel):
    name: str | None = None
    method: str | None = None
    endpoint: str | None = None
    status: str | None = None
    comments: str | None = None


class ExecutionReportPayload(BaseModel):
    """Full execution report for download / debugging (GET /api/qa/dashboard/execution-report)."""

    execution_uid: str
    project_key: str | None = None
    story_key: str | None = None
    story_summary: str | None = None
    runner_group: str
    runner_account_id: str | None = None
    runner_display_name: str
    started_at: str | None = None
    finished_at: str | None = None
    duration_ms: int | None = None
    returncode: int | None = None
    api_base_url: str | None = None
    request_id: str | None = None
    task_id: str | None = None
    thread_id: str | None = None
    stdout: str = ""
    stderr: str = ""
    stdout_truncated: bool = False
    stderr_truncated: bool = False
    log_max_chars_applied: int = 0
    test_cases: list[ExecutionReportTestCaseRow] = Field(default_factory=list)


class DashboardFeatureRow(BaseModel):
    name: str
    passed: int = 0
    failed: int = 0
    pending: int = 0


class DashboardStatusRow(BaseModel):
    status: str
    value: int


class DashboardMethodRow(BaseModel):
    method: str
    count: int


class DashboardCards(BaseModel):
    total_tests: int = 0
    test_scenarios: int = 0
    test_steps: int = 0
    success_rate: int = 0
    passed: int = 0
    failed: int = 0
    pending: int = 0


class DashboardSummaryPayload(BaseModel):
    execution_uid: str
    cards: DashboardCards
    chart_data: list[DashboardFeatureRow] = Field(default_factory=list)
    test_case_status_data: list[DashboardStatusRow] = Field(default_factory=list)
    test_case_method_data: list[DashboardMethodRow] = Field(default_factory=list)


class DashboardMetricsHints(BaseModel):
    avgTestCaseQuality: str = ""
    requirementReadiness: str = ""
    projectsExecuted: str = ""
    totalCasesExecuted: str = ""
    totalStories: str = ""
    generatedTests: str = ""
    testsExecuted: str = ""
    passRate: str = ""
    bugsFound: str = ""
    qaConfidence: str = ""


class DashboardBugSeverity(BaseModel):
    critical: int = 0
    high: int = 0
    medium: int = 0
    low: int = 0


class DashboardMetricsPayload(BaseModel):
    avgTestCaseQuality: float = 0.0
    requirementReadiness: float = 0.0
    projectsExecuted: int = 0
    totalCasesExecuted: int = 0
    totalStories: int = 0
    generatedTests: int = 0
    testsExecuted: int = 0
    passRate: float = 0.0
    bugsFound: int = 0
    qaConfidence: float = 0.0
    hints: DashboardMetricsHints = Field(default_factory=DashboardMetricsHints)
    bugSeverity: DashboardBugSeverity = Field(default_factory=DashboardBugSeverity)
    chart_data: list[dict[str, Any]] = Field(default_factory=list)
    test_case_status_data: list[DashboardStatusRow] = Field(default_factory=list)


class TestCaseSummary(BaseModel):
    oid: str
    name: str | None = None
    method: str | None = None
    endpoint: str | None = None
    expected_status: int | None = None
    payloads: dict[str, Any] | list[Any] | None = None
    last_status: str | None = None
    execution_uid: str | None = None
    assertions: list[str] = Field(default_factory=list)
    request_json: dict[str, Any] | None = None
    response_json: dict[str, Any] | None = None


class TestCaseListResponse(BaseModel):
    test_cases: list[TestCaseSummary] = Field(default_factory=list)


class MaterializeFromDbRequest(BaseModel):
    session_id: str
    story_id: str
    issue_key: str


class OrchestrateRequest(BaseModel):
    request_id: str
    task_id: str
    thread_id: str
    session_id: str
    story_id: str
    api_base_url: str
    user_text: str
    issue_key: str | None = Field(
        default=None,
        description="Jira issue key when merging saved DB tests (e.g. PROJ-123).",
    )
    qa_merge_saved_tests: bool = Field(
        default=False,
        description="When true, test-case subagent runs coverage + optional gap-fill merge using db_test_case_rows.",
    )
    db_test_case_rows: list[dict[str, Any]] | None = Field(
        default=None,
        description="Optional rows from GET /api/jira/issue/.../test_cases; BFF can inject if omitted.",
    )
    qa_generation_refinement: str | None = Field(
        default=None,
        description="Optional user instructions appended to test-case generation (e.g. more negative tests).",
    )
    qa_refinement_target_types: list[str] | None = Field(
        default=None,
        description="Scoped refinement kinds: positive, negative, edge (governance regenerate).",
    )
    qa_accumulate_intents: bool = Field(
        default=False,
        description="When true with prior_intent_plan, merge new LLM intents with prior (refinement add-on).",
    )
    prior_intent_plan: list[dict[str, Any]] | None = Field(
        default=None,
        description="Prior intent_plan JSON from a previous orchestration run for the same story.",
    )
    qa_scenario_ai_edit: dict[str, Any] | None = Field(
        default=None,
        description=(
            "Per-scenario AI Edit: pass scenario_name, scenario_gherkin, optional feature_file. "
            "Requires non-empty prior_intent_plan and qa_generation_refinement; test-case generation "
            "reuses the normal prompt plus Behave step contract, this scenario, and instructions."
        ),
    )
    qa_staged_merge_preview: bool = Field(
        default=False,
        description=(
            "When true (typically with qa_merge_saved_tests), skip clearing story feature files and "
            "skip persisting orchestration artifacts; response includes additional_intent_plan and "
            "additional_files for review before POST /api/qa/merge-staged-features."
        ),
    )
    code_aware_enabled: bool = Field(
        default=False,
        description="When true with repo_url, BFF calls Code Reader before superagent orchestration.",
    )
    repo_url: str | None = Field(
        default=None,
        description="GitHub repository URL for code-aware scanning.",
    )
    branch: str | None = Field(
        default=None,
        description="Optional branch override for code-aware scanning.",
    )
    scan_mode: str | None = Field(
        default="codebase",
        description="Code Reader scan mode: feature, codebase, or tree.",
    )
    target_layer: str | None = Field(
        default=None,
        description="Code Reader target layer: frontend or backend.",
    )
    selected_files: list[str] | None = Field(
        default=None,
        description="Optional explicit file paths for codebase scan.",
    )
    github_token: str | None = Field(
        default=None,
        description="Optional GitHub PAT for private repo scan (not persisted by BFF).",
    )
    bitbucket_username: str | None = Field(
        default=None,
        description="Optional Bitbucket username for private repo scan.",
    )
    bitbucket_app_password: str | None = Field(
        default=None,
        description="Optional Bitbucket app password for private repo scan.",
    )
    code_scan_md: str | None = Field(
        default=None,
        description="Pre-fetched code scan markdown; when set, BFF skips Code Reader invoke.",
    )
    code_scan_inventory: dict[str, Any] | None = Field(default=None)
    code_scan_repo: dict[str, Any] | None = Field(default=None)
    scanned_file_count: int | None = Field(default=None)
    prior_art_found: list[str] | None = Field(default=None)


class CodeScanBranchesRequest(BaseModel):
    repo_url: str = Field(..., min_length=1, description="GitHub or Bitbucket repository URL")
    github_token: str | None = Field(
        default=None,
        description="Optional GitHub PAT for private repositories.",
    )
    bitbucket_username: str | None = Field(
        default=None,
        description="Optional Bitbucket username for private repositories.",
    )
    bitbucket_app_password: str | None = Field(
        default=None,
        description="Optional Bitbucket app password for private repositories.",
    )


class CodeScanBranchesResponse(BaseModel):
    branches: list[str] = Field(default_factory=list)
    default_branch: str = ""


class CodeScanRequest(BaseModel):
    repo_url: str = Field(..., min_length=1, description="GitHub or Bitbucket repository URL")
    branch: str | None = Field(default="main", description="Branch to scan")
    scan_mode: str | None = Field(default="codebase", description="Code Reader scan mode")
    target_layer: str | None = Field(
        default=None,
        description="Code Reader target layer: frontend or backend.",
    )
    github_token: str | None = Field(default=None)
    bitbucket_username: str | None = Field(default=None)
    bitbucket_app_password: str | None = Field(default=None)


class CodeScanResponse(BaseModel):
    summary: dict[str, Any] = Field(default_factory=dict)
    scan_fields: dict[str, Any] = Field(
        default_factory=dict,
        description="Full Code Reader fields for reuse in orchestrate without re-scanning.",
    )


class MergeStagedFeaturesRequest(BaseModel):
    """Apply preview-only Gherkin from a staged merge into the session story workspace."""

    session_id: str
    story_id: str
    files: list[dict[str, Any]] = Field(
        default_factory=list,
        description="Same shape as orchestration output files: path + content (Behave .feature text).",
    )


class OrchestrationMetadataPublic(BaseModel):
    execution_id: str | None = None
    workflow_id: str | None = None
    lifecycle_state: str | None = None
    visited_nodes: list[str] = Field(default_factory=list)
    total_duration: float | None = None
    node_durations: dict[str, float] = Field(default_factory=dict)


class OrchestrateResponse(BaseModel):
    output: dict[str, Any]
    metadata: OrchestrationMetadataPublic | None = None
    context: dict[str, Any] = Field(default_factory=dict)
    errors: list[Any] = Field(default_factory=list)
    warnings: list[Any] = Field(default_factory=list)


class RunTestsSummary(BaseModel):
    total: int = 0
    passed: int = 0
    failed: int = 0
    skipped: int = 0


class RunTestsPersistence(BaseModel):
    persisted: bool = False
    execution_uid: str | None = None
    summary: RunTestsSummary = Field(default_factory=RunTestsSummary)
    stories: list[dict[str, Any]] = Field(default_factory=list)
    reason: str | None = None
    error: str | None = None


class RunTestsRequest(BaseModel):
    task_id: str | None = None
    request_id: str | None = None
    session_id: str
    story_id: str | None = None
    issue_key: str | None = Field(
        default=None,
        description="Jira issue key for DB linkage when persisting execute results.",
    )
    issue_keys: list[str] | None = Field(
        default=None,
        description="Optional list of Jira keys when persisting multi-story execute results.",
    )
    persist_results: bool = Field(
        default=True,
        description="When true (default), upsert results to Postgres after Behave completes.",
    )
    story_ids: list[str] | None = Field(
        default=None,
        description=(
            "When non-empty, Behave runs only `behave/features/<session>/<story_id>/` for each id. "
            "When omitted or empty, all `.feature` files under the session folder run (retest / legacy)."
        ),
    )
    scenario_names: list[str] | None = Field(
        default=None,
        description=(
            "When non-empty, Behave is invoked with one `-n <name>` per entry (substring match on scenario names). "
            "Use with `story_ids` to avoid scanning unrelated stories."
        ),
    )
    api_base_url: str


class RunTestsResponse(BaseModel):
    returncode: int
    stdout: str
    stderr: str
    run_id: str
    report_json_path: str | None = None
    duration_ms: int | None = None
    run_meta: dict[str, Any] = Field(default_factory=dict)
    execution_uid: str | None = None
    summary: RunTestsSummary | None = None
    persistence: RunTestsPersistence | None = None


class PersistExecutionResultsRequest(BaseModel):
    """Re-sync session Behave report.json → Postgres without re-running Behave."""

    session_id: str
    story_ids: list[str] | None = None
    issue_key: str | None = None
    issue_keys: list[str] | None = None


class PersistExecutionResultsResponse(RunTestsPersistence):
    """Same shape as stream ``done.persistence`` plus optional per-story outcomes."""

    pass


class SaveBehaveReportRequest(BaseModel):
    """Write Behave JSON report (+ optional run_meta) into the session workspace for publish/upload."""

    session_id: str
    report: Any
    run_meta: dict[str, Any] | None = None


class PublishFailedBehaveBugsRequest(BaseModel):
    """Body for POST /api/jira/publish-failed-bugs."""

    story_key: str
    session_id: str
    behave_report: Any | None = Field(
        default=None,
        description=(
            "Behave JSON snapshot (e.g. client-merged after partial reruns). "
            "When set, failures are read from this payload instead of session report.json."
        ),
    )

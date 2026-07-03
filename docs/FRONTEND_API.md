# Frontend API reference — QA-Agent-Backend

This document lists every HTTP endpoint exposed by the BFF so you can wire the React (or other) client without reading the Python modules.

**Base URL:** Configure your frontend to call whatever host/port serves this app (for example `http://localhost:8080` if you run `uvicorn app.main:app --port 8080`). All paths below are relative to that origin.

**Vite (QA-Agent-Frontend):** For local dev, [QA-Agent-Frontend/vite.config.ts](../../QA-Agent-Frontend/vite.config.ts) proxies `/api` and `/health` to the BFF (default `http://127.0.0.1:8080`, overridable with `BACKEND_PORT` / `VITE_PROXY_TARGET`). For production when the UI is on another origin, set `VITE_API_BASE` to the BFF origin (see [QA-Agent-Frontend/.env.example](../../QA-Agent-Frontend/.env.example)).

**CORS:** Set server env `CORS_ORIGINS` to `*` for local dev, or to a comma-separated list of allowed origins in production (e.g. `https://app.example.com,http://localhost:3000`).

**Content type:** Use `Content-Type: application/json` on `POST` bodies unless noted.

**Auth:** There is no JWT/API-key middleware on the BFF in the current build; protect this service at the network edge (reverse proxy, private network) before exposing it publicly.

---

## Quick index

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Liveness |
| POST | `/api/qa/orchestrate` | Run full QA pipeline (superagent) + write `.feature` files |
| GET | `/api/qa/dashboard/executions` | List execution runs for dashboard |
| GET | `/api/qa/dashboard/metrics` | Aggregated KPI cards (filters: `range_start`, `project`, `domains`, `platforms`) |
| GET | `/api/dashboard/metrics` | Alias of `/api/qa/dashboard/metrics` |
| GET | `/api/qa/dashboard/summary` | Dashboard charts/cards for one run |
| GET | `/api/qa/dashboard/project-metrics` | Per-Jira-project rollups for the Projects table |
| GET | `/api/qa/dashboard/project-runner-metrics` | Per project + test runner rollups (Projects drill-down) |
| GET | `/api/qa/dashboard/story-runner-executions` | Per story + per execution rows (Projects user-level drill-down) |
| GET | `/api/qa/dashboard/execution-report` | One execution: metadata, truncated stdout/stderr, test cases |
| GET | `/api/qa/data` | Preview snapshot (Jira or manual) |
| OPTIONS | `/api/qa/upload` | CORS preflight helper |
| POST | `/api/qa/upload` | Ingest snapshot into Postgres |
| GET | `/api/jira/issue/{issue_key}/test_cases` | Test cases for a Jira key |
| GET | `/api/jira/issue/{issue_key}/diagnostics` | DB/Jira linkage diagnostics |
| POST | `/api/xray/upload` | Create Jira Test Execution + Test issues (Xray-style flow) |
| GET | `/api/jira/issue/{issue_key}` | Full Jira issue for display (browse) |
| GET | `/api/jira/projects` | List Jira projects |
| GET | `/api/jira/projects/{project_key}/issue-counts` | JQL totals: epics, stories, open bugs |
| GET | `/api/jira/projects/{project_key}/epics` | Epics in project |
| GET | `/api/jira/projects/{project_key}/sprints/active` | Active sprints (Jira Agile boards) |
| GET | `/api/jira/projects/{project_key}/statuses` | Statuses for project |
| POST | `/api/jira/stories` | Stories for selected epics (body: `epic_keys`, optional `status`, optional `sprint_id`) |
| POST | `/api/qa/run-tests` | Run Behave in workspace (replaces legacy JSON-RPC `RunTests`) |
| GET | `/api/qa/reports/latest` | Latest `report.json` for a session |
| GET | `/api/features/download/all` | Zip of `*.feature` files for a session story |

---

## GET `/health`

**Purpose:** Process is up.

**Response:** `200` — JSON object, e.g. `{ "status": "ok", "service": "qa-agent-backend" }`.

---

## POST `/api/qa/orchestrate`

**Purpose:** Runs the **full pipeline** (endpoint filtering → test case generation → feature creation) by calling the **superagent** JSON-RPC `agent.execute`. On success, the BFF writes any returned Gherkin files under `WORKSPACE_ROOT` using paths in `output.files`, then returns a **trimmed** JSON payload (no `agent_outputs` / `shared_state`).

**Request body (JSON):**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `request_id` | string | yes | Correlates logs across systems |
| `task_id` | string | yes | Task identifier |
| `thread_id` | string | yes | Thread / conversation id |
| `session_id` | string | yes | Workspace session (directory under `behave/features/`) |
| `story_id` | string | yes | Story slug under that session |
| `api_base_url` | string | yes | Base URL of the system under test (OpenAPI + HTTP sampling) |
| `user_text` | string | yes | Spec / story text (same role as legacy graph `user_text`; subagents map to internal `spec_text`) |

**Optional headers (forwarded into superagent `context`):**

- `x-correlation-id` or `X-Correlation-ID`
- `x-request-id` or `X-Request-ID`

**Success:** `200` — JSON with:

- `output` — merged pipeline result (e.g. `filtered_openapi`, `filtered_sampled_calls`, `intent_plan`, `files`, `manifest`, plus echoed ids and `user_text`). Shape matches superagent accumulated `output` (see repo `QA-Agent-Superagent/reports/E2E_FULL_PIPELINE_RUN_LATEST.md` §4a).
- `metadata` — subset: `execution_id`, `workflow_id`, `lifecycle_state`, `visited_nodes`, `total_duration`, `node_durations` (may be `null` if absent).
- `context` — object returned by orchestration.
- `errors`, `warnings` — arrays (often empty).

**Errors:**

- `400` — Invalid body (validation) or bad file paths when persisting (`detail.message`).
- `502` — Superagent JSON-RPC error or orchestration failure (default for unknown RPC codes). `detail` is an object: `message`, `code`, `data`.

**Backend env:** `SUPERAGENT_URL`, `SUPERAGENT_RPC_TIMEOUT_SECONDS`, `WORKSPACE_ROOT`. The stack behind the superagent (subagents, LLM keys, SUT) must be running for a successful run.

---

## GET `/api/qa/dashboard/executions`

**Purpose:** Returns rows from Postgres for populating a run picker / timeline.

**Query parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `range_start` | string (ISO timestamp) | no | If set, filters runs with `finished_at` / `started_at` / etc. ≥ this time |

**Success:** `200` — JSON array of objects:

- `execution_uid` (string)
- `jira_test_execution_key` (string or null)
- `jira_issue_key` (string or null)
- `status` (string or null)
- `started_at`, `finished_at` (string or null, ISO)

**Errors:** `500` — DB or server error (`detail` string).

**Backend env:** Postgres (`PG_*`) must be configured and schema applied.

---

## GET `/api/qa/dashboard/summary`

**Purpose:** Aggregate dashboard payload for a single execution (cards, charts, method/status breakdown).

**Query parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `execution_uid` | string | yes | Run identifier from `/dashboard/executions` |

**Success:** `200` — JSON:

- `execution_uid`
- `cards` — `total_tests`, `test_scenarios`, `test_steps`, `success_rate`, `passed`, `failed`, `pending`
- `chart_data` — array of `{ name, passed, failed, pending }`
- `test_case_status_data` — array of `{ status, value }`
- `test_case_method_data` — array of `{ method, count }`

**Errors:**

- `400` — Missing `execution_uid`
- `404` — No execution found (`detail` string)
- `500` — Other failure

**Backend env:** Postgres + `WORKSPACE_ROOT` (fallback may read Behave `report.json` under the session when DB payload lacks cached dashboard).

---

## GET `/api/qa/dashboard/project-metrics`

**Purpose:** Return rolled-up metrics for one or more **Jira project keys** (e.g. `PROJ`), for the Projects list. Data comes from Postgres: `test_execution_set` → `jira_details` (story issue keys like `PROJ-123`) and `test_case`.

**Query parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `projects` | string (repeatable) | yes* | One or more Jira project keys, e.g. `?projects=PROJ&projects=DEMO`. Omit or send empty → `200` with `[]` (no unbounded scan). |

\*At least one non-blank value must be present; otherwise the response is an empty array.

**v1 semantics:**

| Field | Definition |
|-------|------------|
| `project_key` | Uppercased text before the first `-` in `jira_details.key` (standard `PROJ-123` issue keys). |
| `tests_generated` | `COUNT(DISTINCT test_case.intent_hash)` for all test rows whose execution is tied to a story in that project. |
| `pass_rate_pct` | `round(100 * passed / total)` over **test_case** rows for the **latest** execution in that project only (latest by `COALESCE(finished_at, started_at, updated_at, created_at)`). `null` when the latest run has no test rows or zero total. |
| `last_execution_at` | ISO timestamp of that latest execution. |

**Success:** `200` — JSON array of `{ "project_key", "tests_generated", "pass_rate_pct", "last_execution_at" }`. Projects with no DB activity are omitted (the UI keeps placeholders).

The **QA Agent frontend** derives **QA confidence** (0–100) on the Projects table from `pass_rate_pct` and Jira **open bugs** for that row: `round(pass_rate_pct * 0.72 + 22 - min(35, floor(open_bugs * 1.5)))`, clamped to `[0, 100]`; when `pass_rate_pct` is null, confidence is `0`.

**Errors:** `500` — DB or server error (`detail` string).

**Backend env:** Postgres (`PG_*`) must be configured and schema applied.

---

## GET `/api/qa/dashboard/project-runner-metrics`

**Purpose:** Return rolled-up metrics per **Jira project key** and **test runner** (Jira OAuth `accountId` / `displayName` stored on `test_execution_set` at upload time), for the Projects page when one or more projects are selected.

**Query parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `projects` | string (repeatable) | yes* | Same as `/dashboard/project-metrics`. |

\*At least one non-blank value must be present; otherwise the response is an empty array.

**v1 semantics:**

| Field | Definition |
|-------|------------|
| `project_key` | Uppercased text before the first `-` in `jira_details.key`. |
| `runner_group` | Stable grouping: `runner_account_id`, else `runner_display_name`, else `UNKNOWN` (legacy rows without runner). |
| `runner_account_id` | Jira `accountId` when present. |
| `runner_display_name` | Display label (Jira display name, or account id, or `Unknown`). |
| `stories_run` | `COUNT(DISTINCT jira_details.key)` with at least one execution in that group. |
| `executions_run` | Distinct `execution_uid` in that group. |
| `tests_generated` | `COUNT(DISTINCT test_case.intent_hash)` for test cases tied to those executions. |
| `total_tests` / `passed_tests` | Row counts over `test_case` in the group. |
| `pass_rate_pct` | `round(100 * passed_tests / total_tests)` over **all** test cases in the group (`null` if no tests). |
| `last_execution_at` | Newest run timestamp in the group. |
| `latest_execution_uid` | `execution_uid` of that newest run. |

**Success:** `200` — JSON array of objects matching `ProjectRunnerDashboardMetricsRow`.

**Errors:** `500` — DB or server error (`detail` string).

**Backend env:** Postgres; columns `test_execution_set.runner_account_id`, `runner_display_name` (see `db/migrations/20260522_test_execution_set_runner.sql`).

---

## GET `/api/qa/dashboard/story-runner-executions`

**Purpose:** Return **one row per** `test_execution_set.execution_uid` (each DB upload / run) for the selected Jira projects, with **story** (`jira_details.key`, summary), **runner** identity, and **per-run** test counts. Used by the Projects page to nest activity under each user by story and execution history.

**Query parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `projects` | string (repeatable) | yes* | Same as `/dashboard/project-metrics`. |

\*At least one non-blank value must be present; otherwise the response is an empty array.

**Semantics:** Same project / runner grouping rules as `/dashboard/project-runner-metrics`. `total_tests`, `passed_tests`, and `failed_tests` are computed only from `test_case` rows whose `execution_uid` matches that run.

**Success:** `200` — JSON array of `StoryRunnerExecutionRow` objects (`project_key`, `runner_group`, `runner_account_id`, `runner_display_name`, `story_key`, `story_summary`, `execution_uid`, `started_at`, `finished_at`, `run_at`, `returncode`, `total_tests`, `passed_tests`, `failed_tests`).

**Errors:** `500` — DB or server error (`detail` string).

**Note:** This path reads **`test_execution_set`** (DB ingest / upload pipeline). It is separate from **`/api/qa/user-execution/*`**, which tracks streamed Behave runs in dedicated tables.

---

## GET `/api/qa/dashboard/execution-report`

**Purpose:** Return a single execution’s metadata plus **stdout** and **stderr** (for Markdown / debugging reports) and a compact list of **test cases** for that `execution_uid`.

**Query parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `execution_uid` | string | yes | Logical run id (`test_execution_set.execution_uid`). |

**Log truncation:** Each of `stdout` and `stderr` is capped by server setting **`QA_EXECUTION_LOG_MAX_CHARS`** (default `524288`, clamped between `4096` and `8388608`). When truncated, the string ends with a `[TRUNCATED: ...]` marker and `stdout_truncated` / `stderr_truncated` are `true`. The applied limit is echoed as `log_max_chars_applied`.

**Security:** Logs may contain secrets or PII; treat like other unauthenticated dashboard data and protect the BFF at the network edge.

**Success:** `200` — JSON object matching `ExecutionReportPayload` (`execution_uid`, `project_key`, `story_key`, `story_summary`, runner fields, timestamps, `returncode`, `api_base_url`, `request_id`, `task_id`, `thread_id`, `stdout`, `stderr`, truncation flags, `log_max_chars_applied`, `test_cases`).

**Errors:** `400` if `execution_uid` is missing; `404` if no row exists; `500` on server error.

---

## User-level QA execution analytics (`/api/qa/user-execution/*`)

**Purpose:** Track Behave scenario outcomes **per Jira user** (`accountId`) and **per user story** (workspace story folder / issue key), with cumulative rollups in Postgres. Typical flow: frontend runs `POST /api/qa/run-tests/stream`, then best-effort `POST /api/qa/user-execution/ingest` per story (or use `POST .../run` for a synchronous Behave + ingest).

### POST `/api/qa/user-execution/ingest`

**Body (JSON):**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `user_id` | string | yes | Jira `accountId` or stable user id |
| `user_name` | string | yes | Display name snapshot |
| `user_story_id` | string | yes | Story / issue key (resolved to workspace folder server-side) |
| `session_id` | string | yes | Workspace session id (`report.json` under `behave/reports/<session>/`) |
| `execution_id` | string (UUID) | no | Groups rows for one run; generated if omitted |
| `stdout` / `stderr` | string | no | Stored truncated on summary for the detail UI |
| `behave_report` | JSON | no | Behave report payload; if omitted, server reads `report.json` |
| `project_id` | string | no | Jira project key; defaults from `user_story_id` prefix |

**Success:** `200` — `{ "execution_id", "recorded", "summary" }` where `summary` includes cumulative `total_tests`, `passed`, `failed`, `skipped`, `pass_rate`, `qa_clearance`.

### POST `/api/qa/user-execution/run`

Runs Behave scoped to `user_story_id` (same fields as `POST /api/qa/run-tests` via `UserExecutionRunRequest`) then ingests the session report.

### GET `/api/qa/user-execution/summary`

**Query:** `user_id` (required); optional `user_story_id`, `qa_clearance` (`NOT_READY` \| `READY` \| `BLOCKED`).

**Success:** `200` — `{ "user_id", "user_name", "stories": [ { "user_story_id", "total_tests", "passed", "failed", "skipped", "pass_rate", "qa_clearance", "last_execution_time", "last_execution_id" } ] }`.

### GET `/api/qa/user-execution/history`

**Query:** `user_id` (required); optional `user_story_id`, `execution_id`, `limit` (default 100, max 500), `offset`.

**Success:** `200` — `{ "items": [...], "total", "last_stdout_excerpt", "last_stderr_excerpt" }` (log excerpts from summary when `user_story_id` is set).

**Schema:** Apply migration `db/migrations/20260522_user_execution.sql` (tables under `PG_SCHEMA`, default `qa_agent`).

---

## GET `/api/qa/data`

**Purpose:** **Preview** ingest payload (Jira metadata + assembled `test_cases` + single `execution` shape) **without** writing to the database.

**Query parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `issue_key` | string | no | Jira issue key, e.g. `QA-123` |

**Headers (alternative to query):**

| Header | Description |
|--------|-------------|
| `x-jira-issue-key` | If set (and no `issue_key` query), loads real Jira issue; requires `JIRA_*` env on server |

**Behavior:**

- If `issue_key` **or** `x-jira-issue-key` resolves to a key → server fetches Jira and builds snapshot from workspace reports + feature files.
- Else → uses a synthetic “manual upload” Jira stub and still assembles from workspace.

**Success:** `200` — JSON object with at least `jira_details`, `test_cases`, `executions` (same general shape as upload ingest).

**Errors:** `401` / `404` / `500` from Jira client when Jira is requested but missing config or issue not found.

---

## OPTIONS `/api/qa/upload`

**Purpose:** Simple CORS preflight response.

**Success:** `200` — `{ "ok": true }`

---

## POST `/api/qa/upload`

**Purpose:** Assembles snapshot from workspace (+ optional Jira), **upserts** into Postgres (`jira_details`, `test_case`, `test_execution_set`), marks session finalized, triggers stale-session cleanup in the background.

**Request body (JSON):**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `session_id` | string | yes* | *Or* send header `x-session-id` |
| `issue_key` | string | no | Jira key; can also use header `x-jira-issue-key` |
| `issue_keys` | string[] | no | Upload only these story keys (must exist as session subfolders). |
| `runner_account_id` | string | no | Jira OAuth `accountId`; stored on each ingested `test_execution_set` row for per-runner dashboards. |
| `runner_display_name` | string | no | Jira `displayName`; stored with the execution row. |

**Headers:**

| Header | Description |
|--------|-------------|
| `x-session-id` | Alternative to body `session_id` |
| `x-jira-issue-key` | Alternative to body `issue_key` |

**Behavior notes:**

- If the session directory contains **story subfolders**, the server may upload **one row per story** (filtered by `issue_key` when applicable).
- If there are **no** per-story dirs, falls back to single-issue / manual flow like legacy.

**Success:** `200` — Either `{ "uploaded": [ ... per-story summaries ... ], "stories_uploaded": N, "total_test_cases_uploaded": M }` or `{ "uploaded": { ...ingest result... } }` for the single-run path.

**Errors:**

- `400` — Missing `session_id`
- `500` — Ingest or unexpected failure

**Backend env:** Postgres + `WORKSPACE_ROOT`; Jira env vars if fetching real issues.

---

## GET `/api/jira/issue/{issue_key}/test_cases`

**Purpose:** Returns test cases linked to a Jira issue key from the database (for issue drill-down UI).

**Path parameters:**

| Name | Description |
|------|-------------|
| `issue_key` | Jira key, e.g. `QA-123` |

**Success:** `200` — `{ "test_cases": [ ... ] }` where each item includes `oid`, `name`, optional `payloads`, `last_status`, `execution_uid`, `assertions`, `request_json`, `response_json`.

**Errors:** `500` — DB or server error.

---

## GET `/api/jira/issue/{issue_key}/diagnostics`

**Purpose:** Operator/debug view: whether `jira_details` exists, counts of executions/test cases, small samples.

**Path parameters:**

| Name | Description |
|------|-------------|
| `issue_key` | Jira key |

**Success:** `200` — JSON object, e.g.:

- `jira_found` (boolean)
- `jira` — `{ oid, key, summary }` or null
- `executions_count`, `executions_with_test_case`, `test_cases_count`
- `executions_sample`, `test_cases_sample` — arrays

**Errors:** `500` — Failure running diagnostics.

---

## POST `/api/xray/upload`

**Purpose:** For each target story key: load test cases from DB, create a Jira **Test Execution** issue, link it to the story, create **Test** issues per scenario, link them to the execution, then update `jira_test_execution_key` on matching `test_execution_set` rows.

**Request body (JSON):**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `issue_id` | string | no | Single Jira story key |
| `issue_ids` | string[] | no | Multiple story keys |
| `session_id` | string | no | If set without issue ids, story keys are inferred from workspace session subfolders |

At least one of `issue_id`, `issue_ids`, or `session_id` (with resolvable stories) must yield target keys.

**Success:** `200` — `{ "success": boolean, "stories": [ per-story result objects ] }` (each story object includes keys such as `story_id`, `success`, `test_execution_key`, `created_issues`, errors, etc.).

**Errors:**

- `400` — JSON body: no target issue keys (`{"error": "..."}`)
- `500` — JSON `{"error": "Jira credentials not configured"}` if `JIRA_*` missing, or other failures surfaced by the handler

**Backend env:** `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, Postgres; optional `XRAY_UPLOAD_MAX_CONCURRENCY`, `XRAY_HTTP_TIMEOUT_SECONDS`.

---

## GET `/api/jira/issue/{issue_key}`

**Purpose:** Full Jira issue for the Jira details UI (summary, description, comments, etc.).

**Backend env:** `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`.

**Errors:** `401` / `404` / `500` / `502` as for other Jira calls.

---

## GET `/api/jira/projects`

**Success:** `200` — `{ "projects": [ { "id", "key", "name", "avatar_url", "archived", "project_type_key", "lead_display_name" } ], "jira_configured": boolean }`

---

## GET `/api/jira/projects/{project_key}/issue-counts`

**Purpose:** Returns **totals** for three scoped JQL queries: epics in the project, stories (including user stories), and open bugs (`statusCategory != Done`). The BFF resolves counts via Jira Cloud **`POST /rest/api/3/search/approximate-count`** (with a fallback to enhanced search when that endpoint is unavailable), so results match what Jira would return for those filters.

**Success:** `200` — `{ "project_key": string, "epic_total": number, "story_total": number, "open_bug_total": number, "jira_configured": boolean }`

**Errors:** `401` / `404` / `500` / `502` as for other Jira calls (invalid project key, Jira misconfiguration, etc.).

---

## GET `/api/jira/projects/{project_key}/epics`

**Success:** `200` — `{ "epics": [ { "id", "key", "summary" } ] }`

---

## GET `/api/jira/projects/{project_key}/sprints/active`

**Purpose:** Lists **active** and **future** sprints for the project using Jira Software Agile REST (boards → sprints). Scrum boards are queried before other board types. Including future sprints avoids an empty list when Jira has no sprint in the *active* state at that moment.

**Success:** `200` — `{ "sprints": [ { "id": number, "name": string, "state": string | null, "board_id": number } ], "jira_configured": boolean }`

---

## GET `/api/jira/projects/{project_key}/statuses`

**Success:** `200` — `{ "statuses": [ { "id", "name", "category" } ] }`

---

## POST `/api/jira/stories`

**Request body:** `{ "epic_keys": string[], "status": string | null, "sprint_id": number | null }`

When `sprint_id` is set, story search JQL includes `AND sprint = <id>` (numeric Jira sprint id from Agile API).

**Success:** `200` — `{ "stories": [ JiraStory objects ] }` (same field names as legacy: `key`, `summary`, `description`, `acceptance_criteria`, `epic_key`, etc.)

---

## POST `/api/qa/run-tests`

**Purpose:** Runs **Behave** against `behave/features/{session_id}/` (full session tree, legacy parity), writes JSON + JUnit under `behave/reports/{session_id}/`. Replaces the browser calling **`POST /rpc`** with method `RunTests`.

**Request body (JSON):**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `session_id` | string | yes | Session id |
| `api_base_url` | string | yes | Passed as `API_BASE_URL` to Behave steps |
| `story_id` | string | no | Used for metadata / correlation only |
| `story_ids` | string[] | no | Scope Behave to multiple story folders |
| `issue_key` | string | no | Jira key for DB `jira_details` linkage |
| `issue_keys` | string[] | no | Multiple Jira keys (multi-story) |
| `persist_results` | boolean | no | Default `true`; set `false` to skip DB write |
| `task_id` | string | no | Default generated |

**Success:** `200` — JSON with `returncode`, `stdout`, `stderr`, `run_id`, `report_json_path`, `duration_ms`, `run_meta`, plus optional **`execution_uid`**, **`summary`** (`total`, `passed`, `failed`, `skipped`), and **`persistence`** (`persisted`, `execution_uid`, `summary`, `error`).

**Stream:** `POST /api/qa/run-tests/stream` — final `done` event includes the same optional fields (`execution_uid`, `summary`, `persistence`). Existing `returncode` and log events are unchanged.

After a successful run, results are upserted into existing Postgres tables (`jira_details`, `test_case`, `test_execution_set`) via the same path as upload/orchestrate ingest.

**Errors:** `400` — missing `session_id` or `api_base_url`; `500` — e.g. `behave` not on `PATH`.

**Runtime:** The server process must have the `behave` CLI available; set `LOG_DIR` (optional) for payload logs (defaults to `{WORKSPACE_ROOT}/logs`).

---

## GET `/api/qa/reports/latest`

**Query parameters:** `session_id` (required)

**Success:** `200` — parsed JSON from `behave/reports/{session_id}/report.json`

**Errors:** `400` — missing `session_id`; `404` — no `report.json` yet

---

## GET `/api/features/download/all`

**Query parameters:** `session_id` (required), `story_id` (optional; defaults to sanitized `"story"`)

**Success:** `200` — `application/zip` of all `*.feature` files under that story’s directory

**Errors:** `400` — missing `session_id`; `404` — no feature files

---

## Legacy / not on this BFF

- **Legacy `POST /rpc` (LangGraph / monolith):** not exposed. Use **`POST /api/qa/orchestrate`** for generation and **`POST /api/qa/run-tests`** for execution.
- **Async bulk** (`/bulk/generate`, `/status/bulk/...`): not exposed; the client should call **orchestrate** per story (or add a BFF job layer later).
- **Static** `/frontend` bundle mount: not included; host the React app separately or add a static mount if you need it.

---

## Environment summary (frontend-relevant)

| Variable | Needed for |
|----------|----------------|
| `CORS_ORIGINS` | Browser calls from another origin |
| `SUPERAGENT_URL` | `/api/qa/orchestrate` |
| `WORKSPACE_ROOT` | Feature files + session metadata + `/api/qa/data` / `/upload` assembly |
| `PG_*` | Dashboard + upload + Jira test_cases/diagnostics |
| `JIRA_*` | Jira browse (`/api/jira/...`), `/api/qa/data`, `/upload`, `/api/xray/upload` |
| `LOG_DIR` | Optional; Behave payload logs for `/api/qa/run-tests` (default under `WORKSPACE_ROOT/logs`) |
| `behave` (Python package) | Installed with the BFF; `/api/qa/run-tests` runs `python -m behave` (same venv as uvicorn) |

See [`.env.example`](../.env.example) in this package for names and examples.

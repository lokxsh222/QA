# QA-Agent-Backend — BFF and database migration plan

**Audience:** Engineers and AI agents implementing the FastAPI BFF (`QA-Agent-Backend`) as the **only** REST surface for the React app, per [QA_AGENT_MIGRATION_CONTEXT.md](../QA_AGENT_MIGRATION_CONTEXT.md) at the monorepo root.

**Status:** Planning and reference only. Application code (FastAPI app, route handlers, DB client) is **not** required to match this document until you begin implementation. **Database evolution:** expect additional DDL and cleanup **before** production; this folder will hold the canonical SQL and migration history for **this** service (self-contained microservice).

---

## 1. Principles

1. **Self-contained service** — All database definition, migration scripts, and BFF-specific operational docs for this API live **under `QA-Agent-Backend/`**. Do not rely on `LegacyCode/shared/` as the long-term home for DDL or BFF migration steps; treat legacy paths as **read-only references** until ported, then deprecate duplicate maintenance.
2. **Stepwise backend port** — Implement the BFF in phases (settings → DB layer → read APIs → write/ingest → orchestration proxy → internal tool routes). Ship each phase with tests before expanding scope.
3. **Schema-first, deploy-ready DB** — You may **start from the current baseline** ([db/schema/baseline_from_legacy_2026.sql](db/schema/baseline_from_legacy_2026.sql)) or replace it with revised migrations you supply later. The BFF code must eventually track **whatever** schema is declared here (versioned migrations, not scattered scripts in another repo).

---

## 2. Relationship to the repo-wide migration doc

| Topic | Where it lives |
|--------|----------------|
| Target architecture (React → BFF → Superagent → Subagents) | [QA_AGENT_MIGRATION_CONTEXT.md](../QA_AGENT_MIGRATION_CONTEXT.md) |
| **This** document | BFF-only: routes to port, DB ownership, folder layout, phased checklist |
| Superagent orchestration JSON | `QA-Agent-Superagent/.phtnai/` (see root doc) |

The root doc does not spell out Postgres in detail; **this** plan records how the BFF owns QA product data (`jira_details`, `test_case`, `test_execution_set`) and workspace-adjacent behavior.

---

## 3. Folder layout (target)

```
QA-Agent-Backend/
├── MIGRATION_PLAN.md          # This file
├── db/
│   ├── README.md              # How to apply schema, naming conventions
│   ├── schema/
│   │   ├── README.md          # Baseline vs forward migrations
│   │   └── baseline_from_legacy_2026.sql   # Snapshot of legacy CreateDB (replace when superseded)
│   └── migrations/            # Numbered or timestamped forward migrations (add as you clean schema)
│       └── README.md
├── app/                       # (Future) FastAPI package — create when implementing
└── ...
```

When you add Alembic, Flyway, or raw SQL migration runners, keep their config and revision files **inside this tree**.

---

## 4. Database — current baseline and future work

### 4.1 Baseline (today)

- **Snapshot file:** [db/schema/baseline_from_legacy_2026.sql](db/schema/baseline_from_legacy_2026.sql) — copied from legacy `LegacyCode/scripts/CreateDB.sql` for a single place to bootstrap dev DBs until you replace it.
- **Conceptual model:** `jira_details` (story/issue rows) ↔ `test_execution_set` (runs) ↔ `test_case` (deduped intents via `intent_hash`). Circular FK: `test_case.execution_uid` → `test_execution_set.execution_uid` (deferred), with ingest order documented in legacy [LegacyCode/shared/core/db.py](../LegacyCode/shared/core/db.py) (`ingest_snapshot`).
- **Application contract:** Legacy upserts use `ON CONFLICT (intent_hash)` on `test_case` and `ON CONFLICT (execution_uid)` on `test_execution_set`; production DBs must expose matching unique constraints.

### 4.2 Planned DB cleanup (you own the DDL)

Expect **substantial changes** before a “clean” production schema—for example:

- Renaming `oid` vs `id` for consistency, tightening nullability, CHECK constraints on `method`/`status`, partitioning large JSONB columns, audit columns, soft deletes, separate read models, or new tables for orchestration correlation (`session_id`, `correlation_id`, superagent `task_id`).

**Process:**

1. Add new files under `db/migrations/` (or your tool’s revision folder) — **do not** only edit the baseline once environments exist; use forward migrations.
2. Update a short **schema changelog** section at the bottom of this file or in `db/README.md` when you merge structural changes.
3. Align BFF SQL/ORM with the new schema in the same PR as the migration (or immediately after).

### 4.3 Documentation hygiene

- Legacy [LegacyCode/databaseInfo.md](../LegacyCode/databaseInfo.md) has historically drifted from the actual script (e.g. `id` vs `oid`). **Canonical narrative for the BFF** should live here or under `db/` after you finalize naming.

---

## 5. Backend port phases (recommended order)

| Phase | Scope | Legacy reference (read-only) |
|-------|--------|--------------------------------|
| **0** | Repo layout, `db/` baseline, env contract (`PG_*`, `JIRA_*`, `WORKSPACE_ROOT`, `SUPERAGENT_URL`) | [LegacyCode/shared/core/config.py](../LegacyCode/shared/core/config.py) |
| **1** | DB connection module + parity with `compute_intent_hash`, upserts, `ingest_snapshot`, reads used by dashboard and Jira test-case APIs | [LegacyCode/shared/core/db.py](../LegacyCode/shared/core/db.py) |
| **2** | Port **`/api/qa`** router: dashboard executions/summary, data preview, upload (depends on `qa_assembler`, session workspace, Jira HTTP client) | [LegacyCode/orchestrator/app/qa_ingest.py](../LegacyCode/orchestrator/app/qa_ingest.py) |
| **3** | Port remaining **product** routes from legacy `main.py` that touch DB or workspace (e.g. Jira issue test cases, diagnostics, Xray upload) | [LegacyCode/orchestrator/app/main.py](../LegacyCode/orchestrator/app/main.py) |
| **4** | Orchestration proxy: `POST` (or chosen verb) to invoke superagent; no LangGraph in BFF | Root [QA_AGENT_MIGRATION_CONTEXT.md](../QA_AGENT_MIGRATION_CONTEXT.md) §3–4 |
| **5** | **Internal** authenticated routes for subagent HTTP tools only where needed | Root doc §3 “internal routes” |
| **6** | Cutover: React base URL → this BFF only; disable or remove duplicate REST on legacy orchestrator | Root doc Phase 4 |

Dashboard code paths may read **filesystem** workspace (`report.json`, `run_meta.json`) when `response_json` lacks a cached dashboard — keep workspace layout compatible with [LegacyCode/shared/core/session_workspace.py](../LegacyCode/shared/core/session_workspace.py) unless you explicitly migrate artifact storage (Option A/B in root doc).

---

## 6. Route and module checklist (from legacy)

Use this when verifying parity after port:

**`qa_ingest` router (`/api/qa`):**

- `GET /api/qa/dashboard/executions`
- `GET /api/qa/dashboard/summary`
- `GET /api/qa/data`
- `POST /api/qa/upload` (+ `OPTIONS /api/qa/upload` if CORS preflight needed)

**`main.py` (and included routers) — verify React still needs each:**

- `GET /api/jira/issue/{issue_key}/test_cases`
- `GET /api/jira/issue/{issue_key}/diagnostics`
- `POST /api/xray/upload`
- Jira metadata routes that do **not** need Postgres (projects, statuses, epics, stories) — port to BFF if the UI calls them through the same host today
- Feature download / bulk generation routers if mounted on the same API host

**Explicitly out of scope for BFF (per root doc):** LangGraph execution, `/rpc` orchestration on the legacy app — replaced by superagent + this BFF’s proxy.

---

## 7. Environment variables (initial set)

| Variable | Purpose |
|----------|---------|
| `PG_HOST`, `PG_PORT`, `PG_DB`, `PG_USER`, `PG_PASSWORD`, `PG_SSLMODE`, `PG_CONN_TIMEOUT` | Postgres for QA tables |
| `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` | Jira REST for ingest / issue fetch |
| `WORKSPACE_ROOT`, session TTL vars | Session filesystem (align with legacy settings names if you want drop-in `.env`) |
| `SUPERAGENT_URL` | HTTP entry to superagent (exact path discovered during Phase 4) |
| Service auth | API keys or mTLS secrets for **internal** subagent → BFF routes (define when adding those routes) |

---

## 8. Changelog (maintain when schema or phases change)

| Date | Change |
|------|--------|
| 2026-04-17 | Initial `MIGRATION_PLAN.md`, `db/` layout, baseline SQL snapshot from legacy `CreateDB.sql`. |
| 2026-05-22 | `test_execution_set`: add `runner_account_id`, `runner_display_name` ([db/migrations/20260522_test_execution_set_runner.sql](db/migrations/20260522_test_execution_set_runner.sql)) for per-runner dashboard rollups. |

---

## 9. Agent quick rules

- Prefer **this** `db/` tree for any new SQL; avoid adding new canonical DDL only under `LegacyCode/`.
- When the user supplies revised database scripts, **add migrations here** and update §4 and §8.
- Do not embed LangGraph in the BFF; delegate generation to the superagent per root migration doc.

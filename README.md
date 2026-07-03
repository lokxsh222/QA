# QA-Agent-Backend

FastAPI BFF for the React app: **product REST**, **Postgres-backed QA dashboard/upload**, and **orchestration** via the superagent (`POST /rpc` JSON-RPC `agent.execute`). Subagents perform generation; this service **persists** returned `files` under `WORKSPACE_ROOT` after a successful run.

## Quick start

```bash
cd QA-Agent-Backend
python3 -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
cp .env.example .env   # edit values
uvicorn app.main:app --reload --host 0.0.0.0 --port 8080
```

- **Health:** `GET /health`
- **Orchestrate (full pipeline):** `POST /api/qa/orchestrate` with JSON body matching [`OrchestrateRequest`](app/schemas.py) (`request_id`, `task_id`, `thread_id`, `session_id`, `story_id`, `api_base_url`, `user_text`).
- **Dashboard / upload:** same paths as legacy [`/api/qa/...`](app/routes_qa.py).
- **Jira / Xray:** [`/api/jira/issue/{key}/test_cases`](app/routes_jira_xray.py), `/api/jira/issue/{key}/diagnostics`, `POST /api/xray/upload`.

### Example: orchestrate

```bash
curl -sS -X POST "http://127.0.0.1:8080/api/qa/orchestrate" \
  -H "Content-Type: application/json" \
  -d '{
    "request_id": "r1",
    "task_id": "t1",
    "thread_id": "th1",
    "session_id": "my-session",
    "story_id": "my-story",
    "api_base_url": "http://127.0.0.1:4000",
    "user_text": "Your Gherkin / spec text here"
  }'
```

Response is trimmed: `output`, `metadata`, `context`, `errors`, `warnings` (no `agent_outputs` / `shared_state`).

## Docs

- **[docs/FRONTEND_API.md](docs/FRONTEND_API.md)** — All HTTP endpoints for frontend integration (paths, bodies, headers, errors).
- **[MIGRATION_PLAN.md](MIGRATION_PLAN.md)** — BFF + Postgres checklist.
- **[db/README.md](db/README.md)** — baseline SQL and migrations.

Repo-wide context: [QA_AGENT_MIGRATION_CONTEXT.md](../docs/QA_AGENT_MIGRATION_CONTEXT.md).

## Tests

```bash
pytest -q
# Optional live superagent (stack must be running):
LIVE_SUPERAGENT=1 pytest -m live -q -o addopts=
```

# QA Agent Frontend

Vite + React UI for the QA Agent stack. All API calls go to **QA-Agent-Backend** (`/api/...`); see [QA-Agent-Backend/docs/FRONTEND_API.md](../QA-Agent-Backend/docs/FRONTEND_API.md).

## Local development

From repo root, start the BFF (port 8080 by default), then:

```bash
cd QA-Agent-Frontend
npm install
npm run dev
```

Open **http://127.0.0.1:3000/frontend/** (app is built with `base: '/frontend/'`). Vite proxies `/api` and `/health` to `http://127.0.0.1:8080` unless you set `BACKEND_PORT` or `VITE_PROXY_TARGET`.

Or use [`Scripts/start-qa-stack.sh`](../Scripts/start-qa-stack.sh) from the repo root: it starts the BFF, the three QA subagents on **8001–8003**, superagent (**5001**), this Vite app, then runs **HTTP health checks** on each before printing “safe to test.” Use `SKIP_SUPERAGENT=1` if you only need the BFF/UI.

## Production build

```bash
npm run build
```

Output: `build/` (HTML + assets under `/frontend/`).

## Environment

- **`VITE_API_BASE`** — Full origin of the BFF when the UI is served from a different host (production). See [.env.example](.env.example).

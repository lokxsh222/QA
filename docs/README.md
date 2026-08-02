# PHTN.AI Agentic UI — Architecture Documentation

## Overview

This project follows the **PHTN.AI Super-Agent Framework** folder structure:

```
phtnai-agentic-ai/
  .phtnai/                   ← Schema-driven config (single source of truth)
    PHTN-SCHEMA.json
  dashboard/                 ← React/Vite frontend (was client/)
    src/
      components/            ← UI components (shadcn + custom)
      hooks/                 ← Custom React hooks
      stores/                ← Zustand state stores (was store/)
      types/                 ← TypeScript interfaces
      pages/                 ← Route-level page components
      lib/                   ← Utilities and helpers
  deploy/                    ← Docker, CI/CD, environment configs
    Dockerfile
    docker-compose.yaml
    Jenkinsfile
    config/
  docs/                      ← Architecture docs and diagrams
  mock-agents/               ← Local dev mock for Python agents
  scripts/                   ← Operational shell scripts
  src/                       ← Node.js/TypeScript backend (was server/)
    app.ts                   ← Express entrypoint (was index.ts)
    config.ts                ← Centralized config (reads PHTN-SCHEMA.json)
    loadEnv.ts               ← dotenv loader
    static.ts                ← Production static file server
    vite.ts                  ← Dev Vite middleware
    clients/                 ← Sub-agent HTTP clients
      agentClient.ts         ← All Python agent HTTP calls
      contentExtractors.ts   ← PDF/DOCX/PPTX extractors
    core/                    ← Core business logic
      db.ts                  ← Drizzle/PostgreSQL connection
      storage.ts             ← IStorage interface + FileStorage
      databaseStorage.ts     ← DatabaseStorage (PostgreSQL)
      agentLauncher.ts       ← Auto-launch Python agent processes
      dashboardMetrics.ts    ← Dashboard analytics queries
    api/                     ← Express route handlers
      routes.ts              ← Main API routes
      authRoutes.ts          ← Auth (signup/login/verify)
      settingsRoutes.ts      ← User and Jira settings
    observability/           ← Logging and tracing
      agentObservation.ts    ← Agent call audit trail
  shared/                    ← Shared types (server + client)
    schema.ts                ← Drizzle schema + TypeScript types
    dashboardMetrics.ts      ← Dashboard metric types
  templates/                 ← Jinja2 prompt templates
  tests/                     ← Test suites
    unit/
    integration/
    e2e/
    load/
  migrations/                ← Drizzle SQL migrations
```

## Running Locally

```bash
# Install dependencies
npm install

# Set up environment
cp deploy/config/env.dev.template .env
# Edit .env with DATABASE_URL and OPENAI_API_KEY

# Push DB schema
npm run db:push

# Start development server (auto-launches Python agents)
npm run dev

# Or start mock agents instead of Python agents
./scripts/start-mock-agents.sh
SKIP_AGENT_LAUNCH=true npm run dev
```

## Agent Architecture

The UI acts as a **Super-Agent** coordinating 6 Python sub-agents:

| Agent | Port | Purpose |
|-------|------|---------|
| Structuring | 5001 | Parse PRD from attachments, structure sections |
| PRD Quality | 5002 | Score and improve PRD quality |
| PRD Export | 5003 | Export PRD to Word/PDF/Excel |
| Decomposition | 5004 | Break PRD into Epics and Capabilities |
| Story Generator | 5005 | Generate User Stories with Acceptance Criteria |
| Jira Sync | 5009 | Push stories and epics to Jira |

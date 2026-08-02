# Workflow Context Mechanism

Reusable pattern for multi-step agent workflows (BA Execute Flow, QA agent, etc.).

**One sentence:** Save each step’s output to the server with `current_step`; keep UI step in a light session store; step pages always load context from the hydrated run — then back-navigation and reopen are free.

---

## Core idea

Treat **“where I am in the wizard”** separately from **“what the run produced”**.

Never put large artifacts (PRD, stories, scans, QA results) only in `localStorage`.

---

## Three stores

| Store | Responsibility | Example keys |
|--------|----------------|--------------|
| **Server DB** | Source of truth for the execution | `run_id`, `current_step`, `status`, step artifacts (JSON / tables) |
| **Session UI store** (Zustand / Redux + optional localStorage) | Navigation only | `runId`, `currentStep`, `highestReachedStep` |
| **In-memory query/cache** (React Query / SWR) | Hydrated run while the page is open | Full payload for current `runId` |

**Rule:** Artifacts always come from **DB → API → query cache**. The session store only knows *which run* and *which step UI to show*.

```mermaid
flowchart TB
  subgraph browser [Browser]
    LS["localStorage user-scoped"]
    WZ["Session UI store"]
    TQ["Query cache / hydrated run"]
    LS --> WZ
    WZ -->|"runId + currentStep"| Steps[Step pages]
    TQ -->|"artifacts"| Steps
    Steps -->|"setStep only"| WZ
    Steps -->|"run step / PATCH"| API
  end

  subgraph server [Server]
    API["/runs API"]
    DB[("Postgres / durable store")]
    API --> DB
  end

  List["Runs list"] -->|"resume"| WZ
  ResumeView["Open /runs/:id"] --> TQ
  API --> TQ
```

---

## Mid-flow: go to a previous step without losing context

1. User finishes a step → API **writes artifacts** and bumps server `current_step`.
2. UI advances session `currentStep` and raises `highestReachedStep`.
3. Clicking a previous step **only** changes session `currentStep` (no delete, no wipe of later artifacts).
4. The previous step page re-reads the **same** cached/API run → context is still there.
5. Block back navigation while the current step is busy (`stepBusy`).

**Important:** Stepping back must **not** clear later-step data unless the user explicitly re-runs and overwrites.

---

## Resume / reopen an old run

1. From list: load run summary → set `runId` + `currentStep = max(server.current_step, floorFromArtifacts)`.
2. Navigate to `/workflow/:runId` (URL owns the id).
3. On mount: `GET /runs/:id` → put full payload in query cache → fill session setup fields → open at that step.
4. Rebuild side panels (DAG / logs / orchestration) from **saved artifacts**, not from live memory of the last browser session.

Reopening a completed run uses the same path as mid-flow resume.

---

## Persist when (not only at the end)

Write after **each successful step**, not only at final publish:

```text
Step N success → save artifacts_N + current_step = N+1 + status
```

End of flow is just another status (`completed` / `published`). Reopen always uses the same hydrate path.

---

## Minimal API surface

```text
POST   /runs                 → create { id, current_step: 1 }
GET    /runs/:id             → full hydrate (for resume / step pages)
PATCH  /runs/:id             → update status / current_step / light fields
POST   /runs/:id/steps/:name → run step, persist outputs, return updated run
GET    /runs                 → list (lightweight: id, name, current_step, status)
```

- **List** should not load heavy artifacts.
- **Detail hydrate** should return everything step pages need.

---

## Frontend pattern (pseudo-code)

```ts
// session (browser)
{
  runId: string | null;
  currentStep: number;
  highestReachedStep: number;
  stepBusy: boolean;
}

// on step click (back / forward in stepper)
if (step <= highestReachedStep && !stepBusy) {
  setCurrentStep(step);
}

// on step success
const updatedRun = await api.runStep(runId, stepName, payload);
queryClient.setQueryData(['run', runId], updatedRun);
setCurrentStep(next);
highestReachedStep = Math.max(highestReachedStep, next);

// on open from list
setRunId(id);
setCurrentStep(resumeStep);
navigate(`/qa-workflow/${id}`);
// ExecuteView: GET run → cache → restore UI / skip mount-reset
```

Optional session flag: `skipInitialWizardReset` so mounting `/workflow/:id` does **not** wipe the session.

---

## What each layer stores

| Data | Mid-flow | After step / at end |
|------|----------|---------------------|
| Which step UI you see | Session store (± localStorage) | Also `current_step` on server when step succeeds |
| Setup form / toggles | Session store | Server row / config when saved |
| Step outputs (QA results, stories, etc.) | Query cache after hydrate | Durable DB tables / JSON columns |
| Side-panel DAG / logs | Derived from hydrated run | Same — rebuild on resume |

---

## What not to do

- Don’t store large artifacts only in `localStorage` (quota + lost across devices).
- Don’t clear later-step data when viewing an earlier step.
- Don’t use “mount = reset wizard” when opening `/workflow/:id` (use a resume / `skipReset` flag).
- Don’t rely on browser-only state to reopen runs on another user or machine.

---

## How BA New-UI maps to this (reference)

| Pattern | BA implementation |
|---------|-------------------|
| Session UI store | `wizardStore` (Zustand + user-scoped localStorage) |
| Query cache | TanStack Query via `useProject` |
| Durable run | Postgres `projects` + related tables (`prd`, epics, stories, …) |
| Step navigation | Stepper → `setStep` only |
| Resume | `resumeExistingProject` + `ExecuteWorkflowView` GET hydrate |

Use the same split for the **QA agent** multi-step workflow: server-owned run + light session pointer + hydrate-on-open.

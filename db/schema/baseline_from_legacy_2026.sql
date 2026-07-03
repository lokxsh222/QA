-- ============================================================================
-- QA-Agent-Backend — BASELINE SNAPSHOT (see MIGRATION_PLAN.md, db/schema/README.md)
-- Copied from LegacyCode/scripts/CreateDB.sql; forward migrations live in db/migrations/
-- ============================================================================

-- ============================================================================
-- Multi-epic HTTP-only workflow: Minimal DB changes (idempotent)
-- - Adds epic columns into jira_details
-- - Keeps Jira linking as-is via test_execution_set → jira_details
-- - ENFORCES UNIQUE test_case.intent_hash
-- - Ensures FK test_case.execution_uid → test_execution_set(execution_uid)
-- ============================================================================

-- 0) Schema
CREATE SCHEMA IF NOT EXISTS public;

-- 1) jira_details: one row per Jira issue (you use this as "story" rows)
CREATE TABLE IF NOT EXISTS public.jira_details (
    oid UUID PRIMARY KEY,
    key TEXT UNIQUE,
    summary TEXT,
    description TEXT,
    jira_base_url TEXT,
    status TEXT,
    assignee TEXT,
    reporter TEXT,
    created TIMESTAMPTZ,
    updated TIMESTAMPTZ,
    labels TEXT[],
    comments JSONB,
    attachments JSONB,
    jira_internal_id TEXT,
    -- Epic enrichment
    epic_id TEXT,
    epic_name TEXT,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
);

-- Add epic columns if missing
ALTER TABLE public.jira_details
  ADD COLUMN IF NOT EXISTS jira_internal_id TEXT,
    ADD COLUMN IF NOT EXISTS epic_id TEXT,
    ADD COLUMN IF NOT EXISTS epic_name TEXT;

-- Common indexes + epic indexes
CREATE INDEX IF NOT EXISTS idx_jira_details_key        ON public.jira_details(key);
CREATE INDEX IF NOT EXISTS idx_jira_details_status     ON public.jira_details(status);
CREATE INDEX IF NOT EXISTS idx_jira_details_assignee   ON public.jira_details(assignee);
CREATE UNIQUE INDEX IF NOT EXISTS uq_jira_details_jira_internal_id ON public.jira_details(jira_internal_id) WHERE jira_internal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_jira_details_epic_id    ON public.jira_details(epic_id);
CREATE INDEX IF NOT EXISTS idx_jira_details_epic_name  ON public.jira_details(epic_name);

-- 2) test_case: individual test cases (intent_hash is UNIQUE now)
CREATE TABLE IF NOT EXISTS public.test_case (
    oid UUID PRIMARY KEY,
    name TEXT,
    method TEXT,
    endpoint TEXT,
    execution_uid TEXT,
    payloads JSONB,
    expected_status INT,
    assertions TEXT[],
    intent_hash TEXT UNIQUE,    -- NOW UNIQUE
    status TEXT,
    comments TEXT,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
);

-- Ensure UNIQUE constraint on intent_hash exists (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.test_case'::regclass
      AND conname = 'unique_intent_hash'
  ) THEN
    ALTER TABLE public.test_case
      ADD CONSTRAINT unique_intent_hash UNIQUE (intent_hash);
  END IF;
END $$;

-- Helpful indexes
CREATE INDEX IF NOT EXISTS idx_test_case_name          ON public.test_case(name);
CREATE INDEX IF NOT EXISTS idx_test_case_endpoint      ON public.test_case(endpoint);
CREATE INDEX IF NOT EXISTS idx_test_case_status        ON public.test_case(status);
CREATE INDEX IF NOT EXISTS idx_test_case_execution_uid ON public.test_case(execution_uid);

-- 3) test_execution_set: one row per logical run (linked to jira_details + test_case.execution_uid)
CREATE TABLE IF NOT EXISTS public.test_execution_set (
    oid UUID PRIMARY KEY,
    jira_details_id UUID REFERENCES public.jira_details(oid),
    execution_uid TEXT UNIQUE,
    request_json JSONB,
    response_json JSONB,
    returncode INT,
    stdout TEXT,
    stderr TEXT,
    api_base_url TEXT,
    request_id TEXT,
    task_id TEXT,
    thread_id TEXT,
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    duration_ms BIGINT,
    notes TEXT,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
);

-- Helpful indexes
CREATE INDEX IF NOT EXISTS idx_test_execution_set_jira_details_id ON public.test_execution_set(jira_details_id);
CREATE INDEX IF NOT EXISTS idx_test_execution_set_started_at      ON public.test_execution_set(started_at);
CREATE INDEX IF NOT EXISTS idx_test_execution_set_finished_at     ON public.test_execution_set(finished_at);

ALTER TABLE public.test_execution_set
  ADD COLUMN IF NOT EXISTS runner_account_id TEXT,
  ADD COLUMN IF NOT EXISTS runner_display_name TEXT;

CREATE INDEX IF NOT EXISTS idx_test_execution_set_runner_account_id
  ON public.test_execution_set (runner_account_id)
  WHERE runner_account_id IS NOT NULL AND trim(runner_account_id) <> '';

-- 4) Ensure FK on test_case.execution_uid (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_test_case_execution_uid'
      AND conrelid = 'public.test_case'::regclass
  ) THEN
    ALTER TABLE public.test_case
      ADD CONSTRAINT fk_test_case_execution_uid
      FOREIGN KEY (execution_uid)
      REFERENCES public.test_execution_set(execution_uid)
      DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;

-- 5) COMMENTs
COMMENT ON COLUMN public.jira_details.epic_id   IS 'Key of the Epic this story belongs to (e.g., EPIC-123).';
COMMENT ON COLUMN public.jira_details.epic_name IS 'Display name/title of the associated Epic.';
COMMENT ON COLUMN public.test_case.execution_uid IS 'Logical run identifier; FK to test_execution_set(execution_uid).';
-- ============================================================================
-- End of script
-- ============================================================================
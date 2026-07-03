-- ============================================================================
-- Multi-epic HTTP-only workflow: Minimal DB changes (idempotent)
-- - Adds epic columns into jira_details
-- - Keeps Jira linking as-is via test_execution_set → jira_details
-- - ENFORCES UNIQUE test_case.intent_hash
-- - Ensures FK test_case.execution_uid → test_execution_set(execution_uid)
-- ============================================================================
BEGIN;
SET lock_timeout = '10s';
SET statement_timeout = '0';
 
CREATE SCHEMA IF NOT EXISTS qa_agent;
SET search_path TO qa_agent, public;

-- 1) jira_details: one row per Jira issue (you use this as "story" rows)
CREATE TABLE IF NOT EXISTS jira_details (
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
ALTER TABLE jira_details
  ADD COLUMN IF NOT EXISTS jira_internal_id TEXT,
  ADD COLUMN IF NOT EXISTS epic_id TEXT,
  ADD COLUMN IF NOT EXISTS epic_name TEXT;

-- Common indexes + epic indexes
CREATE INDEX IF NOT EXISTS idx_jira_details_key        ON jira_details(key);
CREATE INDEX IF NOT EXISTS idx_jira_details_status     ON jira_details(status);
CREATE INDEX IF NOT EXISTS idx_jira_details_assignee   ON jira_details(assignee);
CREATE UNIQUE INDEX IF NOT EXISTS uq_jira_details_jira_internal_id ON jira_details(jira_internal_id) WHERE jira_internal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_jira_details_epic_id    ON jira_details(epic_id);
CREATE INDEX IF NOT EXISTS idx_jira_details_epic_name  ON jira_details(epic_name);

-- 2) test_case: individual test cases (intent_hash is UNIQUE now)
CREATE TABLE IF NOT EXISTS test_case (
    oid UUID PRIMARY KEY,
    name TEXT,
    method TEXT,
    endpoint TEXT,
    execution_uid TEXT NOT NULL,
    payloads JSONB,
    expected_status INT,
    assertions TEXT[],
    intent_hash TEXT NOT NULL,    -- UNIQUE via named constraint below (idempotent)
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
    WHERE conrelid = 'test_case'::regclass
      AND conname = 'unique_intent_hash'
  ) THEN
    ALTER TABLE test_case
      ADD CONSTRAINT unique_intent_hash UNIQUE (intent_hash);
  END IF;
END $$;

-- Helpful indexes
CREATE INDEX IF NOT EXISTS idx_test_case_name          ON test_case(name);
CREATE INDEX IF NOT EXISTS idx_test_case_endpoint      ON test_case(endpoint);
CREATE INDEX IF NOT EXISTS idx_test_case_status        ON test_case(status);
CREATE INDEX IF NOT EXISTS idx_test_case_execution_uid ON test_case(execution_uid);

-- Deduplication (optional columns; safe for existing DBs via migrate_test_case_dedup.sql)
ALTER TABLE test_case
  ADD COLUMN IF NOT EXISTS dedup_hash TEXT;
ALTER TABLE test_case
  ADD COLUMN IF NOT EXISTS canonical_test_case_id UUID REFERENCES test_case(oid) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_test_case_dedup_hash ON test_case(dedup_hash)
  WHERE dedup_hash IS NOT NULL;

-- 3) test_execution_set: one row per logical run (linked to jira_details + test_case.execution_uid)
CREATE TABLE IF NOT EXISTS test_execution_set (
    oid UUID PRIMARY KEY,
    jira_details_id UUID REFERENCES jira_details(oid),
    execution_uid TEXT UNIQUE NOT NULL,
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
CREATE INDEX IF NOT EXISTS idx_test_execution_set_jira_details_id ON test_execution_set(jira_details_id);
CREATE INDEX IF NOT EXISTS idx_test_execution_set_started_at      ON test_execution_set(started_at);
CREATE INDEX IF NOT EXISTS idx_test_execution_set_finished_at     ON test_execution_set(finished_at);

ALTER TABLE test_execution_set
  ADD COLUMN IF NOT EXISTS runner_account_id TEXT,
  ADD COLUMN IF NOT EXISTS runner_display_name TEXT;

CREATE INDEX IF NOT EXISTS idx_test_execution_set_runner_account_id
  ON test_execution_set (runner_account_id)
  WHERE runner_account_id IS NOT NULL AND trim(runner_account_id) <> '';

-- 4) Ensure FK on test_case.execution_uid (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_test_case_execution_uid'
      AND conrelid = 'test_case'::regclass
  ) THEN
    ALTER TABLE test_case
      ADD CONSTRAINT fk_test_case_execution_uid
      FOREIGN KEY (execution_uid)
      REFERENCES test_execution_set(execution_uid)
      DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;

-- 5) jira_feature_source: full Gherkin .feature text per Jira issue (restore without LLM)
CREATE TABLE IF NOT EXISTS jira_feature_source (
    jira_key TEXT NOT NULL,
    file_name TEXT NOT NULL,
    content TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (jira_key, file_name)
);

CREATE INDEX IF NOT EXISTS idx_jira_feature_source_jira_key ON jira_feature_source (jira_key);

-- 6) COMMENTs
COMMENT ON COLUMN jira_details.epic_id   IS 'Key of the Epic this story belongs to (e.g., EPIC-123).';
COMMENT ON COLUMN jira_details.epic_name IS 'Display name/title of the associated Epic.';
COMMENT ON COLUMN test_case.execution_uid IS 'Logical run identifier; FK to test_execution_set(execution_uid).';

COMMIT;
-- ============================================================================
-- End of script
-- ============================================================================
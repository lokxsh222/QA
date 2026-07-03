-- Persist Jira OAuth identity for uploads / runs (per-runner dashboard rollups).
-- Safe to run multiple times (IF NOT EXISTS).

ALTER TABLE public.test_execution_set
  ADD COLUMN IF NOT EXISTS runner_account_id TEXT,
  ADD COLUMN IF NOT EXISTS runner_display_name TEXT;

CREATE INDEX IF NOT EXISTS idx_test_execution_set_runner_account_id
  ON public.test_execution_set (runner_account_id)
  WHERE runner_account_id IS NOT NULL AND trim(runner_account_id) <> '';

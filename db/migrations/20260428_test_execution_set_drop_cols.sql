-- Drop removed columns from test_execution_set (run after backup).
-- Safe to run multiple times on Postgres 15+ (IF EXISTS).

ALTER TABLE public.test_execution_set DROP CONSTRAINT IF EXISTS unique_execution;

DROP INDEX IF EXISTS public.idx_test_execution_set_test_case_id;
DROP INDEX IF EXISTS public.idx_test_execution_set_status;

ALTER TABLE public.test_execution_set DROP COLUMN IF EXISTS test_case_id;
ALTER TABLE public.test_execution_set DROP COLUMN IF EXISTS jira_test_execution_key;
ALTER TABLE public.test_execution_set DROP COLUMN IF EXISTS status;
ALTER TABLE public.test_execution_set DROP COLUMN IF EXISTS expected_status;
ALTER TABLE public.test_execution_set DROP COLUMN IF EXISTS actual_status;

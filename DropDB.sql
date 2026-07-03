-- ============================================================================
-- Drop QA-Agent tables (matches CreateDB.sql / default PG_SCHEMA=qa_agent)
--
-- Usage (psql example):
--   psql "postgresql://USER:PASS@HOST:PORT/DBNAME" -v ON_ERROR_STOP=1 -f DropDB.sql
--
-- If your tables live in public (e.g. legacy baseline), run the commented block
-- at the bottom instead, or SET search_path TO public, public;
-- ============================================================================
BEGIN;
SET lock_timeout = '10s';
SET statement_timeout = '0';

SET search_path TO qa_agent, public;

-- Single statement: PostgreSQL orders drops to satisfy FKs between these tables.
DROP TABLE IF EXISTS
    jira_feature_source,
    test_case,
    test_execution_set,
    jira_details
CASCADE;

-- Removed from CreateDB.sql; drop if an older database still has it.
DROP TABLE IF EXISTS llm_usage_metrics CASCADE;

COMMIT;

-- ============================================================================
-- Optional: same tables under public (uncomment and run separately if needed)
-- ============================================================================
-- BEGIN;
-- SET lock_timeout = '10s';
-- SET statement_timeout = '0';
-- DROP TABLE IF EXISTS
--     public.jira_feature_source,
--     public.test_case,
--     public.test_execution_set,
--     public.jira_details
-- CASCADE;
-- DROP TABLE IF EXISTS public.llm_usage_metrics CASCADE;
-- COMMIT;

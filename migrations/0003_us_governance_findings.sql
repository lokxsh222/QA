-- Migration: Add findings, violation_summary, total_story_count to us_governance_table
-- These columns store the per-story findings and violation breakdown from the LLM scoring pass.

ALTER TABLE "us_governance_table"
ADD COLUMN IF NOT EXISTS "findings" jsonb,
ADD COLUMN IF NOT EXISTS "violation_summary" jsonb,
ADD COLUMN IF NOT EXISTS "total_story_count" integer;
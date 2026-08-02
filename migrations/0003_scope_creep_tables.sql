-- Scope Creep Feature Migration
-- Created: 2026-06-17
-- Purpose: Add tables for scope creep functionality

-- Table 1: Scope Creep Sessions
CREATE TABLE "scope_creep_sessions" (
	"session_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"original_project_id" uuid NOT NULL,
	"session_name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"jira_sync_completed_at" timestamp,
	"new_stories_count" integer DEFAULT 0,
	"existing_stories_count" integer DEFAULT 0
);
--> statement-breakpoint

-- Table 2: Jira Sync History (Track BA manual edits in Jira)
CREATE TABLE "jira_sync_history" (
	"sync_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"jira_key" text NOT NULL,
	"field_name" text NOT NULL,
	"original_value" text,
	"jira_value" text,
	"sync_timestamp" timestamp DEFAULT now() NOT NULL,
	"change_detected" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint

-- Table 3: Incremental PRD Sections (Store new requirements)
CREATE TABLE "incremental_prd_sections" (
	"section_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope_creep_session_id" uuid NOT NULL,
	"prd_section_id" text NOT NULL,
	"section_name" text NOT NULL,
	"content" text NOT NULL,
	"is_new" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- Add foreign key constraints
ALTER TABLE "scope_creep_sessions" ADD CONSTRAINT "scope_creep_sessions_project_id_projects_project_id_fk" 
	FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "scope_creep_sessions" ADD CONSTRAINT "scope_creep_sessions_original_project_id_projects_project_id_fk" 
	FOREIGN KEY ("original_project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "jira_sync_history" ADD CONSTRAINT "jira_sync_history_project_id_projects_project_id_fk" 
	FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incremental_prd_sections" ADD CONSTRAINT "incremental_prd_sections_session_id_scope_creep_sessions_session_id_fk" 
	FOREIGN KEY ("scope_creep_session_id") REFERENCES "public"."scope_creep_sessions"("session_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

-- Alter projects table to support scope creep sessions
ALTER TABLE "projects" ADD COLUMN "is_scope_creep_session" boolean DEFAULT false;
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "parent_project_id" uuid;
--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_parent_project_id_projects_project_id_fk" 
	FOREIGN KEY ("parent_project_id") REFERENCES "public"."projects"("project_id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint

-- Alter user_story_table to track incremental stories
ALTER TABLE "user_story_table" ADD COLUMN "is_incremental" boolean DEFAULT false;
--> statement-breakpoint
ALTER TABLE "user_story_table" ADD COLUMN "scope_creep_session_id" uuid;
--> statement-breakpoint
ALTER TABLE "user_story_table" ADD CONSTRAINT "user_story_table_scope_creep_session_id_scope_creep_sessions_session_id_fk" 
	FOREIGN KEY ("scope_creep_session_id") REFERENCES "public"."scope_creep_sessions"("session_id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint

-- Create indexes for better query performance
CREATE INDEX "idx_scope_creep_sessions_original_project" ON "scope_creep_sessions"("original_project_id");
--> statement-breakpoint
CREATE INDEX "idx_jira_sync_history_project_change" ON "jira_sync_history"("project_id", "change_detected");
--> statement-breakpoint
CREATE INDEX "idx_incremental_prd_sections_session" ON "incremental_prd_sections"("scope_creep_session_id");
--> statement-breakpoint
CREATE INDEX "idx_user_stories_incremental" ON "user_story_table"("is_incremental", "scope_creep_session_id");

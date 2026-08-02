-- Scope Creep Phase 3: Jira snapshot at session start + synced timestamp on child projects

CREATE TABLE IF NOT EXISTS "scope_creep_jira_snapshot" (
	"snapshot_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"jira_key" text NOT NULL,
	"local_story_id" text,
	"summary" text,
	"description" text,
	"status" text,
	"issue_type" text,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

ALTER TABLE "scope_creep_jira_snapshot" ADD CONSTRAINT "scope_creep_jira_snapshot_session_id_scope_creep_sessions_session_id_fk"
	FOREIGN KEY ("session_id") REFERENCES "public"."scope_creep_sessions"("session_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "scope_creep_jira_snapshot" ADD CONSTRAINT "scope_creep_jira_snapshot_project_id_projects_project_id_fk"
	FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_scope_creep_jira_snapshot_session" ON "scope_creep_jira_snapshot"("session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_scope_creep_jira_snapshot_project" ON "scope_creep_jira_snapshot"("project_id");
--> statement-breakpoint

ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "synced_from_jira_at" timestamp;

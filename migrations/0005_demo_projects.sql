-- Demo Projects Table: Stores hardcoded demo/sample projects for the Demo Section
CREATE TABLE "demo_projects" (
	"demo_project_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"original_project_id" uuid,
	"demo_project_name" text NOT NULL,
	"demo_project_domain" text NOT NULL,
	"demo_project_platform" text NOT NULL,
	"demo_project_description" text NOT NULL,
	"demo_project_created_by" text,
	"demo_project_created_at" timestamp DEFAULT now(),
	"demo_project_status" text DEFAULT 'Completed',
	"demo_project_published" timestamp DEFAULT now(),
	"demo_pipeline_status" text DEFAULT 'jira_synced',
	"demo_jira_project_key" text,
	"demo_jira_site_url" text,
	"demo_order" integer DEFAULT 0,
	"is_active" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_demo_projects_active_order" ON "demo_projects" ("is_active", "demo_order");

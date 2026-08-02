CREATE TABLE "acceptance_criteria_table" (
	"ac_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"us_id" uuid NOT NULL,
	"legacy_ac_id" text,
	"ac_title" text NOT NULL,
	"ac_type" text,
	"ac_given" text,
	"ac_when" text,
	"ac_then" text,
	"ac_edit_count" integer DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE "agent_obsrv_table" (
	"run_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"target_type" text,
	"run_type" text,
	"status" text,
	"input" jsonb,
	"output" jsonb,
	"duration_seconds" integer,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "capabilities_table" (
	"cap_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"legacy_cap_id" text,
	"cap_name" text NOT NULL,
	"cap_risk" text,
	"cap_req_count" integer
);
--> statement-breakpoint
CREATE TABLE "dashboard_settings" (
	"settings_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"productivity_multiplier" numeric(12, 2) DEFAULT '160' NOT NULL,
	"project_id" uuid,
	"average_feedback" numeric(5, 2),
	"latest_user_feedback" text,
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "edit_history_table" (
	"edit_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"field_name" text,
	"old_value" text,
	"new_value" text,
	"edited_by" text,
	"edit_source" text,
	"edited_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "epics_table" (
	"epic_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"prd_id" uuid,
	"legacy_epic_id" text,
	"epic_title" text NOT NULL,
	"epic_description" text,
	"epic_priority" text,
	"epic_features" jsonb,
	"epic_edit_count" integer DEFAULT 0,
	"time_stamp" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "jira_mappings_table" (
	"main_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"internal_id" uuid NOT NULL,
	"entity_type" text NOT NULL,
	"jira_id" text NOT NULL,
	"jira_url" text,
	"synced_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "prd_table" (
	"prd_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"prd_version" integer DEFAULT 1,
	"prd_content" jsonb,
	"prd_quality_score" numeric(5, 2),
	"prd_edit_count" integer DEFAULT 0,
	"prd_created_by" text,
	"prd_created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"project_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_name" text NOT NULL,
	"project_domain" text NOT NULL,
	"project_platform" text NOT NULL,
	"project_description" text NOT NULL,
	"project_created_by" text,
	"project_created_at" timestamp DEFAULT now(),
	"project_status" text DEFAULT 'draft',
	"project_published" timestamp,
	"user_feedback_rating" integer,
	"user_feedback_comment" text,
	"attachments" jsonb DEFAULT '[]'::jsonb,
	"current_step" integer DEFAULT 1 NOT NULL,
	"config" jsonb DEFAULT '{"grounded":true,"feStoriesOnly":false,"autoGenerateAssets":true,"generateUiPrompt":false}'::jsonb,
	"extracted_text" text,
	"pipeline_status" text DEFAULT 'idle' NOT NULL,
	"ui_prompt" text,
	"jira_payload" jsonb,
	"quality_data" jsonb,
	"ingestion_stats" jsonb,
	"jira_id_maps" jsonb
);
--> statement-breakpoint
CREATE TABLE "qa_governance_table" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"overall_score" integer,
	"risk_level" text,
	"coverage_by_type" jsonb,
	"critical_paths" jsonb
);
--> statement-breakpoint
CREATE TABLE "test_cases_table" (
	"test_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"us_id" uuid NOT NULL,
	"project_id" uuid,
	"ac_id" uuid,
	"legacy_test_id" text,
	"test_title" text NOT NULL,
	"test_steps" jsonb,
	"test_expected_result" text,
	"test_type" text DEFAULT 'functional',
	"test_status" text DEFAULT 'pending',
	"test_edit_count" integer DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE "us_governance_table" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"overall_score" integer,
	"pass_threshold" integer,
	"prd_epic_coverage" integer,
	"ac_quality" integer,
	"invest_score" integer,
	"clarity_score" integer
);
--> statement-breakpoint
CREATE TABLE "user_story_table" (
	"us_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"epic_id" uuid NOT NULL,
	"legacy_story_id" text,
	"us_title" text NOT NULL,
	"us_as_a" text,
	"us_i_want" text,
	"us_so_that" text,
	"us_quality_score" numeric(5, 2),
	"us_confidence" numeric(3, 2),
	"us_edit_count" integer DEFAULT 0,
	"us_jira_id" text,
	"story_type" text
);
--> statement-breakpoint
ALTER TABLE "acceptance_criteria_table" ADD CONSTRAINT "acceptance_criteria_table_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acceptance_criteria_table" ADD CONSTRAINT "acceptance_criteria_table_us_id_user_story_table_us_id_fk" FOREIGN KEY ("us_id") REFERENCES "public"."user_story_table"("us_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_obsrv_table" ADD CONSTRAINT "agent_obsrv_table_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capabilities_table" ADD CONSTRAINT "capabilities_table_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_settings" ADD CONSTRAINT "dashboard_settings_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edit_history_table" ADD CONSTRAINT "edit_history_table_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "epics_table" ADD CONSTRAINT "epics_table_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "epics_table" ADD CONSTRAINT "epics_table_prd_id_prd_table_prd_id_fk" FOREIGN KEY ("prd_id") REFERENCES "public"."prd_table"("prd_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jira_mappings_table" ADD CONSTRAINT "jira_mappings_table_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prd_table" ADD CONSTRAINT "prd_table_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_governance_table" ADD CONSTRAINT "qa_governance_table_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_cases_table" ADD CONSTRAINT "test_cases_table_us_id_user_story_table_us_id_fk" FOREIGN KEY ("us_id") REFERENCES "public"."user_story_table"("us_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_cases_table" ADD CONSTRAINT "test_cases_table_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_cases_table" ADD CONSTRAINT "test_cases_table_ac_id_acceptance_criteria_table_ac_id_fk" FOREIGN KEY ("ac_id") REFERENCES "public"."acceptance_criteria_table"("ac_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "us_governance_table" ADD CONSTRAINT "us_governance_table_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_story_table" ADD CONSTRAINT "user_story_table_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_story_table" ADD CONSTRAINT "user_story_table_epic_id_epics_table_epic_id_fk" FOREIGN KEY ("epic_id") REFERENCES "public"."epics_table"("epic_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_ac_project_id" ON "acceptance_criteria_table" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_ac_us_id" ON "acceptance_criteria_table" USING btree ("us_id");--> statement-breakpoint
CREATE INDEX "idx_obsrv_project_id" ON "agent_obsrv_table" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_cap_project_id" ON "capabilities_table" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_edit_project_id" ON "edit_history_table" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_edit_entity_id" ON "edit_history_table" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "idx_epic_project_id" ON "epics_table" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_jira_project_id" ON "jira_mappings_table" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_prd_project_id" ON "prd_table" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_qa_project_id" ON "qa_governance_table" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_tc_project_id" ON "test_cases_table" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_tc_us_id" ON "test_cases_table" USING btree ("us_id");--> statement-breakpoint
CREATE INDEX "idx_usgov_project_id" ON "us_governance_table" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_us_project_id" ON "user_story_table" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_us_epic_id" ON "user_story_table" USING btree ("epic_id");
CREATE TABLE "user_settings_table" (
	"setting_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL UNIQUE,
	"first_name" text,
	"last_name" text,
	"role" text DEFAULT 'business_analyst',
	"profile_image_url" text,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "jira_auth_settings_table" (
	"jira_setting_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL UNIQUE,
	"jira_base_url" text,
	"jira_email" text,
	"jira_api_token_hash" text,
	"project_key" text,
	"connection_status" text DEFAULT 'not_connected',
	"connected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "user_settings_table" ADD CONSTRAINT "user_settings_table_user_id_users_table_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "users_table"("user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "jira_auth_settings_table" ADD CONSTRAINT "jira_auth_settings_table_user_id_users_table_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "users_table"("user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_user_settings_user_id" ON "user_settings_table" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "idx_jira_auth_user_id" ON "jira_auth_settings_table" USING btree ("user_id");

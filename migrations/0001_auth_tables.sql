CREATE TABLE "users_table" (
	"user_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL UNIQUE,
	"password_hash" text NOT NULL,
	"display_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	"is_active" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_sessions_table" (
	"session_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"login_at" timestamp with time zone,
	"logout_at" timestamp with time zone,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "user_sessions_table" ADD CONSTRAINT "user_sessions_table_user_id_users_table_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "users_table"("user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_session_user_id" ON "user_sessions_table" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "idx_session_event_type" ON "user_sessions_table" USING btree ("event_type");

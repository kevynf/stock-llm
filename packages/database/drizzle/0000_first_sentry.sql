CREATE TABLE "app"."automations" (
	"id" text PRIMARY KEY NOT NULL,
	"chat_id" text NOT NULL,
	"revision" integer NOT NULL,
	"enabled" boolean NOT NULL,
	"next_run_at" timestamp with time zone,
	"baseline" text,
	"cursor" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."run_events" (
	"run_id" text NOT NULL,
	"sequence" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_events_run_id_sequence_pk" PRIMARY KEY("run_id","sequence")
);
--> statement-breakpoint
CREATE TABLE "app"."notifications" (
	"run_id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app"."preferences" (
	"id" text PRIMARY KEY NOT NULL,
	"config" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."automation_revisions" (
	"automation_id" text NOT NULL,
	"revision" integer NOT NULL,
	"spec" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_revisions_automation_id_revision_pk" PRIMARY KEY("automation_id","revision")
);
--> statement-breakpoint
CREATE TABLE "app"."runs" (
	"id" text PRIMARY KEY NOT NULL,
	"chat_id" text NOT NULL,
	"request_id" text NOT NULL,
	"input" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"automation_id" text,
	"revision" integer,
	"trial" boolean DEFAULT false NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease" text,
	"expires_at" timestamp with time zone,
	"attempt" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sequence" integer DEFAULT 0 NOT NULL,
	"model" text,
	"usage" jsonb,
	"error" text,
	"decision" text,
	CONSTRAINT "runs_request_id_unique" UNIQUE("request_id")
);
--> statement-breakpoint
CREATE TABLE "app"."threads" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"automation_id" text,
	CONSTRAINT "threads_automation_id_unique" UNIQUE("automation_id")
);
--> statement-breakpoint
CREATE TABLE "app"."watchlist" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"note" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."automations" ADD CONSTRAINT "automations_chat_id_threads_id_fk" FOREIGN KEY ("chat_id") REFERENCES "app"."threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."run_events" ADD CONSTRAINT "run_events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "app"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."notifications" ADD CONSTRAINT "notifications_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "app"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."automation_revisions" ADD CONSTRAINT "automation_revisions_automation_id_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "app"."automations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."runs" ADD CONSTRAINT "runs_chat_id_threads_id_fk" FOREIGN KEY ("chat_id") REFERENCES "app"."threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "thread_history" ON "app"."runs" USING btree ("chat_id","created_at","id");--> statement-breakpoint
CREATE INDEX "automation_history" ON "app"."runs" USING btree ("automation_id","created_at");--> statement-breakpoint
CREATE INDEX "pending_runs" ON "app"."runs" USING btree ("available_at","id") WHERE status = 'queued';--> statement-breakpoint
CREATE UNIQUE INDEX "thread_running" ON "app"."runs" USING btree ("chat_id") WHERE status = 'running';
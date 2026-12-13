CREATE TABLE "mcp_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"called_at" timestamp with time zone DEFAULT now() NOT NULL,
	"connection" text NOT NULL,
	"tool" text NOT NULL,
	"agent_id" uuid NOT NULL,
	"run_id" uuid,
	"conversation_id" uuid NOT NULL,
	"task_id" uuid,
	"grant_id" uuid,
	"refused" text,
	CONSTRAINT "mcp_calls_connection_check" CHECK ("mcp_calls"."connection" IN ('sentry')),
	CONSTRAINT "mcp_calls_refused_check" CHECK ("mcp_calls"."refused" IS NULL OR "mcp_calls"."refused" IN ('not_granted', 'tool_not_granted', 'expired', 'revoked', 'account_changed'))
);
--> statement-breakpoint
CREATE TABLE "mcp_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection" text NOT NULL,
	"agent_id" uuid NOT NULL,
	"task_id" uuid,
	"organization" text NOT NULL,
	"project" text NOT NULL,
	"credential_fingerprint" text NOT NULL,
	"tools" jsonb NOT NULL,
	"decision_id" uuid NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_because" text,
	"revoked_by" uuid,
	CONSTRAINT "mcp_grants_connection_check" CHECK ("mcp_grants"."connection" IN ('sentry')),
	CONSTRAINT "mcp_grants_revoked_because_check" CHECK ("mcp_grants"."revoked_because" IS NULL OR "mcp_grants"."revoked_because" IN ('owner', 'replaced', 'task_closed', 'task_handed_on', 'agent_archived')),
	CONSTRAINT "mcp_grants_revoked_check" CHECK (("mcp_grants"."revoked_at" IS NULL) = ("mcp_grants"."revoked_because" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "mcp_calls" ADD CONSTRAINT "mcp_calls_agent_id_actors_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_calls" ADD CONSTRAINT "mcp_calls_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_calls" ADD CONSTRAINT "mcp_calls_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_calls" ADD CONSTRAINT "mcp_calls_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_calls" ADD CONSTRAINT "mcp_calls_grant_id_mcp_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."mcp_grants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_agent_id_actors_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_decision_id_task_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."task_decisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_revoked_by_actors_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."actors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_mcp_calls_conversation" ON "mcp_calls" USING btree ("conversation_id","called_at");--> statement-breakpoint
CREATE INDEX "idx_mcp_calls_agent" ON "mcp_calls" USING btree ("agent_id","called_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_mcp_grants_agent_wide" ON "mcp_grants" USING btree ("agent_id","connection") WHERE "mcp_grants"."task_id" IS NULL AND "mcp_grants"."revoked_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_mcp_grants_task" ON "mcp_grants" USING btree ("task_id","agent_id","connection") WHERE "mcp_grants"."task_id" IS NOT NULL AND "mcp_grants"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_mcp_grants_agent" ON "mcp_grants" USING btree ("agent_id","connection","granted_at");
CREATE TABLE "push_outcomes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"day" date DEFAULT (now() AT TIME ZONE 'UTC')::date NOT NULL,
	"outcome" text NOT NULL,
	CONSTRAINT "push_outcomes_outcome_check" CHECK ("push_outcomes"."outcome" IN ('accepted', 'refused', 'gone', 'gave_up', 'no_device'))
);
--> statement-breakpoint
ALTER TABLE "push_outcomes" ADD CONSTRAINT "push_outcomes_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_push_outcomes_actor_day" ON "push_outcomes" USING btree ("actor_id","day");--> statement-breakpoint
CREATE INDEX "idx_push_outcomes_day" ON "push_outcomes" USING btree ("day");
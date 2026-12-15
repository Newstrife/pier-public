ALTER TABLE "read_states" ADD COLUMN "later_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "read_states" ADD COLUMN "later_seq" bigint;--> statement-breakpoint
CREATE INDEX "idx_read_states_later_due" ON "read_states" USING btree ("later_until") WHERE "read_states"."later_until" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "read_states" ADD CONSTRAINT "read_states_later_check" CHECK (("read_states"."later_until" IS NULL) = ("read_states"."later_seq" IS NULL) AND ("read_states"."later_until" IS NULL OR "read_states"."target_kind" = 'conv'));
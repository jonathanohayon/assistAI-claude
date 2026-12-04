-- ONE TRIAL PER VERIFIED E-MAIL (lib/trial-history.ts): a keyed hash of the
-- normalised address per site, written at account deletion and trial end
-- (no address in clear, no user id), plus two nullable users columns:
-- trial_restarted_at (the latest admin fresh trial) and trial_reused_at (the
-- account started with its trial already ended). Add-only: a NEW table and
-- two NULL columns, no data step, no backfill (accounts deleted before this
-- ships are not remembered).
CREATE TABLE IF NOT EXISTS "trial_history" (
	"email_hash" text NOT NULL,
	"site" text NOT NULL,
	"trial_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"number_used" boolean DEFAULT false NOT NULL,
	CONSTRAINT "trial_history_email_site" UNIQUE("email_hash","site")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "trial_restarted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "trial_reused_at" timestamp with time zone;

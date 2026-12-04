-- ONE TRIAL PER VERIFIED E-MAIL (lib/trial-history.ts): a keyed hash of the
-- normalised address per site, written at account deletion and trial end.
-- No address in clear, no user id. Add-only: a NEW table, no data step, no
-- backfill (accounts deleted before this ships are not remembered).
CREATE TABLE IF NOT EXISTS "trial_history" (
	"email_hash" text NOT NULL,
	"site" text NOT NULL,
	"trial_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"number_used" boolean DEFAULT false NOT NULL,
	CONSTRAINT "trial_history_email_site" UNIQUE("email_hash","site")
);

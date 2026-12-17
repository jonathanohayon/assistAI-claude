-- ONE TRIAL PER VERIFIED E-MAIL FAILS CLOSED (lib/trial-history.ts): when the
-- trial history cannot be asked at verification (no TRIAL_EMAIL_KEY, a lookup
-- error), the account is created verified with its trial DEFERRED (paused,
-- never started) instead of a fresh trial; an admin starts it with the fresh
-- trial (lib/trial-override.ts, which clears both columns). Two NULL users
-- columns (NULL = not deferred) and a CHECK on the cause's closed values
-- (key_missing / lookup_failed). Schema only, no data step, no backfill: the
-- CHECK holds on every existing row (all NULL). Idempotent: ADD COLUMN IF NOT
-- EXISTS, the constraint added inside a DO block (duplicate_object ignored).
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "trial_deferred_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "trial_deferred_cause" text;--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "users" ADD CONSTRAINT "users_trial_deferred_cause_check" CHECK ("users"."trial_deferred_cause" IN ('key_missing', 'lookup_failed'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

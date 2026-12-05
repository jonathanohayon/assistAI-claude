-- Connector number claims: the 'unknown' status (a purchase whose answer was
-- lost: timeout / network; reconciled by the connector-numbers cleanup) and
-- release_attempts (failed provider attempts; a CRITICAL alert past
-- RELEASE_ATTEMPTS_BEFORE_CRITICAL). Add-only, no data step: the status
-- CHECK is only WIDENED (every existing row still passes), the new column
-- has a constant default.
ALTER TABLE "connector_number_claims" ADD COLUMN IF NOT EXISTS "release_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_number_claims" DROP CONSTRAINT IF EXISTS "connector_number_claims_status_check";--> statement-breakpoint
ALTER TABLE "connector_number_claims" ADD CONSTRAINT "connector_number_claims_status_check" CHECK ("connector_number_claims"."status" IN ('pending', 'unknown', 'active', 'releasing', 'released', 'failed'));

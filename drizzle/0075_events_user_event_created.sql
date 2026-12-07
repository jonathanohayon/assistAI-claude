-- Per-tenant events lookups (app/api/calls/end/route.ts WhatsApp dedup:
-- user_id + source + event IN (...) + created_at > cutoff;
-- app/api/dashboard/call-me/route.ts cooldown: user_id + event, ORDER BY
-- created_at DESC LIMIT 1) were sequential scans. Add-only: one index, no
-- data step. Built at boot, not CONCURRENTLY (drizzle runs migrations in one
-- transaction; the table is small in prod).
CREATE INDEX IF NOT EXISTS "events_user_event_created_idx" ON "events" USING btree ("user_id","event","created_at");

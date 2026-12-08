-- A TEST SESSION IS A MARKED calls ROW (lib/calls/is-test.ts): calls/end with
-- `isTest: true` inserts the row with is_test = true (duration, engine,
-- connector; empty transcript and summary). Minutes and cost readers count
-- it; every reader that counts or lists CALLS filters is_test = false.
-- Add-only: one NOT NULL column with a constant default (every existing row
-- is a real call = false), no data step, no backfill, no index.
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "is_test" boolean DEFAULT false NOT NULL;

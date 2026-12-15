-- Per-tenant reads of "calls" (dashboard stats, billing stats, products
-- usage, trial gate, owner digest, finance, the connectors page) filter on
-- user_id: sequential scans, since the FK (0001) creates no index. Add-only:
-- one index, no data step. NOT CONCURRENTLY: drizzle runs every pending
-- migration inside one transaction (drizzle-orm pg-core/dialect.js migrate),
-- where CREATE INDEX CONCURRENTLY is refused. A plain CREATE INDEX takes a
-- SHARE lock on "calls" while it builds: reads go on, writes wait.
CREATE INDEX IF NOT EXISTS "calls_user_id_idx" ON "calls" USING btree ("user_id");

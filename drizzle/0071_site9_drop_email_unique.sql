-- SITE9: drop the GLOBAL unique e-mail so the same e-mail can own one account
-- per site. The ONE agreed DROP migration (VP-agreed exception to "migrations
-- only ADD"). No data step. Guard: abort unless the per-site unique index
-- users_site_email_unique (site, lower(email)) exists, is UNIQUE and VALID,
-- so the drop can never leave users.email without a uniqueness rule.
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_index i
		JOIN pg_class c ON c.oid = i.indexrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE c.relname = 'users_site_email_unique'
			AND n.nspname = 'public'
			AND i.indrelid = 'public.users'::regclass
			AND i.indisunique
			AND i.indisvalid
	) THEN
		RAISE EXCEPTION 'SITE9 guard: users_site_email_unique is missing, not unique or not valid; users_email_unique NOT dropped';
	END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_email_unique";

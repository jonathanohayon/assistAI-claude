ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "site" text DEFAULT 'reception' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "users" ADD CONSTRAINT "users_site_check" CHECK ("users"."site" IN ('reception', 'leads', 'vox'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$
DECLARE dup_groups integer;
BEGIN
	IF to_regclass('public.users_site_email_unique') IS NULL THEN
		SELECT count(*) INTO dup_groups FROM (
			SELECT 1 FROM "users" GROUP BY "site", lower("email") HAVING count(*) > 1
		) d;
		IF dup_groups > 0 THEN
			RAISE EXCEPTION 'SITE1 migration 0066_users_site: % e-mail group(s) differ only by case within one site; the unique index users_site_email_unique cannot be built. Merge or fix those accounts first (read-only check: SELECT site, lower(email), count(*) FROM users GROUP BY 1, 2 HAVING count(*) > 1).', dup_groups;
		END IF;
	END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_site_email_unique" ON "users" USING btree ("site",lower("email"));

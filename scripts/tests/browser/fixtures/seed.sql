-- Browser suites (npm run test:browser): MOCK accounts only. The repo is
-- PUBLIC: example.com addresses, neutral names, no phone number.
-- The password hash comes in as the psql variable :h, from a password the
-- runner GENERATES at seed time (never in the repo, never printed).
-- Idempotent: an earlier run's browser accounts (and, by cascade, their rows)
-- are removed first, so the suites always start from an empty sheet.
-- Guarded by scripts/tests/browser-fixtures-guard.test.ts.
-- The DB rate limiters (lib/rate-limit-db.ts: one app_settings row per
-- bucket, key 'rate_limit:<bucket>', value {"<user id>": [epoch ms, ...]};
-- the website scan's is 'rate_limit:website_scan', 5 per account per hour):
-- the browser accounts' entries are removed first, so no flow starts with an
-- earlier run's scans, and their stale ids never count toward a global cap.
-- Throwaway database only; the app code is untouched.
update app_settings
   set value = (value::jsonb - coalesce((select array_agg(id::text) from users where email like 'browser-%@example.com'), '{}'::text[]))::text,
       updated_at = now()
 where key like 'rate_limit:%'
   and jsonb_typeof(value::jsonb) = 'object';

delete from users where email like 'browser-%@example.com';

insert into users (email, password_hash, display_name, email_verified, site, locale, subscription_status, trial_ends_at, time_zone)
select format('browser-%s@example.com', lpad(n::text, 2, '0')),
       :'h',
       format('Atelier Exemple %s', lpad(n::text, 2, '0')),
       true,
       'reception',
       'fr',
       'trialing',
       now() + interval '10 days',
       'Europe/Paris'
from generate_series(1, 28) as n;

-- browser-23: the admin mock account (helpers.ts ACCOUNTS.admin).
update users set role = 'admin' where email = 'browser-23@example.com';

-- browser-24: the VOX mock account (helpers.ts ACCOUNTS.vox): accounts are
-- per site (users.site), so the vox sign-in only knows a site = 'vox' account.
update users set site = 'vox' where email = 'browser-24@example.com';
-- ... and role admin: the runner opens the connector writes for ADMIN
-- sessions only (CONNECTORS_WRITE=admin, CLIENT_AGENT=admin), so the vox
-- wizard is writable for this account and for no reception flow account
-- (suite 93 (e): the « i » notes of the wizard's step 1).
update users set role = 'admin' where email = 'browser-24@example.com';

insert into agent_configs (user_id, instructions, greeting_instructions)
select id, '', '' from users where email like 'browser-%@example.com';

-- Browser suites (npm run test:browser): MOCK accounts only. The repo is
-- PUBLIC: example.com addresses, neutral names, no phone number.
-- The password hash comes in as the psql variable :h, from a password the
-- runner GENERATES at seed time (never in the repo, never printed).
-- Idempotent: an earlier run's browser accounts (and, by cascade, their rows)
-- are removed first, so the suites always start from an empty sheet.
-- Guarded by scripts/tests/browser-fixtures-guard.test.ts.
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
from generate_series(1, 16) as n;

insert into agent_configs (user_id, instructions, greeting_instructions)
select id, '', '' from users where email like 'browser-%@example.com';

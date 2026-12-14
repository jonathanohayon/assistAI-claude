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
from generate_series(1, 31) as n;

-- browser-23: the admin mock account (helpers.ts ACCOUNTS.admin).
update users set role = 'admin' where email = 'browser-23@example.com';

-- browser-24: the VOX mock account (helpers.ts ACCOUNTS.vox): accounts are
-- per site (users.site), so the vox sign-in only knows a site = 'vox' account.
update users set site = 'vox' where email = 'browser-24@example.com';

-- browser-29: the second VOX mock account (ACCOUNTS.vox[1]) and its ONE mock
-- agent (connectors: user_id, name, url, mode; every other column at its
-- default: no secret, no number, enabled, never tested), so suite 93's (f')
-- captures can draw the agent editor. Its address is the SAMPLE agent's
-- (lib/sample-agent.ts SAMPLE_AGENT_URL, a public product constant), so the
-- editor shows its « Agent d'exemple » marker for VP's captures (task C). A separate account, not browser-24:
-- the trial allows one agent (lib/connectors/limits.ts trial: 1), so an agent
-- on browser-24 would turn its wizard (suite 93 (f)) into the limit page.
update users set site = 'vox' where email = 'browser-29@example.com';
insert into connectors (user_id, name, url, mode)
select id, 'Agent exemple', 'https://aitamara.com/api/public/sample-agent', 'voice'
from users where email = 'browser-29@example.com';

insert into agent_configs (user_id, instructions, greeting_instructions)
select id, '', '' from users where email like 'browser-%@example.com';

-- browser-30 / browser-31: the « Écouter » rate check (helpers.ts
-- ACCOUNTS["listen-rate"]): a non-default pace on an OpenAI account (NULL
-- provider = OpenAI) and on a Grok account. The legacy columns only (no
-- stored voice), so the server's RECEPTION_STORED_VOICE switch changes nothing.
update agent_configs set voice = 'marin', speed = 1, voice_profile = '{"pace": "fast"}'::jsonb, primary_language = 'fr'
 where user_id = (select id from users where email = 'browser-30@example.com');
update agent_configs set voice = 'marin', speed = 1, realtime_provider = 'xai', voice_profile = '{"pace": "fast"}'::jsonb, primary_language = 'fr'
 where user_id = (select id from users where email = 'browser-31@example.com');

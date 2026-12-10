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
from generate_series(1, 32) as n;

-- browser-23: the admin mock account (helpers.ts ACCOUNTS.admin).
update users set role = 'admin' where email = 'browser-23@example.com';

-- browser-24: the VOX mock account (helpers.ts ACCOUNTS.vox): accounts are
-- per site (users.site), so the vox sign-in only knows a site = 'vox' account.
update users set site = 'vox' where email = 'browser-24@example.com';

insert into agent_configs (user_id, instructions, greeting_instructions)
select id, '', '' from users where email like 'browser-%@example.com';

-- browser-29 / browser-30: the « Écouter » rate check (helpers.ts
-- ACCOUNTS["listen-rate"]): a non-default pace on an OpenAI account (NULL
-- provider = OpenAI) and on a Grok account. The legacy columns only (no
-- stored voice), so the server's RECEPTION_STORED_VOICE switch changes nothing.
update agent_configs set voice = 'marin', speed = 1, voice_profile = '{"pace": "fast"}'::jsonb, primary_language = 'fr'
 where user_id = (select id from users where email = 'browser-29@example.com');
update agent_configs set voice = 'marin', speed = 1, realtime_provider = 'xai', voice_profile = '{"pace": "fast"}'::jsonb, primary_language = 'fr'
 where user_id = (select id from users where email = 'browser-30@example.com');

-- browser-31 / browser-32: the VOX « Écouter » rate check (helpers.ts
-- ACCOUNTS["vox-listen-rate"], suite 10): two vox accounts, each with ONE mock
-- agent (a connector, fixed id: helpers.ts VOX_LISTEN_AGENT) with its own
-- v2 voice (engine "auto": the account's; suite 10 checks these two JSONs
-- against tamara-voice's own default voice):
--   31, OpenAI (NULL provider): the default voice (speed scale at its middle
--       stop, « par défaut »); the suite moves it to « rapide » ON SCREEN
--       (unsaved, never saved);
--   32, Grok: the same voice SAVED at « rapide » (style.speed 4); Grok shows
--       no speed scale.
update users set site = 'vox' where email in ('browser-31@example.com', 'browser-32@example.com');
update agent_configs set voice = 'marin', speed = 1, primary_language = 'fr'
 where user_id = (select id from users where email = 'browser-31@example.com');
update agent_configs set voice = 'marin', speed = 1, realtime_provider = 'xai', primary_language = 'fr'
 where user_id = (select id from users where email = 'browser-32@example.com');
insert into connectors (id, user_id, name, mode, voice_config)
select c.id::uuid, u.id, 'Agent exemple', 'voice', c.voice::jsonb
  from (values
    ('00000000-0000-4000-8000-0000000b0031', 'browser-31@example.com',
     '{"version":2,"voiceId":"marin","sampleStyle":"warm","patience":3,"bargeIn":true,"keyTerms":[],"pronunciations":[],"noiseReduction":8,"languageLock":false,"engine":"auto","advanced":{"speed":null,"model":null,"languageHint":"auto","voiceOverrides":{},"minInterruptionMs":500,"idleHangupSec":30,"maxDurationMin":30,"fillers":true,"speakingStyle":"","openaiTurnMode":"server_vad","openaiEagerness":"auto","openaiNoiseReduction":"off","openaiReasoning":"default","grokReasoning":"high"}}'),
    ('00000000-0000-4000-8000-0000000b0032', 'browser-32@example.com',
     '{"version":2,"voiceId":"marin","sampleStyle":"warm","style":{"speed":4},"patience":3,"bargeIn":true,"keyTerms":[],"pronunciations":[],"noiseReduction":8,"languageLock":false,"engine":"auto","advanced":{"speed":null,"model":null,"languageHint":"auto","voiceOverrides":{},"minInterruptionMs":500,"idleHangupSec":30,"maxDurationMin":30,"fillers":true,"speakingStyle":"","openaiTurnMode":"server_vad","openaiEagerness":"auto","openaiNoiseReduction":"off","openaiReasoning":"default","grokReasoning":"high"}}')
  ) as c(id, email, voice)
  join users u on u.email = c.email;

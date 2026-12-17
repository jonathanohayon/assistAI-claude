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

-- connector_number_claims.user_id is not a foreign key (the rows outlive an
-- account on purpose), so the browser accounts' claim rows go first, by hand.
delete from connector_number_claims where user_id in (select id from users where email like 'browser-%@example.com');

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
from generate_series(1, 37) as n;

-- browser-23: the admin mock account (helpers.ts ACCOUNTS.admin).
update users set role = 'admin' where email = 'browser-23@example.com';

-- browser-24: the VOX mock account (helpers.ts ACCOUNTS.vox): accounts are
-- per site (users.site), so the vox sign-in only knows a site = 'vox' account.
update users set site = 'vox' where email = 'browser-24@example.com';

-- browser-29: the second VOX mock account (ACCOUNTS.vox[1]) and its ONE mock
-- agent (connectors: user_id, name, url, mode; every other column at its
-- default: no secret, no number, enabled, never tested), so suite 93's (f')
-- captures can draw the agent editor (an example.com address: the fixtures guard; suite 93 (f')
-- points it at SAMPLE_AGENT_URL at run time, from the constant, for the marker capture). A separate account, not browser-24:
-- browser-24 stays agentless (its wizard, suite 93 (f), starts empty); the
-- trial limit itself is read from lib/connectors/limits.ts (trial: 2 since 16/12).
update users set site = 'vox' where email = 'browser-29@example.com';
insert into connectors (user_id, name, url, mode)
select id, 'Agent exemple', 'https://agent.example.com/vox', 'voice'
from users where email = 'browser-29@example.com';

-- browser-32: a VOX mock account whose trial number is ALREADY USED
-- (helpers.ts ACCOUNTS["vox-number-refused"]): one RELEASED claim row (a
-- dry provider, the reserved +33 1 99 00 range, no provider SID, 30 days old:
-- outside the daily cap's window), so the claim gate answers
-- number_entitlement_trial_used and the wizard's step 3 starts blocked
-- (suite 93's --numbers-dry captures). No connector: the wizard is open.
update users set site = 'vox' where email = 'browser-32@example.com';
insert into connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status, created_at, updated_at, released_at)
select id, 'vox', 'browser-seed-32', '+33199000932', 'FR', 'dry', 'released', now() - interval '30 days', now() - interval '30 days', now() - interval '30 days'
from users where email = 'browser-32@example.com';

-- browser-34 / browser-35: suite 95's VOX accounts (helpers.ts
-- ACCOUNTS["app-shell"]): browser-34 owns ONE mock agent (as browser-29:
-- user_id, name, url, mode; no secret, no number), the rail's « Mes agents »;
-- suite 95 (c) adds four long-named mock agents at run time (example.com
-- address) and deletes them after. browser-35 has no agent: the new-agent
-- wizard's captures (an agent would turn it into the trial's limit page).
update users set site = 'vox' where email in ('browser-34@example.com', 'browser-35@example.com');
-- browser-35 also CREATES an agent through the real wizard (suite 95's rail
-- re-read check): a create needs the connect product (lib/connectors/write.ts
-- connectRefusal, 409 connect_not_owned otherwise), which a real vox sign-up
-- writes (lib/auth/provision-tenant.ts VOX_SIGNUP_PRODUCTS); the generic seed
-- above leaves products NULL (grandfathered reception only).
update users set products = '{"base": "connect", "addons": []}'::jsonb where email = 'browser-35@example.com';
insert into connectors (user_id, name, url, mode)
select id, 'Agent exemple', 'https://agent.example.com/vox', 'voice'
from users where email = 'browser-34@example.com';

-- browser-36: suite 96's VOX owner (helpers.ts ACCOUNTS["vox-voice"]): ONE mock
-- agent (as browser-34: user_id, name, url, mode; no secret, no number), its
-- « Voix et style » (the voice module) on the agent page. Suite 96 saves its
-- name and its voice through the page's ONE bar and puts both back after.
update users set site = 'vox' where email = 'browser-36@example.com';
insert into connectors (user_id, name, url, mode)
select id, 'Agent exemple', 'https://agent.example.com/vox', 'voice'
from users where email = 'browser-36@example.com';

-- browser-37: suite 94's DEFERRED-trial account (helpers.ts ACCOUNTS["trial-deferred"]):
-- the trial could not start (VP 17/12), so the account is paused with
-- users.trial_deferred_at / trial_deferred_cause set (exactly what
-- lib/trial-history.ts trialDeferredFrom reads; a mock cause). Its dashboard
-- shows the gate's deferred variant. Read-only: suite 94 (f) only looks.
update users
   set subscription_status = 'trial_paused',
       trial_ends_at = now(),
       trial_deferred_at = now(),
       trial_deferred_cause = 'key_missing'
 where email = 'browser-37@example.com';

-- Q3 (VP 17/12, item 7): the style switch OPENS warmth + emotion on OpenAI only (app_settings
-- 'voice_style_opened_v1', lib/voice/style-opened.ts; read per request). The vox voice view then shows
-- them on browser-36's « Comme le compte » (OpenAI) and NOT on its Grok option (closed there), so suite 96
-- section 10 switches engines onto a REAL hidden control (the held slot + the module's sentence). The
-- premise is pinned by scripts/tests/voice-module-q3-seed-premise.test.ts. Throwaway database only.
insert into app_settings (key, value) values ('voice_style_opened_v1', '{"openai":["warmth","emotion"]}')
on conflict (key) do update set value = excluded.value, updated_at = now();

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

-- browser-23 (the admin mock account): ONE mock outbound agent, for suite 91's
-- --captures of the outbound places' voice label (the agents list and the
-- agent editor; outbound is admin-only since the 2026-11 grid, and its API
-- scopes to the session user). No flow writes it; no phone number.
insert into outbound_agents (user_id, name, agent_name, voice, language)
select id, 'Agent exemple', 'Agent exemple', 'cedar', 'fr'
from users where email = 'browser-23@example.com';

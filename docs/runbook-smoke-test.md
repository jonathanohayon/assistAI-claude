# Runbook: post-deploy smoke test

Run after every production deploy of the web service (and after rotating keys).

```bash
BASE_URL=https://aitamara.com \
KNOWN_PHONE=<a tenant's number, E.164> \
INTERNAL_SECRET=<same value as on Railway> \
OPENAI_API_KEY=<the production key> \
  npx tsx scripts/smoke-prod.ts
```

Exit code `0` = all checks passed, `1` = at least one failed. Each line says what was expected.

## What it checks

| Check | Expected | A failure usually means |
|---|---|---|
| Landing `/` | 200 | Deploy failed or crashed at boot. Check the Railway deploy logs. |
| `/api/agent/config?phone=<KNOWN_PHONE>` (internal secret) | 200 | The admin's number lost its `phone_numbers` row, or the trial gate cut the admin. |
| `/api/agent/config?phone=<unknown>` | 404 `unknown_number` | The silent default-tenant fallback is back: strangers' callers get another tenant's agent. |
| Anonymous `POST /api/calendar/find` and `/cancel` | 401 | The anonymous 401 gate is gone: anyone can read or delete events. |
| Anonymous `POST /api/calendar/availability` | 401 | Anyone can read the env calendar's free/busy (the removed anonymous demo mode is back). Fails on a deploy older than this check. |
| `GET https://api.openai.com/v1/models` with the prod key | 200 | **The voice agent cannot answer any call.** Rotate `OPENAI_API_KEY` on Railway (web + worker). |
| `--rate-limit` only: 6 anonymous `POST /api/session` | a 429 by the 6th | Anyone can mint Realtime sessions on our OpenAI bill. |

## Side effects (it is read-only, with two traces)

- The unknown-number probe logs one `unknown_dialed_number` event (level error). Expected; ignore it.
- `--rate-limit` mints up to 6 anonymous demo sessions (free unless used) and uses up **your IP's** demo quota for 10 minutes. You won't be able to try the landing demo from that IP right after. Off by default.
- Nothing is booked, cancelled, or written to a calendar or sheet. The calendar probes use a fake phone and a fake event id, so they match nothing even on a broken deploy.

## Options

| Env | Default | |
|---|---|---|
| `BASE_URL` | `https://aitamara.com` | Target. Works against a local `next start` too. |
| `KNOWN_PHONE` | none, required | A number that must resolve to a tenant (E.164, e.g. `+972500000000`). Without it the script stops before any check. |
| `UNKNOWN_PHONE` | `+15555550100` | Reserved fictional US number, never ours. |

## After rotating the OpenAI key

1. Set the new `OPENAI_API_KEY` on **both** Railway services: web (`assistAI-claude`) and worker (`assistAI-claude-agent`).
2. **Restart the worker** even if Railway didn't redeploy it. A Realtime session that outlived its call keeps reconnecting with whatever state it had, and a restart is the only guaranteed way to kill it (assistAI-claude-agent#14 closes sessions at job end from now on).
3. Run this smoke test: the OpenAI check must PASS.
4. Place one real call (below) and confirm `realtime_session_shutdown` reads `closed` after hang-up.

## Not covered (do it by hand after a deploy that touches calls)

Place one real call to the `KNOWN_PHONE` number and check in the events table: `call_started`, `agent_config_loaded` (`phone_match`), `call_metrics` with a non-zero `greetingMs`, and `twilio_signature_valid` if the call went through the voice bridge.

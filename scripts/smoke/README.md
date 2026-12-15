# Post-deploy smokes

## `landing-demo.mjs`: the landing voice demo (#711)

```bash
node scripts/smoke/landing-demo.mjs <BASE_URL> [--timeout-ms 15000]
```

`BASE_URL` is required: there is no default host. No secret and no key are needed. Output is one parseable line per check, then exit code `0` (all passed), `1` (a check failed) or `2` (bad usage):

```
ok landing data-voice-demo-button present
ok session model gpt-realtime-2 (dry, no key minted)
```

| Check | Passes when |
|---|---|
| `landing` | `GET <BASE>/` answers 200 and the HTML carries `data-voice-demo-button` (the demo's start button, `components/VoiceAgent.tsx`). |
| `session` | `POST <BASE>/api/session?dry=1` answers 200 with exactly `{ ok: true, model }`, `model` non-empty and shaped like a provider model id (what the real path puts in `?model=` of its WebRTC URL). |

**Cost: nothing.** `?dry=1` (`lib/session-dry-run.ts`) is unauthenticated and derives the model as a real demo session does (`app/api/session/route.ts` `sessionModel`), but never mints a provider key and never calls a provider: no WebRTC / SDP exchange, no audio. It takes no slot of the real demo rate limit; it has its own per-IP bucket (`demo_session_dry`, 10 per 10 min, 100 site-wide). If the server answers with a key (a deploy older than `?dry=1`), the check fails and the key is never printed; every printed reason is redacted.

Each request has its own timeout (`--timeout-ms`, default 15 s).

**Where it runs:** from the VP's deployment watch, for now, after each web deploy.

Units: `scripts/tests/smoke-landing-demo.test.ts` (a local mock server on 127.0.0.1, never a real host) and `scripts/tests/session-dry-run.test.ts` (the route's dry path).

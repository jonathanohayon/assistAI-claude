# Post-deploy smokes

## `landing-demo.mjs`: the landing voice demo (#711)

```bash
INTERNAL_SECRET=<same value as on the web service> \
  node scripts/smoke/landing-demo.mjs <BASE_URL> --model <expected demo model id> [--timeout-ms 15000]
```

`BASE_URL` is required: there is no default host. Output is one parseable line per check, then exit code `0` (all passed), `1` (a check failed) or `2` (bad usage):

```
ok landing data-voice-demo-button present
fail session model gpt-realtime in webrtc_url, expected gpt-realtime-2
```

| Check | Passes when |
|---|---|
| `landing` | `GET <BASE>/` answers 200 and the HTML carries `data-voice-demo-button` (the demo's start button, `components/VoiceAgent.tsx`). |
| `session` | `POST <BASE>/api/session` with `x-smoke-dry-run: 1` + `x-internal-secret` answers 200, `dry_run: true`, the provider key configured, and the expected model in `webrtc_url`'s `model` query. |

**Cost: nothing.** The dry run resolves the model and SDP URL as a real demo session does (`app/api/session/route.ts` `sessionModel`) but never calls the provider: no ephemeral key is minted, no WebRTC / SDP exchange, no audio, and the anonymous demo rate limit is not spent. A wrong or missing secret gets 401, never a real session. If the server answers with a real minted key (a deploy older than the dry-run mode), the check fails and the key is never printed; every printed reason is redacted.

Each request has its own timeout (`--timeout-ms`, default 15 s).

**Where it runs (VP decides):**

- **A. Railway post-deploy step** on the web service: runs after every deploy without anyone; needs `INTERNAL_SECRET` and the expected model available to that step, and a red result only shows in the deploy logs unless wired to an alert.
- **B. VP's post-deploy checklist script**: one more line next to `scripts/smoke-prod.ts` (`docs/runbook-smoke-test.md`); runs only when someone runs the checklist.

Units: `scripts/tests/smoke-landing-demo.test.ts` (a local mock server on 127.0.0.1, never a real host).

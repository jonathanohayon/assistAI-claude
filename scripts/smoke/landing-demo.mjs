#!/usr/bin/env node
// Post-deploy smoke of the landing voice demo (#711).
//
//   INTERNAL_SECRET=<same value as on the web service> \
//     node scripts/smoke/landing-demo.mjs <BASE_URL> --model <expected demo model id> [--timeout-ms 15000]
//
// BASE_URL is required (no default host). Two checks, one line each:
//   ok|fail landing  GET <BASE>/ answers 200 and the HTML carries the demo
//                    button's marker (data-voice-demo-button, components/VoiceAgent.tsx).
//   ok|fail session  POST <BASE>/api/session in DRY-RUN mode (headers
//                    x-smoke-dry-run + x-internal-secret) answers 200 with the
//                    expected model in the WebRTC URL's query.
// Exit code 0 = both passed, 1 = at least one failed, 2 = bad usage.
//
// COST: nothing. The dry run resolves the demo's model and SDP URL exactly as
// a real demo session (app/api/session/route.ts sessionModel) but never calls
// the provider: no client secret is minted, no WebRTC / SDP exchange, no audio,
// the anonymous demo limiter is not spent. A real (non dry-run) 200 would mint
// one ephemeral provider key per run; this script refuses such an answer
// (fail session) and never prints it. Every printed reason is redacted
// (landing-demo-lib.mjs redact); the secret only goes into the request header.
//
// WHERE IT RUNS: undecided (VP). Option A: a Railway post-deploy step on the
// web service. Option B: a line in the VP's post-deploy checklist script.
// See scripts/smoke/README.md.
import { parseArgs, runSmoke } from "./landing-demo-lib.mjs";

let args;
try {
  args = parseArgs(process.argv.slice(2), process.env);
} catch (e) {
  console.error(`usage: INTERNAL_SECRET=… node scripts/smoke/landing-demo.mjs <BASE_URL> --model <id> [--timeout-ms N]\n${e.message}`);
  process.exit(2);
}

const { lines, ok } = await runSmoke({ ...args, secret: process.env.INTERNAL_SECRET });
for (const line of lines) console.log(line);
process.exit(ok ? 0 : 1);

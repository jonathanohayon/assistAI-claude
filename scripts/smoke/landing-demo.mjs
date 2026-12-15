#!/usr/bin/env node
// Post-deploy smoke of the landing voice demo (#711).
//
//   node scripts/smoke/landing-demo.mjs <BASE_URL> [--timeout-ms 15000]
//
// BASE_URL is required (no default host). No secret, no key. Two checks, one
// line each:
//   ok|fail landing  GET <BASE>/ answers 200 and the HTML carries the demo
//                    button's marker (data-voice-demo-button, components/VoiceAgent.tsx).
//   ok|fail session  POST <BASE>/api/session?dry=1 answers 200 with exactly
//                    { ok: true, model }, model non-empty and shaped like the
//                    id the real path puts in its WebRTC URL.
// Exit code 0 = both passed, 1 = at least one failed, 2 = bad usage.
//
// COST: nothing. ?dry=1 (lib/session-dry-run.ts) derives the model as a real
// demo session does (app/api/session/route.ts sessionModel) but never mints a
// provider key and never calls a provider: no WebRTC / SDP exchange, no audio.
// It takes no slot of the real demo limit; it has its own per-IP bucket
// (10 per 10 min). An answer carrying a key (a deploy without ?dry=1) fails
// the check and is never printed; every printed reason is redacted.
//
// WHERE IT RUNS: from the VP's deployment watch for now (scripts/smoke/README.md).
import { parseArgs, runSmoke } from "./landing-demo-lib.mjs";

let args;
try {
  args = parseArgs(process.argv.slice(2));
} catch (e) {
  console.error(`usage: node scripts/smoke/landing-demo.mjs <BASE_URL> [--timeout-ms N]\n${e.message}`);
  process.exit(2);
}

const { lines, ok } = await runSmoke(args);
for (const line of lines) console.log(line);
process.exit(ok ? 0 : 1);

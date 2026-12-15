// #671 OpenAI GPT-Live, the web's side of a GPT-Live call's end:
//   1. /api/calls/end's body: `realtimeProvider: "openai_live"` is kept (stored
//      on the calls row, not dropped to null); `recapCallerOnly` strict (only
//      `true`); every other body parses as before (the key false).
//   2. The recap: with `callerOnly` the model reads ONLY the caller's turns and
//      is told so; without it the transcript and the prompt are byte-identical
//      to today (the stored transcript is never touched).
//   3. The admin call log: « GPT-Live 1.1 », a fallback « repli depuis GPT-Live »,
//      GPT-Live's per-minute floor shown as per-minute; other engines unchanged.
// Mock data only; the summary model call is a stubbed fetch (no network).
// Run with:  npx tsx scripts/tests/gpt-live-recap.test.ts
import assert from "node:assert/strict";

import { parseCallEndBody } from "../../lib/call-end-body";
import { callPricing, engineDisplayName, fallbackFromDisplayName } from "../../lib/call-engine";
import { CALLER_ONLY_NOTE, recapTranscript, summarizeCall } from "../../lib/summarize";

let groups = 0;
const ok = (m: string) => {
  groups++;
  console.log(`  ok - ${m}`);
};

// ── 1. The body ──────────────────────────────────────────────────────────
const body = { fromNumber: "+15550000001", toNumber: "+15550000002", transcript: [{ role: "user", text: "Bonjour" }] };
assert.equal(parseCallEndBody({ ...body, realtimeProvider: "openai_live", realtimeModel: "gpt-live-1.1" }).realtimeProvider, "openai_live");
assert.equal(parseCallEndBody({ ...body, realtimeProvider: "openai-live" }).realtimeProvider, null, "a near miss is not kept");
assert.equal(parseCallEndBody({ ...body, realtimeProvider: "xai" }).realtimeProvider, "xai", "presence: the others unchanged");
assert.equal(parseCallEndBody({ ...body, recapCallerOnly: true }).recapCallerOnly, true);
for (const v of [undefined, false, "true", 1, null]) assert.equal(parseCallEndBody({ ...body, recapCallerOnly: v }).recapCallerOnly, false, String(v));
ok("body: openai_live kept; recapCallerOnly strict (only true); others unchanged");

// ── 2. The recap ─────────────────────────────────────────────────────────
const t = [
  { role: "user" as const, text: "Je voudrais un rendez-vous mardi." },
  { role: "assistant" as const, text: "Mardi à 10 h, c'est noté." },
  { role: "user" as const, text: "Merci." },
];
assert.deepEqual(recapTranscript(t, true), [t[0], t[2]], "caller-only: the caller's turns only");
assert.equal(recapTranscript(t, false), t, "otherwise the SAME array");
assert.equal(t.length, 3, "the transcript itself is never touched");

async function recapPrompts() {
  const seen: string[] = [];
  const realFetch = globalThis.fetch;
  const realKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "mock-key";
  globalThis.fetch = (async (_u: string, init?: RequestInit) => {
    seen.push((JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> }).messages[1]!.content);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ forClient: "", forOwner: "x", ownerMessage: "" }) } }] }), { status: 200 });
  }) as typeof fetch;
  try {
    await summarizeCall(t, null, "fr", "");
    await summarizeCall(t, null, "fr", "", false);
    await summarizeCall(t, null, "fr", "", true);
  } finally {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = realKey;
  }
  const [today, explicitFalse, live] = seen;
  assert.equal(explicitFalse, today, "callerOnly false = today's prompt, byte for byte");
  assert.match(today!, /Secrétaire: Mardi à 10 h/, "presence: today the model reads Tamara's side");
  assert.doesNotMatch(live!, /Secrétaire:/, "GPT-Live: never Tamara's side");
  assert.match(live!, /Cliente: Je voudrais un rendez-vous mardi\./);
  assert.ok(live!.endsWith(CALLER_ONLY_NOTE), "and the model is told it reads the caller's side only");
  ok("recap: GPT-Live → the caller's turns + the note; otherwise today's prompt byte for byte (presence: Tamara's side today)");
}

// ── 3. The admin call log ────────────────────────────────────────────────
assert.equal(engineDisplayName({ provider: "openai_live", model: "gpt-live-1.1" }), "GPT-Live 1.1");
assert.equal(engineDisplayName({ provider: "openai_live", model: "gpt-live" }), "GPT-Live");
assert.equal(engineDisplayName({ provider: "openai", model: "gpt-realtime-2.1" }), "gpt-realtime-2.1", "presence: OpenAI ids as before");
assert.equal(engineDisplayName({ provider: "xai", model: "grok-voice-3.0" }), "Grok Voice 3.0");
assert.equal(fallbackFromDisplayName({ provider: "openai", model: "gpt-realtime-2.1", source: "engine", fallbackFrom: "openai_live" }), "GPT-Live");
assert.equal(fallbackFromDisplayName({ provider: "openai", model: "gpt-realtime-2.1", source: "engine", fallbackFrom: "openai_live", fallbackFromModel: "gpt-live-1.1" }), "GPT-Live 1.1");
assert.equal(fallbackFromDisplayName({ provider: "openai", model: "gpt-realtime-2.1", source: "engine", fallbackFrom: "xai" }), "xai", "presence: unchanged for others");
assert.equal(callPricing([{ event: "openai_usage", metadata: { usage: { pricing: "per_minute_floor" } } }]), "per_minute");
assert.equal(callPricing([{ event: "openai_usage", metadata: { usage: { pricing: "tokens" } } }]), "tokens");
ok("admin call log: « GPT-Live 1.1 », « repli depuis GPT-Live », its floor shown per-minute; others unchanged");

recapPrompts().then(
  () => console.log(`gpt-live-recap: all assertions passed (${groups} groups)`),
  (e: unknown) => {
    console.error(e);
    process.exit(1);
  },
);

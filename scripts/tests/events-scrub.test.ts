// #702 (VP 15/12): an account's events after its deletion keep ids, codes,
// numbers and timestamps only (lib/events/scrub.ts).
//   1. The rule on a realistic payload: names, notes, descriptions, numbers,
//      their hashes and last 4, errors, the per-call context, prompts: GONE;
//      ids and closed codes, numbers and booleans (costs, tokens, latencies):
//      KEPT, at any depth; arrays keep numbers only.
//   2. ALLOW-LIST driven: an unknown key's string is dropped (a future event
//      type is scrubbed by default); the allow-list holds no personal key.
//   3. A mutant (strings kept under any key) is caught.
// Pure; mock data only.
// Run with:  npx tsx scripts/tests/events-scrub.test.ts
import assert from "node:assert/strict";

import { PERSONAL_KEY_RE, SCRUB_KEEP_STRING_KEYS, SCRUBBED_MESSAGE, scrubEventMetadata } from "../../lib/events/scrub";

let groups = 0;
const ok = (m: string) => {
  groups++;
  console.log(`  ok - ${m}`);
};

const PLANTED = ["planted-name-8812", "planted note call me Tuesday", "+15550001234", "1234", "f00dhash", "planted prompt", "planted description"];
const payload = {
  callId: "c-16hex",
  eventId: "evt_1",
  name: "planted-name-8812",
  notes: "planted note call me Tuesday",
  description: "planted description",
  fromNumber: "+15550001234",
  fromHash: "f00dhash",
  fromLast4: "1234",
  phone: "+15550001234",
  error: "Lookup failed for planted-name-8812",
  perCallContext: "planted prompt",
  systemPrompt: "planted prompt",
  durationSeconds: 120,
  costUsd: 0.1,
  outcome: "DONE",
  family: "booking",
  ok: true,
  latenciesMs: [810, 920, "planted-name-8812", 1100],
  usage: { provider: "openai", model: "gpt-realtime-2.1", inputTokens: 900, costUsd: 0.08, note: "planted note call me Tuesday" },
  origin: { kind: "sip", calledNumber: "+15550001234", userId: "u-1" },
  history: [{ role: "user", text: "planted-name-8812" }],
};

// ── 1. The rule ──────────────────────────────────────────────────────────
const s = scrubEventMetadata(payload);
const dump = JSON.stringify(s);
for (const p of PLANTED) assert.ok(!dump.includes(p), `gone: ${p} (${dump})`);
assert.deepEqual(s, {
  callId: "c-16hex",
  eventId: "evt_1",
  durationSeconds: 120,
  costUsd: 0.1,
  outcome: "DONE",
  family: "booking",
  ok: true,
  latenciesMs: [810, 920, 1100],
  usage: { provider: "openai", model: "gpt-realtime-2.1", inputTokens: 900, costUsd: 0.08 },
  origin: { kind: "sip" },
});
assert.equal(SCRUBBED_MESSAGE, "");
assert.deepEqual(scrubEventMetadata(null), {});
assert.deepEqual(scrubEventMetadata({ history: [{ text: "x" }] }), {}, "an array without numbers is dropped");
assert.deepEqual(scrubEventMetadata({ nested: { name: "x" } }), {}, "an emptied object is dropped");
ok("rule: personal strings gone at any depth; ids, codes, numbers, booleans kept; arrays keep numbers");

// ── 2. Allow-list driven ─────────────────────────────────────────────────
assert.deepEqual(scrubEventMetadata({ futureField: "planted-name-8812", futureCount: 3 }), { futureCount: 3 }, "an unknown key's string is dropped");
for (const k of ["name", "notes", "description", "phone", "email", "fromNumber", "toNumber", "message", "text", "transcript", "error", "reason", "fromHash", "fromLast4", "callerName", "question", "answer"]) {
  assert.ok(!SCRUB_KEEP_STRING_KEYS.has(k), `never allow-listed: ${k}`);
}
ok("allow-list: a future key is scrubbed by default; no personal key is allow-listed");

// ── 2b. Personal values stored as NUMBERS (PM 15/12) ─────────────────────
assert.deepEqual(
  scrubEventMetadata({ fromLast4: 1234, phone: 15550001234, callerNumber: 15550001234, e164: 15550001234, zipCode: 75011, postalCode: 75011, nested: { toPhone: 15550009999, count: 2 }, durationSeconds: 60, turns: 4 }),
  { nested: { count: 2 }, durationSeconds: 60, turns: 4 },
  "a personal key's NUMBER is dropped too, at any depth; counters kept",
);
assert.deepEqual(scrubEventMetadata({ phones: ["x"], lastPhone: { country: 33 } }), {}, "a personal key drops its whole subtree");
// No allow-listed key, and none of the numeric keys we rely on, looks personal.
for (const k of SCRUB_KEEP_STRING_KEYS) assert.ok(!PERSONAL_KEY_RE.test(k), `allow-listed but personal-looking: ${k}`);
for (const k of ["costUsd", "durationSeconds", "inputTokens", "outputTokens", "cachedTokens", "latenciesMs", "transcriptEntries", "turns", "seconds"]) {
  assert.ok(!PERSONAL_KEY_RE.test(k), `a kept numeric key looks personal: ${k}`);
}
ok("numbers under a personal key (last4, phone, number, e164, zip / postal) dropped at any depth; no kept key looks personal");

// ── 3. The sensor ────────────────────────────────────────────────────────
const mutant = (m: Record<string, unknown>) => JSON.parse(JSON.stringify(m)) as Record<string, unknown>; // keeps every string
assert.ok(JSON.stringify(mutant(payload)).includes("planted-name-8812"), "sensor: a scrub that keeps strings WOULD leave the name");
ok("sensor: the planted values are detectable when not scrubbed");

console.log(`events-scrub: all assertions passed (${groups} groups)`);

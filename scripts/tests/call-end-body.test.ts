// Unit tests for parseCallEndBody (lib/call-end-body.ts).
// Run with:  npx tsx scripts/tests/call-end-body.test.ts

import assert from "node:assert/strict";

import { callInsertValues, parseCallEndBody, testCallInsertValues } from "../../lib/call-end-body";

// a full worker body is trimmed and kept
const full = parseCallEndBody({
  fromNumber: " +15550000001 ",
  toNumber: "+15550000002",
  userId: "",
  channel: "pstn",
  transcript: [{ role: "user", text: "hello" }],
  durationSeconds: 61.6,
});
assert.equal(full.fromNumber, "+15550000001");
assert.equal(full.toNumber, "+15550000002");
assert.equal(full.transcript.length, 1);
// duration is an integer: the Sheets row formats it as m:ss
assert.equal(full.durationSeconds, 62);

// duration: missing, negative, NaN or a string that is not a number -> 0
assert.equal(parseCallEndBody({}).durationSeconds, 0);
assert.equal(parseCallEndBody({ durationSeconds: -5 }).durationSeconds, 0);
assert.equal(parseCallEndBody({ durationSeconds: "abc" }).durationSeconds, 0);
assert.equal(parseCallEndBody({ durationSeconds: "42" }).durationSeconds, 42);

// channel: only an explicit 'whatsapp' switches to the free-form recap
assert.equal(parseCallEndBody({ channel: "whatsapp" }).channel, "whatsapp");
assert.equal(parseCallEndBody({ channel: "WhatsApp" }).channel, "pstn");
assert.equal(parseCallEndBody({}).channel, "pstn");

// junk bodies never throw
for (const junk of [null, undefined, "x", 42, []]) {
  const r = parseCallEndBody(junk);
  assert.equal(r.fromNumber, "");
  assert.deepEqual(r.transcript, []);
}
// non-string ids are ignored, a non-array transcript becomes empty
const odd = parseCallEndBody({ fromNumber: 123, userId: {}, transcript: "hi" });
assert.equal(odd.fromNumber, "");
assert.equal(odd.userId, "");
assert.deepEqual(odd.transcript, []);

// engine that took the call (worker >= 2026-11-03)
const grok = parseCallEndBody({ realtimeProvider: "xai", realtimeModel: "grok-voice-3.0" });
assert.equal(grok.realtimeProvider, "xai");
assert.equal(grok.realtimeModel, "grok-voice-3.0");
// older workers send nothing; unknown providers are not stored
assert.equal(parseCallEndBody({}).realtimeProvider, null);
assert.equal(parseCallEndBody({}).realtimeModel, null);
assert.equal(parseCallEndBody({ realtimeProvider: "anthropic" }).realtimeProvider, null);
assert.equal(parseCallEndBody({ realtimeModel: "x".repeat(200) }).realtimeModel?.length, 80);

// isTest: only the boolean true marks a test session
assert.equal(parseCallEndBody({ isTest: true }).isTest, true);
for (const v of [undefined, false, "true", 1, null, {}]) assert.equal(parseCallEndBody({ isTest: v }).isTest, false);
assert.equal(parseCallEndBody(null).isTest, false);
{
  const body = {
    fromNumber: "+15550000001",
    toNumber: "+15550000002",
    transcript: [{ role: "user", text: "hello" }],
    durationSeconds: 61,
    realtimeProvider: "openai",
    realtimeModel: "gpt-realtime-mock",
    clientAgentReached: true,
  };
  // a real call's insert values carry no isTest key (the column default
  // false): identical for an absent and a false flag
  const absent = callInsertValues(parseCallEndBody(body), "u1", "room");
  assert.equal("isTest" in absent, false);
  assert.deepEqual(callInsertValues(parseCallEndBody({ ...body, isTest: false }), "u1", "room"), absent);
  // a test: the same values, is_test true and an EMPTY transcript
  const test = testCallInsertValues(parseCallEndBody({ ...body, isTest: true }), "u1", "room");
  assert.deepEqual(test, { ...absent, transcript: [], isTest: true });
  assert.equal(test.summary, "");
  assert.equal(test.durationSeconds, 61);
}

console.log("ALL CALL-END-BODY TESTS PASSED");

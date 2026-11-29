// Unit tests for the per-turn response times (lib/calls/turn-metrics.ts) and
// their path through parseCallEndBody / callInsertValues (lib/call-end-body.ts).
// Mock data only. Run with:  npx tsx scripts/tests/turn-metrics.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { callInsertValues, parseCallEndBody } from "../../lib/call-end-body";
import {
  AGENT_METHOD,
  FIRST_SOUND_METHOD,
  max,
  p50,
  parseTurnMetrics,
  readStoredTurnMetrics,
  REPLY_METHOD,
  responseTimesFor,
} from "../../lib/calls/turn-metrics";

// Turn 2 timed out (agent_ms = the time waited, held with a filler); turn 4
// is a failed agent call (no figure, counted in agentFailedTurns).
const agentBody = (): Record<string, unknown> => ({
  v: 1,
  turns: [
    { t_ms: 1200, agent_ms: 800, reply_ms: 1500 },
    { t_ms: 9000, agent_ms: 8000, agentTimedOut: true, heldWithFiller: true, first_sound_ms: 600, reply_ms: 8400 },
    { t_ms: 15000, reply_ms: 900 },
    { t_ms: 21000 },
  ],
  totalTurns: 4,
  measuredAgentTurns: 2,
  measuredReplyTurns: 3,
  measuredFirstSoundTurns: 1,
  agentFailedTurns: 1,
  unmeasuredReplyTurns: 1,
  p50AgentMs: 8000,
  maxAgentMs: 8000,
  p50ReplyMs: 1500,
  maxReplyMs: 8400,
  p50FirstSoundMs: 600,
  maxFirstSoundMs: 600,
});
/** What is stored for agentBody(): the body + its kind. */
const agentStored = () => ({ kind: "agent", ...agentBody() });
const latencyBody = (): Record<string, unknown> => ({
  v: 1,
  turns: [
    { t_ms: 1000, reply_ms: 700 },
    { t_ms: 5000, reply_ms: 1100 },
    { t_ms: 9000, reply_ms: 900 },
  ],
  totalTurns: 3,
  measuredReplyTurns: 3,
  measuredFirstSoundTurns: 0,
  unmeasuredReplyTurns: 0,
  p50ReplyMs: 900,
  maxReplyMs: 1100,
  p50FirstSoundMs: null,
  maxFirstSoundMs: null,
});
const none = { value: null, mismatch: null };

// ── the method strings, verbatim ──────────────────────────────────────────
assert.equal(AGENT_METHOD, "request sent → answer received (a timeout counts as the time waited), measured by Vox Tamara's server");
assert.equal(REPLY_METHOD, "end of caller speech → first audio of the customer agent's answer (any phrase said while waiting excluded), measured by Vox Tamara's server");
assert.equal(FIRST_SOUND_METHOD, "end of caller speech → first audio of anything, a phrase said while waiting included, measured by Vox Tamara's server");

// ── p50: the upper middle; null when none ────────────────────────────────
assert.equal(p50([]), null, "p50 of no value is null");
assert.equal(max([]), null, "max of no value is null");
assert.equal(p50([5]), 5, "p50 of one value");
assert.equal(p50([30, 10, 20]), 20, "odd count: the middle");
assert.equal(p50([40, 10, 30, 20]), 30, "even count: the UPPER middle");
assert.equal(p50([1, 2]), 2, "two values: the upper one");
assert.equal(max([3, 9, 1]), 9);

// ── valid agent metrics ───────────────────────────────────────────────────
{
  const r = parseTurnMetrics(agentBody(), undefined);
  assert.deepEqual(r.value, agentStored(), "a valid, consistent body is stored as sent (+ the counted first-sound turns)");
  assert.equal(r.mismatch, null, "a consistent summary is no mismatch");
}
{
  // The timed-out turn counts in p50 / max: a worker that left it out is a mismatch.
  const r = parseTurnMetrics({ ...agentBody(), p50AgentMs: 800, maxAgentMs: 800 }, undefined);
  assert.equal(r.value!.kind === "agent" && r.value!.p50AgentMs, 8000, "upper middle of [800, 8000] incl. the timeout");
  assert.equal(r.value!.kind === "agent" && r.value!.maxAgentMs, 8000, "the timeout counts in max");
  assert.deepEqual(r.mismatch, {
    kind: "agent",
    sent: { p50AgentMs: 800, maxAgentMs: 800, p50ReplyMs: 1500, maxReplyMs: 8400, p50FirstSoundMs: 600, maxFirstSoundMs: 600 },
    recomputed: { p50AgentMs: 8000, maxAgentMs: 8000, p50ReplyMs: 1500, maxReplyMs: 8400, p50FirstSoundMs: 600, maxFirstSoundMs: 600 },
  });
}
{
  // First sound: over the heldWithFiller turns ONLY; their count served.
  const body = {
    ...agentBody(),
    turns: [
      { t_ms: 1, reply_ms: 400 }, // no filler: never a first-sound figure
      { t_ms: 2, agent_ms: 3000, heldWithFiller: true, first_sound_ms: 500, reply_ms: 3200 },
      { t_ms: 3, agent_ms: 4000, heldWithFiller: true, first_sound_ms: 700, reply_ms: 4300 },
      { t_ms: 4, agent_ms: 9000, agentTimedOut: true, heldWithFiller: true }, // filler, unmeasured first sound
    ],
    totalTurns: 4,
    measuredAgentTurns: 3,
    measuredReplyTurns: 3,
    measuredFirstSoundTurns: 2,
    agentFailedTurns: 0,
    unmeasuredReplyTurns: 1,
    p50AgentMs: 4000,
    maxAgentMs: 9000,
    p50ReplyMs: 3200,
    maxReplyMs: 4300,
    p50FirstSoundMs: 700,
    maxFirstSoundMs: 700,
  };
  const r = parseTurnMetrics(body, undefined);
  assert.equal(r.mismatch, null, "first sound over the 2 filler figures: upper middle 700");
  assert.equal(r.value!.measuredFirstSoundTurns, 2, "measuredFirstSoundTurns served");
  // The worker's own count (it counts beyond the 50 kept turns) is kept.
  const sentCount = parseTurnMetrics({ ...body, totalTurns: 70, measuredFirstSoundTurns: 9 }, undefined);
  assert.equal(sentCount.value!.kind === "agent" && sentCount.value!.measuredFirstSoundTurns, 9);
  // A worker count below the kept figures, or above totalTurns, is invalid.
  // A first_sound_ms on a non-filler turn is invalid (it would never count).
  assert.deepEqual(parseTurnMetrics({ ...body, measuredFirstSoundTurns: 1 }, undefined), none);
  assert.deepEqual(parseTurnMetrics({ ...body, measuredFirstSoundTurns: 5 }, undefined), none);
  // No filler turn: first sound null, count 0.
  const noFiller = parseTurnMetrics(
    { ...body, turns: [{ t_ms: 1, agent_ms: 100, reply_ms: 400 }], totalTurns: 1, measuredAgentTurns: 1, measuredReplyTurns: 1, measuredFirstSoundTurns: 0, unmeasuredReplyTurns: 0, p50AgentMs: 100, maxAgentMs: 100, p50ReplyMs: 400, maxReplyMs: 400, p50FirstSoundMs: null, maxFirstSoundMs: null },
    undefined,
  );
  assert.equal(noFiller.mismatch, null);
  assert.deepEqual(
    noFiller.value!.kind === "agent" && [noFiller.value!.p50FirstSoundMs, noFiller.value!.maxFirstSoundMs, noFiller.value!.measuredFirstSoundTurns],
    [null, null, 0],
  );
}
{
  // No measured value at all: every p50 / max is null.
  const body = { ...agentBody(), turns: [{ t_ms: 0 }, { t_ms: 10 }], totalTurns: 2, measuredAgentTurns: 0, measuredReplyTurns: 0, measuredFirstSoundTurns: 0, agentFailedTurns: 2, unmeasuredReplyTurns: 2, p50AgentMs: null, maxAgentMs: null, p50ReplyMs: null, maxReplyMs: null, p50FirstSoundMs: null, maxFirstSoundMs: null };
  const r = parseTurnMetrics(body, undefined);
  assert.equal(r.mismatch, null);
  assert.ok(r.value && r.value.kind === "agent");
  assert.deepEqual(
    [r.value.p50AgentMs, r.value.maxAgentMs, r.value.p50ReplyMs, r.value.maxReplyMs, r.value.p50FirstSoundMs, r.value.maxFirstSoundMs],
    [null, null, null, null, null, null],
    "all unmeasured: p50 / max null",
  );
  assert.equal(parseTurnMetrics({ ...body, turns: [], totalTurns: 2 }, undefined).value?.kind, "agent", "zero turns is valid");
}
{
  // Even count: the upper middle; a worker taking the lower middle is a mismatch.
  const body = {
    ...agentBody(),
    turns: [{ t_ms: 1, agent_ms: 100 }, { t_ms: 2, agent_ms: 400 }, { t_ms: 3, agent_ms: 200 }, { t_ms: 4, agent_ms: 300 }],
    measuredAgentTurns: 4,
    measuredReplyTurns: 0,
    measuredFirstSoundTurns: 0,
    agentFailedTurns: 0,
    unmeasuredReplyTurns: 0,
    p50AgentMs: 300,
    maxAgentMs: 400,
    p50ReplyMs: null,
    maxReplyMs: null,
    p50FirstSoundMs: null,
    maxFirstSoundMs: null,
  };
  assert.equal(parseTurnMetrics(body, undefined).mismatch, null, "the worker's upper middle matches");
  const lower = parseTurnMetrics({ ...body, p50AgentMs: 200 }, undefined);
  assert.equal(lower.value!.kind === "agent" && lower.value!.p50AgentMs, 300, "the upper middle is stored");
  assert.ok(lower.mismatch, "lower middle reported as a mismatch");
}
// Bounds are inclusive: 0 and 60000 ms, t_ms up to 4 h; 50 turns.
assert.ok(
  parseTurnMetrics({ ...agentBody(), turns: [{ t_ms: 14_400_000, agent_ms: 60_000, reply_ms: 0 }], totalTurns: 1, measuredAgentTurns: 1, measuredReplyTurns: 1, measuredFirstSoundTurns: 0, agentFailedTurns: 0, unmeasuredReplyTurns: 0, p50AgentMs: 60_000, maxAgentMs: 60_000, p50ReplyMs: 0, maxReplyMs: 0, p50FirstSoundMs: null, maxFirstSoundMs: null }, undefined).value,
  "the bounds are inclusive",
);
assert.ok(
  parseTurnMetrics({ ...agentBody(), turns: Array.from({ length: 50 }, (_, i) => ({ t_ms: i })), totalTurns: 80, measuredAgentTurns: 0, measuredReplyTurns: 0, measuredFirstSoundTurns: 0, agentFailedTurns: 0, unmeasuredReplyTurns: 0, p50AgentMs: null, maxAgentMs: null, p50ReplyMs: null, maxReplyMs: null, p50FirstSoundMs: null, maxFirstSoundMs: null }, undefined).value,
  "50 turns is valid",
);

// ── valid latency metrics ─────────────────────────────────────────────────
{
  const r = parseTurnMetrics(undefined, latencyBody());
  assert.deepEqual(r.value, { kind: "latency", ...latencyBody() });
  assert.equal(r.mismatch, null);
  const wrong = parseTurnMetrics(undefined, { ...latencyBody(), p50ReplyMs: 700 });
  assert.equal(wrong.value!.p50ReplyMs, 900);
  assert.deepEqual(wrong.mismatch, {
    kind: "latency",
    sent: { p50ReplyMs: 700, maxReplyMs: 1100, p50FirstSoundMs: null, maxFirstSoundMs: null },
    recomputed: { p50ReplyMs: 900, maxReplyMs: 1100, p50FirstSoundMs: null, maxFirstSoundMs: null },
  });
  // With a filler turn and the first-sound summary.
  const withFirst = {
    ...latencyBody(),
    turns: [{ t_ms: 1000, reply_ms: 700 }, { t_ms: 5000, reply_ms: 4100, heldWithFiller: true, first_sound_ms: 650 }, { t_ms: 9000 }],
    totalTurns: 3,
    measuredReplyTurns: 2,
    measuredFirstSoundTurns: 1,
    unmeasuredReplyTurns: 1,
    p50ReplyMs: 4100,
    maxReplyMs: 4100,
    p50FirstSoundMs: 650,
    maxFirstSoundMs: 650,
  };
  const f = parseTurnMetrics(undefined, withFirst);
  assert.equal(f.mismatch, null);
  assert.deepEqual(f.value, { kind: "latency", ...withFirst }, "a latency turn may lack reply_ms (unmeasured)");
}

// ── every invalid shape → NULL, never a throw ─────────────────────────────
const withTurns = (turns: unknown[]) => ({ ...agentBody(), turns });
const invalidAgent: Array<[string, unknown]> = [
  ["not an object", "x"],
  ["an array", []],
  ["v 2", { ...agentBody(), v: 2 }],
  ["v as a string", { ...agentBody(), v: "1" }],
  ["an unknown top-level key", { ...agentBody(), extra: 1 }],
  ["a missing key", (() => { const b = agentBody(); delete b.maxReplyMs; return b; })()],
  ["agentFailedTurns missing", (() => { const b = agentBody(); delete b.agentFailedTurns; return b; })()],
  ["p50FirstSoundMs missing", (() => { const b = agentBody(); delete b.p50FirstSoundMs; return b; })()],
  ["turns not an array", { ...agentBody(), turns: {} }],
  ["51 turns", { ...withTurns(Array.from({ length: 51 }, (_, i) => ({ t_ms: i }))), totalTurns: 51 }],
  ["a turn with an unknown key", withTurns([{ t_ms: 1, foo: 2 }])],
  ["a turn without t_ms", withTurns([{ agent_ms: 2 }])],
  ["a turn that is null", withTurns([null])],
  ["agent_ms as a string", withTurns([{ t_ms: 1, agent_ms: "800" }])],
  ["agent_ms null", withTurns([{ t_ms: 1, agent_ms: null }])],
  ["agent_ms > 60000", withTurns([{ t_ms: 1, agent_ms: 60_001 }])],
  ["reply_ms negative", withTurns([{ t_ms: 1, reply_ms: -1 }])],
  ["agent_ms a float", withTurns([{ t_ms: 1, agent_ms: 12.5 }])],
  ["t_ms beyond 4 h", withTurns([{ t_ms: 14_400_001 }])],
  ["t_ms NaN", withTurns([{ t_ms: Number.NaN }])],
  ["agentTimedOut false", withTurns([{ t_ms: 1, agent_ms: 5, agentTimedOut: false }])],
  ["agentTimedOut a string", withTurns([{ t_ms: 1, agent_ms: 5, agentTimedOut: "true" }])],
  ["agentTimedOut without agent_ms", withTurns([{ t_ms: 1, agentTimedOut: true }])],
  ["heldWithFiller 1", withTurns([{ t_ms: 1, heldWithFiller: 1 }])],
  ["first_sound_ms without heldWithFiller", withTurns([{ t_ms: 1, first_sound_ms: 300 }])],
  ["first_sound_ms out of range", withTurns([{ t_ms: 1, heldWithFiller: true, first_sound_ms: 60_001 }])],
  ["totalTurns negative", { ...agentBody(), totalTurns: -1 }],
  ["totalTurns a string", { ...agentBody(), totalTurns: "4" }],
  ["more turns than totalTurns", { ...agentBody(), totalTurns: 3 }],
  ["measured + failed agent turns > totalTurns", { ...agentBody(), agentFailedTurns: 3 }],
  ["agentFailedTurns a float", { ...agentBody(), agentFailedTurns: 0.5 }],
  ["p50AgentMs out of range", { ...agentBody(), p50AgentMs: 70_000 }],
  ["maxReplyMs a string", { ...agentBody(), maxReplyMs: "1500" }],
  ["maxFirstSoundMs a string", { ...agentBody(), maxFirstSoundMs: "600" }],
  ["measuredFirstSoundTurns a string", { ...agentBody(), measuredFirstSoundTurns: "1" }],
  ["measuredFirstSoundTurns missing", (() => { const b = agentBody(); delete b.measuredFirstSoundTurns; return b; })()],
  ["unmeasuredReplyTurns missing", (() => { const b = agentBody(); delete b.unmeasuredReplyTurns; return b; })()],
  ["unmeasuredReplyTurns negative", { ...agentBody(), unmeasuredReplyTurns: -1 }],
  ["measured + unmeasured reply turns > totalTurns", { ...agentBody(), unmeasuredReplyTurns: 2 }],
  ["measuredReplyTurns below the kept figures", { ...agentBody(), measuredReplyTurns: 2, unmeasuredReplyTurns: 0 }],
  ["measuredAgentTurns below the kept figures", { ...agentBody(), measuredAgentTurns: 1 }],
  ["a turn with a null figure", withTurns([{ t_ms: 1, reply_ms: null }])],
  ["heldWithFiller false", withTurns([{ t_ms: 1, heldWithFiller: false }])],
  ["p50ReplyMs undefined", { ...agentBody(), p50ReplyMs: undefined }],
];
for (const [label, body] of invalidAgent) {
  assert.deepEqual(parseTurnMetrics(body, undefined), none, `turnMetrics invalid (${label}) → NULL`);
}
const invalidLatency: Array<[string, unknown]> = [
  ["agent fields in a latency body", { ...latencyBody(), measuredAgentTurns: 0 }],
  ["agentFailedTurns in a latency body", { ...latencyBody(), agentFailedTurns: 0 }],
  ["a latency body without the first-sound summary", (() => { const b = latencyBody(); delete b.p50FirstSoundMs; delete b.maxFirstSoundMs; return b; })()],
  ["a latency body without unmeasuredReplyTurns", (() => { const b = latencyBody(); delete b.unmeasuredReplyTurns; return b; })()],
  ["a latency turn with agent_ms", { ...latencyBody(), turns: [{ t_ms: 1, reply_ms: 2, agent_ms: 3 }] }],
  ["a latency turn with agentTimedOut", { ...latencyBody(), turns: [{ t_ms: 1, reply_ms: 2, agentTimedOut: true }] }],
  ["a latency first_sound_ms without filler", { ...latencyBody(), turns: [{ t_ms: 1, reply_ms: 2, first_sound_ms: 1 }] }],
  ["reply_ms out of range", { ...latencyBody(), turns: [{ t_ms: 1, reply_ms: 60_001 }] }],
  ["v 0", { ...latencyBody(), v: 0 }],
  ["51 turns", { ...latencyBody(), turns: Array.from({ length: 51 }, (_, i) => ({ t_ms: i, reply_ms: 1 })), totalTurns: 60 }],
];
for (const [label, body] of invalidLatency) {
  assert.deepEqual(parseTurnMetrics(undefined, body), none, `latencyMetrics invalid (${label}) → NULL`);
}
// An agent body sent as latencyMetrics (and vice versa) is invalid.
assert.equal(parseTurnMetrics(undefined, agentBody()).value, null);
assert.equal(parseTurnMetrics(latencyBody(), undefined).value, null);
// Both at once: ambiguous → NULL.
assert.deepEqual(parseTurnMetrics(agentBody(), latencyBody()), none, "both fields → NULL");
// null is absent.
assert.equal(parseTurnMetrics(null, latencyBody()).value?.kind, "latency", "turnMetrics null = absent");
assert.deepEqual(parseTurnMetrics(null, null), none);
// A getter that throws never escapes.
const hostile = { ...agentBody() };
Object.defineProperty(hostile, "turns", { enumerable: true, get() { throw new Error("boom"); } });
assert.deepEqual(parseTurnMetrics(hostile, undefined), none, "a throwing body → NULL, no throw");

// ── through parseCallEndBody / callInsertValues ───────────────────────────
const base = {
  fromNumber: "+15550000001",
  toNumber: "+15550000002",
  transcript: [{ role: "user", text: "hello" }],
  durationSeconds: 42,
  realtimeProvider: "openai",
  realtimeModel: "gpt-realtime",
  callId: "room-mock-1",
};
{
  // Absent (older worker): today's row, byte-identical, and no turn metrics.
  const parsed = parseCallEndBody(base);
  assert.equal(parsed.turnMetrics, null);
  assert.equal(parsed.turnMetricsMismatch, null);
  const row = callInsertValues(parsed, "00000000-0000-4000-8000-000000000001", "room-mock-1");
  assert.ok(!("turnMetrics" in row), "absent → no turnMetrics key (the column's NULL default)");
  assert.equal(
    JSON.stringify(row),
    JSON.stringify({
      userId: "00000000-0000-4000-8000-000000000001",
      fromNumber: "+15550000001",
      toNumber: "+15550000002",
      transcript: [{ role: "user", text: "hello" }],
      summary: "",
      durationSeconds: 42,
      realtimeProvider: "openai",
      realtimeModel: "gpt-realtime",
      callId: "room-mock-1",
      product: null,
    }),
    "absent → today's inserted values, byte-identical",
  );
  const bad = callInsertValues(parseCallEndBody({ ...base, turnMetrics: { v: 9 } }), "00000000-0000-4000-8000-000000000001", "room-mock-1");
  assert.equal(JSON.stringify(bad), JSON.stringify(row), "invalid → today's row, byte-identical");
}
{
  const row = callInsertValues(parseCallEndBody({ ...base, turnMetrics: agentBody() }), "00000000-0000-4000-8000-000000000001", null);
  assert.deepEqual(row.turnMetrics, agentStored(), "valid → stored with its kind");
  const lat = callInsertValues(parseCallEndBody({ ...base, latencyMetrics: latencyBody() }), "u", null);
  assert.equal((lat.turnMetrics as { kind: string }).kind, "latency");
}

// ── serving: responseTimes for kind agent only ────────────────────────────
{
  const stored = parseTurnMetrics(agentBody(), undefined).value;
  assert.deepEqual(responseTimesFor(stored), {
    method: { agent: AGENT_METHOD, reply: REPLY_METHOD, firstSound: FIRST_SOUND_METHOD },
    totalTurns: 4,
    measuredAgentTurns: 2,
    measuredReplyTurns: 3,
    agentFailedTurns: 1,
    unmeasuredReplyTurns: 1,
    p50AgentMs: 8000,
    maxAgentMs: 8000,
    p50ReplyMs: 1500,
    maxReplyMs: 8400,
    measuredFirstSoundTurns: 1,
    p50FirstSoundMs: 600,
    maxFirstSoundMs: 600,
    turns: [
      { agentMs: 800, replyMs: 1500 },
      { agentMs: 8000, replyMs: 8400, firstSoundMs: 600, agentTimedOut: true, heldWithFiller: true },
      { replyMs: 900 },
      {},
    ],
  });
  assert.deepEqual(responseTimesFor(JSON.parse(JSON.stringify(stored))), responseTimesFor(stored), "jsonb round trip");
  assert.equal(responseTimesFor(parseTurnMetrics(undefined, latencyBody()).value), null, "kind latency → null");
  assert.equal(responseTimesFor(null), null, "old call (NULL) → null");
  assert.equal(responseTimesFor({ ...agentStored(), kind: "other" }), null, "unknown kind → null");
  assert.equal(responseTimesFor({ kind: "agent", v: 1 }), null, "unreadable stored value → null");
  assert.equal(readStoredTurnMetrics({ kind: "latency", ...latencyBody() })?.kind, "latency");
  assert.equal(responseTimesFor({ ...agentStored(), p50AgentMs: 1 })!.p50AgentMs, 8000, "a stored wrong summary is re-served recomputed");
}

// ── source guards ─────────────────────────────────────────────────────────
{
  // Nothing under app/api/agent (the worker's payload routes) reads turn metrics.
  const agentDir = new URL("../../app/api/agent/", import.meta.url).pathname;
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  for (const f of walk(agentDir)) {
    assert.ok(!/turn_?metrics|latencyMetrics|responseTimes/i.test(readFileSync(f, "utf8")), `${f}: no turn metrics in a worker route`);
  }
  const route = readFileSync(new URL("../../app/api/calls/end/route.ts", import.meta.url), "utf8");
  assert.ok(route.includes("turn_metrics_mismatch"), "calls/end logs the mismatch");
  // The contract imports turn-metrics as types only (no runtime in the client bundle).
  const contract = readFileSync(new URL("../../lib/calls/contract.ts", import.meta.url), "utf8");
  assert.ok(!/^import \{[^}]*\} from "\.\/turn-metrics"/m.test(contract), "contract.ts: type-only import");
}

console.log("turn-metrics: all assertions passed");

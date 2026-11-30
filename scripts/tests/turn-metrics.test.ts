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
  responseSummaryFor,
  responseTimesFor,
} from "../../lib/calls/turn-metrics";
import * as shared from "../../lib/calls/turn-metrics-shared";

type Body = Record<string, unknown>;
const NULL_SUMMARY = { p50AgentMs: null, maxAgentMs: null, p50ReplyMs: null, maxReplyMs: null, p50FirstSoundMs: null, maxFirstSoundMs: null };
/** An agent body whose partition holds: turnsWithoutAgent takes the remainder. */
const agent = (b: Body): Body => {
  const x: Body = {
    v: 1,
    measuredAgentTurns: 0,
    measuredReplyTurns: 0,
    measuredFirstSoundTurns: 0,
    agentFailedTurns: 0,
    unmeasuredReplyTurns: 0,
    agentTimedOutTurns: 0,
    callerTurnsDiscarded: 0,
    ...NULL_SUMMARY,
    ...b,
  };
  if (!("turnsWithoutAgent" in b)) {
    const n = (k: string) => x[k] as number;
    x.turnsWithoutAgent =
      n("totalTurns") - n("measuredReplyTurns") - n("unmeasuredReplyTurns") - n("agentTimedOutTurns") - n("agentFailedTurns") - n("callerTurnsDiscarded");
  }
  return x;
};

// Turn 1 measured; turn 2 timed out (agent_ms = the time waited, a phrase said
// while waiting); turn 3 measured; turn 4 failed (no figure).
const agentBody = (): Body => ({
  v: 1,
  mode: "lead",
  turns: [
    { t_ms: 1200, agent_ms: 800, reply_ms: 1500 },
    { t_ms: 9000, agent_ms: 8000, agentTimedOut: true, heldWithFiller: true, first_sound_ms: 600 },
    { t_ms: 15000, agent_ms: 900, reply_ms: 900 },
    { t_ms: 21000 },
  ],
  totalTurns: 4,
  measuredAgentTurns: 3,
  measuredReplyTurns: 2,
  measuredFirstSoundTurns: 1,
  agentFailedTurns: 1,
  unmeasuredReplyTurns: 0,
  agentTimedOutTurns: 1,
  turnsWithoutAgent: 0,
  callerTurnsDiscarded: 0,
  p50AgentMs: 900,
  maxAgentMs: 8000,
  p50ReplyMs: 1500,
  maxReplyMs: 1500,
  p50FirstSoundMs: 600,
  maxFirstSoundMs: 600,
});
const agentStored = () => ({ kind: "agent", ...agentBody() });
const latencyBody = (): Body => ({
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
const without = (b: Body, ...keys: string[]) => {
  const c = { ...b };
  for (const k of keys) delete c[k];
  return c;
};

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
  assert.deepEqual(r.value, agentStored(), "a valid, consistent body is stored as sent");
  assert.equal(r.mismatch, null, "a consistent summary is no mismatch");
}
{
  // The timed-out turn counts in p50 / max: a worker that left it out is a mismatch.
  const r = parseTurnMetrics({ ...agentBody(), p50AgentMs: 900, maxAgentMs: 900 }, undefined);
  assert.equal(r.value!.kind === "agent" && r.value!.p50AgentMs, 900, "upper middle of [800, 900, 8000]");
  assert.equal(r.value!.kind === "agent" && r.value!.maxAgentMs, 8000, "the timeout counts in max");
  assert.deepEqual(r.mismatch, {
    kind: "agent",
    sent: { p50AgentMs: 900, maxAgentMs: 900, p50ReplyMs: 1500, maxReplyMs: 1500, p50FirstSoundMs: 600, maxFirstSoundMs: 600 },
    recomputed: { p50AgentMs: 900, maxAgentMs: 8000, p50ReplyMs: 1500, maxReplyMs: 1500, p50FirstSoundMs: 600, maxFirstSoundMs: 600 },
  });
}
{
  // First sound: over the heldWithFiller turns ONLY.
  const body = agent({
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
    agentTimedOutTurns: 1,
    p50AgentMs: 4000,
    maxAgentMs: 9000,
    p50ReplyMs: 3200,
    maxReplyMs: 4300,
    p50FirstSoundMs: 700,
    maxFirstSoundMs: 700,
  });
  const r = parseTurnMetrics(body, undefined);
  assert.equal(r.mismatch, null, "first sound over the 2 filler figures: upper middle 700");
  assert.equal(r.value!.measuredFirstSoundTurns, 2, "measuredFirstSoundTurns served");
  // A count below the listed figures, or above totalTurns, is invalid.
  assert.deepEqual(parseTurnMetrics({ ...body, measuredFirstSoundTurns: 1 }, undefined), none);
  assert.deepEqual(parseTurnMetrics({ ...body, measuredFirstSoundTurns: 5 }, undefined), none);
  // agentTimedOutTurns below the listed timed-out turns is invalid.
  assert.deepEqual(parseTurnMetrics({ ...body, agentTimedOutTurns: 0, turnsWithoutAgent: 1 }, undefined), none);
}
{
  // No measured value at all: every p50 / max is null.
  const body = agent({ turns: [{ t_ms: 0 }, { t_ms: 10 }], totalTurns: 2, agentFailedTurns: 2 });
  const r = parseTurnMetrics(body, undefined);
  assert.equal(r.mismatch, null);
  assert.ok(r.value && r.value.kind === "agent");
  assert.deepEqual(
    [r.value.p50AgentMs, r.value.maxAgentMs, r.value.p50ReplyMs, r.value.maxReplyMs, r.value.p50FirstSoundMs, r.value.maxFirstSoundMs],
    [null, null, null, null, null, null],
    "all unmeasured: p50 / max null",
  );
  assert.equal(parseTurnMetrics(agent({ turns: [], totalTurns: 0 }), undefined).value?.kind, "agent", "zero turns is valid");
}
{
  // Even count: the upper middle; a worker taking the lower middle is a mismatch.
  const body = agent({
    turns: [{ t_ms: 1, agent_ms: 100 }, { t_ms: 2, agent_ms: 400 }, { t_ms: 3, agent_ms: 200 }, { t_ms: 4, agent_ms: 300 }],
    totalTurns: 4,
    measuredAgentTurns: 4,
    unmeasuredReplyTurns: 4,
    p50AgentMs: 300,
    maxAgentMs: 400,
  });
  assert.equal(parseTurnMetrics(body, undefined).mismatch, null, "the worker's upper middle matches");
  const lower = parseTurnMetrics({ ...body, p50AgentMs: 200 }, undefined);
  assert.equal(lower.value!.kind === "agent" && lower.value!.p50AgentMs, 300, "the upper middle is stored");
  assert.ok(lower.mismatch, "lower middle reported as a mismatch");
}
// Bounds are inclusive: 0 and 60000 ms, t_ms up to 4 h.
assert.ok(
  parseTurnMetrics(agent({ turns: [{ t_ms: 14_400_000, agent_ms: 60_000, reply_ms: 0 }], totalTurns: 1, measuredAgentTurns: 1, measuredReplyTurns: 1, p50AgentMs: 60_000, maxAgentMs: 60_000, p50ReplyMs: 0, maxReplyMs: 0 }), undefined).value,
  "the bounds are inclusive",
);

// ── the partition ─────────────────────────────────────────────────────────
{
  // measuredReply + unmeasuredReply + agentTimedOut + agentFailed + turnsWithoutAgent + callerTurnsDiscarded = totalTurns.
  const b = agentBody();
  assert.ok(parseTurnMetrics(b, undefined).value, "2 + 0 + 1 + 1 + 0 + 0 = 4");
  assert.deepEqual(parseTurnMetrics({ ...b, turnsWithoutAgent: 1 }, undefined), none, "sums to 5 ≠ 4 → NULL");
  assert.deepEqual(parseTurnMetrics({ ...b, callerTurnsDiscarded: 1 }, undefined), none, "a discarded turn on top → 5 ≠ 4 → NULL");
  const discarded = parseTurnMetrics({ ...b, agentFailedTurns: 0, callerTurnsDiscarded: 1 }, undefined);
  assert.equal(discarded.value!.kind === "agent" && discarded.value!.callerTurnsDiscarded, 1, "callerTurnsDiscarded kept");
  assert.equal(responseTimesFor(discarded.value)!.callerTurnsDiscarded, 1, "callerTurnsDiscarded served");
  assert.deepEqual(parseTurnMetrics({ ...b, agentFailedTurns: 0 }, undefined), none, "sums to 3 ≠ 4 → NULL");
  const alone = parseTurnMetrics({ ...b, agentFailedTurns: 0, turnsWithoutAgent: 1 }, undefined);
  assert.equal(alone.value!.kind === "agent" && alone.value!.turnsWithoutAgent, 1, "turnsWithoutAgent kept");
  assert.deepEqual(parseTurnMetrics({ ...b, unmeasuredReplyTurns: 1, agentFailedTurns: 0 }, undefined).value?.kind, "agent");
  // latency: measuredReply + unmeasuredReply = totalTurns.
  assert.ok(parseTurnMetrics(undefined, latencyBody()).value);
  assert.deepEqual(parseTurnMetrics(undefined, { ...latencyBody(), unmeasuredReplyTurns: 1 }), none, "latency 3 + 1 ≠ 3 → NULL");
  assert.deepEqual(parseTurnMetrics(undefined, { ...latencyBody(), measuredReplyTurns: 2 }), none, "latency 2 + 0 ≠ 3 → NULL");
}

// ── the capped list: the summary covers ALL turns ─────────────────────────
{
  // 50 listed out of 120: the worker's summary (over all turns) is kept, no mismatch.
  const turns = Array.from({ length: 50 }, (_, i) => ({ t_ms: i * 1000, agent_ms: 1000 + i, reply_ms: 1500 + i }));
  const body = agent({
    turns,
    totalTurns: 120,
    measuredAgentTurns: 110,
    measuredReplyTurns: 110,
    agentFailedTurns: 10,
    p50AgentMs: 1200,
    maxAgentMs: 9000,
    p50ReplyMs: 1700,
    maxReplyMs: 9500,
  });
  const r = parseTurnMetrics(body, undefined);
  assert.equal(r.mismatch, null, "capped: no mismatch");
  assert.equal(r.value!.kind === "agent" && r.value!.p50AgentMs, 1200, "capped: the worker's all-turn p50 kept");
  assert.equal(r.value!.maxReplyMs, 9500, "capped: the worker's all-turn max kept");
  assert.equal(r.value!.turns.length, 50);
  // A worker max below a listed figure, or null while figures are listed, is invalid.
  assert.deepEqual(parseTurnMetrics({ ...body, maxAgentMs: 1001 }, undefined), none, "capped: max below a listed figure → NULL");
  assert.deepEqual(parseTurnMetrics({ ...body, p50ReplyMs: null }, undefined), none, "capped: p50 null with listed figures → NULL");
  assert.deepEqual(parseTurnMetrics({ ...body, p50AgentMs: 9001 }, undefined), none, "capped: p50 above max → NULL");
  // 51 listed turns is too many.
  assert.deepEqual(parseTurnMetrics({ ...body, turns: [...turns, { t_ms: 1 }] }, undefined), none, "51 turns → NULL");
}

// ── agentRetried, measuredAgentTurns ──────────────────────────────────────
{
  const b = agentBody();
  const retried = { ...b, turns: [{ t_ms: 1200, agent_ms: 800, agentRetried: true, reply_ms: 1500 }, ...(b.turns as unknown[]).slice(1)] };
  const r = parseTurnMetrics(retried, undefined);
  assert.ok(r.value, "agentRetried: true is accepted");
  assert.deepEqual(responseTimesFor(r.value)!.turns[0], { agentMs: 800, replyMs: 1500, agentRetried: true }, "agentRetried served per turn");
  for (const bad of [false, "true", 1, null]) {
    const t = { ...b, turns: [{ t_ms: 1, agent_ms: 5, agentRetried: bad }, ...(b.turns as unknown[]).slice(1)] };
    assert.deepEqual(parseTurnMetrics(t, undefined), none, `agentRetried ${JSON.stringify(bad)} → NULL`);
  }
  // Every turn listed: measuredAgentTurns must equal the turns with agent_ms (3 here).
  assert.deepEqual(parseTurnMetrics({ ...b, measuredAgentTurns: 2 }, undefined), none, "measuredAgentTurns below the turns with agent_ms → NULL");
  assert.deepEqual(parseTurnMetrics({ ...b, measuredAgentTurns: 4 }, undefined), none, "complete list: measuredAgentTurns above them → NULL");
}

// ── mode ──────────────────────────────────────────────────────────────────
{
  assert.equal((parseTurnMetrics(agentBody(), undefined).value as { mode?: string }).mode, "lead");
  assert.equal((parseTurnMetrics({ ...agentBody(), mode: "voice" }, undefined).value as { mode?: string }).mode, "voice");
  for (const bad of ["Lead", "sales", "", 1, null, true]) {
    const r = parseTurnMetrics({ ...agentBody(), mode: bad }, undefined);
    assert.ok(r.value, `mode ${JSON.stringify(bad)}: the metrics are kept`);
    assert.ok(!("mode" in r.value!), `mode ${JSON.stringify(bad)} → absent`);
  }
  assert.ok(!("mode" in parseTurnMetrics(without(agentBody(), "mode"), undefined).value!), "no mode → absent");
  assert.equal(responseTimesFor(parseTurnMetrics(agentBody(), undefined).value)!.mode, "lead", "served mode");
  assert.equal(responseTimesFor(parseTurnMetrics(without(agentBody(), "mode"), undefined).value)!.mode, null, "older call: mode null");
  assert.deepEqual(parseTurnMetrics(undefined, { ...latencyBody(), mode: "lead" }), none, "mode is not a latency field");
}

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
  ["maxReplyMs missing", without(agentBody(), "maxReplyMs")],
  ["agentFailedTurns missing", without(agentBody(), "agentFailedTurns")],
  ["p50FirstSoundMs missing", without(agentBody(), "p50FirstSoundMs")],
  ["measuredFirstSoundTurns missing", without(agentBody(), "measuredFirstSoundTurns")],
  ["unmeasuredReplyTurns missing", without(agentBody(), "unmeasuredReplyTurns")],
  ["agentTimedOutTurns missing", without(agentBody(), "agentTimedOutTurns")],
  ["turnsWithoutAgent missing", without(agentBody(), "turnsWithoutAgent")],
  ["callerTurnsDiscarded missing", without(agentBody(), "callerTurnsDiscarded")],
  ["callerTurnsDiscarded a string", { ...agentBody(), callerTurnsDiscarded: "0" }],
  ["turns not an array", { ...agentBody(), turns: {} }],
  ["a turn with an unknown key", withTurns([{ t_ms: 1, foo: 2 }])],
  ["a turn without t_ms", withTurns([{ agent_ms: 2 }])],
  ["a turn that is null", withTurns([null])],
  ["agent_ms as a string", withTurns([{ t_ms: 1, agent_ms: "800" }])],
  ["agent_ms null", withTurns([{ t_ms: 1, agent_ms: null }])],
  ["agent_ms > 60000", withTurns([{ t_ms: 1, agent_ms: 60_001 }])],
  ["reply_ms negative", withTurns([{ t_ms: 1, reply_ms: -1 }])],
  ["reply_ms null", withTurns([{ t_ms: 1, reply_ms: null }])],
  ["agent_ms a float", withTurns([{ t_ms: 1, agent_ms: 12.5 }])],
  ["t_ms beyond 4 h", withTurns([{ t_ms: 14_400_001 }])],
  ["t_ms NaN", withTurns([{ t_ms: Number.NaN }])],
  ["agentTimedOut false", withTurns([{ t_ms: 1, agent_ms: 5, agentTimedOut: false }])],
  ["agentTimedOut a string", withTurns([{ t_ms: 1, agent_ms: 5, agentTimedOut: "true" }])],
  ["agentTimedOut without agent_ms", withTurns([{ t_ms: 1, agentTimedOut: true }])],
  ["heldWithFiller 1", withTurns([{ t_ms: 1, heldWithFiller: 1 }])],
  ["heldWithFiller false", withTurns([{ t_ms: 1, heldWithFiller: false }])],
  ["first_sound_ms without heldWithFiller", withTurns([{ t_ms: 1, first_sound_ms: 300 }])],
  ["first_sound_ms out of range", withTurns([{ t_ms: 1, heldWithFiller: true, first_sound_ms: 60_001 }])],
  ["totalTurns negative", { ...agentBody(), totalTurns: -1 }],
  ["totalTurns a string", { ...agentBody(), totalTurns: "4" }],
  ["more turns than totalTurns", { ...agentBody(), totalTurns: 3, measuredReplyTurns: 1 }],
  ["a counter above totalTurns", { ...agentBody(), measuredAgentTurns: 5 }],
  ["agentFailedTurns a float", { ...agentBody(), agentFailedTurns: 0.5, turnsWithoutAgent: 0.5 }],
  ["turnsWithoutAgent negative", { ...agentBody(), turnsWithoutAgent: -1, agentFailedTurns: 2 }],
  ["p50AgentMs out of range", { ...agentBody(), p50AgentMs: 70_000 }],
  ["maxReplyMs a string", { ...agentBody(), maxReplyMs: "1500" }],
  ["maxFirstSoundMs a string", { ...agentBody(), maxFirstSoundMs: "600" }],
  ["measuredFirstSoundTurns a string", { ...agentBody(), measuredFirstSoundTurns: "1" }],
  ["p50ReplyMs undefined", { ...agentBody(), p50ReplyMs: undefined }],
];
for (const [label, body] of invalidAgent) {
  assert.deepEqual(parseTurnMetrics(body, undefined), none, `turnMetrics invalid (${label}) → NULL`);
}
const invalidLatency: Array<[string, unknown]> = [
  ["agent fields in a latency body", { ...latencyBody(), measuredAgentTurns: 0 }],
  ["agentFailedTurns in a latency body", { ...latencyBody(), agentFailedTurns: 0 }],
  ["turnsWithoutAgent in a latency body", { ...latencyBody(), turnsWithoutAgent: 0 }],
  ["callerTurnsDiscarded in a latency body", { ...latencyBody(), callerTurnsDiscarded: 0 }],
  ["a latency body without the first-sound summary", without(latencyBody(), "p50FirstSoundMs", "maxFirstSoundMs")],
  ["a latency body without unmeasuredReplyTurns", without(latencyBody(), "unmeasuredReplyTurns")],
  ["a latency turn with agent_ms", { ...latencyBody(), turns: [{ t_ms: 1, reply_ms: 2, agent_ms: 3 }] }],
  ["a latency turn with agentTimedOut", { ...latencyBody(), turns: [{ t_ms: 1, reply_ms: 2, agentTimedOut: true }] }],
  ["a latency first_sound_ms without filler", { ...latencyBody(), turns: [{ t_ms: 1, reply_ms: 2, first_sound_ms: 1 }] }],
  ["reply_ms out of range", { ...latencyBody(), turns: [{ t_ms: 1, reply_ms: 60_001 }] }],
  ["v 0", { ...latencyBody(), v: 0 }],
  ["51 turns", { ...latencyBody(), turns: Array.from({ length: 51 }, (_, i) => ({ t_ms: i, reply_ms: 1 })), totalTurns: 60, measuredReplyTurns: 60 }],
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
    mode: "lead",
    totalTurns: 4,
    measuredAgentTurns: 3,
    measuredReplyTurns: 2,
    agentFailedTurns: 1,
    unmeasuredReplyTurns: 0,
    agentTimedOutTurns: 1,
    turnsWithoutAgent: 0,
    callerTurnsDiscarded: 0,
    p50AgentMs: 900,
    maxAgentMs: 8000,
    p50ReplyMs: 1500,
    maxReplyMs: 1500,
    measuredFirstSoundTurns: 1,
    p50FirstSoundMs: 600,
    maxFirstSoundMs: 600,
    turns: [
      { agentMs: 800, replyMs: 1500 },
      { agentMs: 8000, firstSoundMs: 600, agentTimedOut: true, heldWithFiller: true },
      { agentMs: 900, replyMs: 900 },
      {},
    ],
  });
  assert.deepEqual(responseTimesFor(JSON.parse(JSON.stringify(stored))), responseTimesFor(stored), "jsonb round trip");
  assert.equal(responseTimesFor(parseTurnMetrics(undefined, latencyBody()).value), null, "kind latency → null");
  assert.equal(responseTimesFor(null), null, "old call (NULL) → null");
  assert.equal(responseTimesFor({ ...agentStored(), kind: "other" }), null, "unknown kind → null");
  assert.equal(responseTimesFor({ kind: "agent", v: 1 }), null, "unreadable stored value → null");
  assert.equal(readStoredTurnMetrics({ kind: "latency", ...latencyBody() })?.kind, "latency");
  assert.equal(responseTimesFor({ ...agentStored(), p50AgentMs: 1 })!.p50AgentMs, 900, "a stored wrong summary is re-served recomputed");
}

// ── the list row's responseSummary: read as stored ───────────────────────
{
  const stored = parseTurnMetrics(agentBody(), undefined).value;
  const expected = {
    mode: "lead",
    totalTurns: 4,
    measuredReplyTurns: 2,
    p50ReplyMs: 1500,
    maxReplyMs: 1500,
    agentFailedTurns: 1,
    unmeasuredReplyTurns: 0,
    turnsWithoutAgent: 0,
  };
  assert.deepEqual(responseSummaryFor(stored), expected, "kind agent → the summary");
  // Exactly the detail's fields minus turns, method, agent / first-sound figures, callerTurnsDiscarded.
  const detail = responseTimesFor(stored)!;
  for (const [k, v] of Object.entries(expected)) assert.deepEqual(detail[k as keyof typeof detail], v, `${k}: same value as the detail`);
  assert.equal(responseSummaryFor(JSON.parse(JSON.stringify(stored))) !== null, true, "jsonb round trip");
  assert.equal(responseSummaryFor(parseTurnMetrics(undefined, latencyBody()).value), null, "kind latency → null");
  assert.equal(responseSummaryFor(null), null, "old call (NULL) → null");
  assert.equal(responseSummaryFor({ ...agentStored(), kind: "other" }), null, "unknown kind → null");
  assert.equal(responseSummaryFor({ ...agentStored(), totalTurns: "4" }), null, "a wrong type → null");
  assert.equal(responseSummaryFor({ ...agentStored(), p50ReplyMs: 70_000 }), null, "out of range → null");
  assert.equal(responseSummaryFor(without(agentStored(), "turnsWithoutAgent")), null, "a missing field → null");
  assert.equal(responseSummaryFor(without(agentStored(), "mode"))!.mode, null, "no mode → null");
  // Read as stored: the turns are not parsed (a value stored by calls/end was already validated).
  assert.deepEqual(responseSummaryFor({ ...agentStored(), turns: "not parsed" }), expected, "no per-row turn parsing");
}

// ── the client-safe module ────────────────────────────────────────────────
{
  const src = readFileSync(new URL("../../lib/calls/turn-metrics-shared.ts", import.meta.url), "utf8");
  assert.ok(!/^\s*import\b|\brequire\(|\bimport\(|^\s*export\s+[^;]*\bfrom\b/m.test(src), "turn-metrics-shared.ts imports nothing");
  assert.equal(shared.AGENT_METHOD, AGENT_METHOD, "re-exported from turn-metrics.ts");
  assert.equal(shared.REPLY_METHOD, REPLY_METHOD);
  assert.equal(shared.FIRST_SOUND_METHOD, FIRST_SOUND_METHOD);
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
  // The contract imports the shared module, as types only (no runtime in the client bundle).
  const contract = readFileSync(new URL("../../lib/calls/contract.ts", import.meta.url), "utf8");
  assert.ok(!/from "\.\/turn-metrics"/.test(contract), "contract.ts: never the server module");
  assert.ok(!/^import \{[^}]*\} from "\.\/turn-metrics-shared"/m.test(contract), "contract.ts: type-only import");
  // The list reads the row's own column in its page SELECTs (no extra query).
  const query = readFileSync(new URL("../../lib/calls/query.ts", import.meta.url), "utf8");
  assert.equal((query.match(/c\.turn_metrics/g) ?? []).length, 3, "turn_metrics selected in the 2 list page SELECTs + the detail");
}

console.log("turn-metrics: all assertions passed");

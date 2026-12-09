// call_metrics for a TENANT (W2, VP 09/12): durations and response times only.
//
// The worker's call_metrics (agent.ts, origin/main eb36f05) carries the usage
// tokens and a USD cost computed from tokens × the provider's published rates
// (worker src/pricing.ts): OUR supplier cost, not what the tenant pays. A
// tenant's events read keeps only CALL_METRICS_TENANT_KEYS (lib/console-theirs-
// events.ts) and a line rebuilt from them; the admin keeps the raw row. The
// logs view renders tokens / cost for admins only.
//
// Run with:  npx tsx scripts/tests/call-metrics-tenant.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { CALL_METRICS_TENANT_KEYS } from "../../lib/console-theirs-events";
import { eventRowsForBrowser } from "../../lib/event-display";
import { eventsForViewer } from "../../lib/engine-visibility";
import { wireWords } from "../wire-words.mjs";

const stats = (mean: number) => ({ count: 4, mean, p50: mean, p95: mean + 100, max: mean + 200 });
/** The worker's call_metrics metadata shape, mock values, with planted supplier / cost values. */
const metadata = {
  ttfaMs: stats(434),
  responseDurationMs: stats(2100),
  greetingMs: 820,
  greetingSource: "prerendered",
  serverTranscriptionDelayMs: stats(210),
  serverEouDelayMs: stats(380),
  serverFirstAudioDelayMs: stats(290),
  endOfUtteranceDelayMs: { count: 0, mean: null, p50: null, p95: null, max: null },
  transcriptionDelayMs: { count: 0, mean: null, p50: null, p95: null, max: null },
  wallclockTurnLatenciesMs: stats(900),
  promptCache: { inputTokensTotal: 91234, cachedInputTokens: 80000, cacheHitRatio: 88 },
  usage: { provider: "openai", model: "gpt-realtime-2", inputTokens: 91234, outputTokens: 4321, totalTokens: 95555, cachedInputTokens: 80000, costUsd: 0.4321, pricing: "tokens" },
  engine: { provider: "openai", model: "gpt-realtime-2" },
  transfer: { attempted: true, ok: false, error: "LiveKit SIP REFER 503 TWILIO_AUTH_TOKEN" },
  fromNumber: "+972500000123",
  toNumber: "+972300000999",
  origin: { kind: "sip", calledNumber: "+972300000999", channel: "pstn" },
  setupMs: { connect: 120, sipWait: 40, configFetch: 300, sessionStart: 650, total: 1110 },
  rawTtftMs: [400, 420, 450, 466],
  rawServerEouMs: [370, 390],
  rawServerTransMs: [200, 220],
  rawServerFirstAudioMs: [280, 300],
  topology: { twilio: "dublin", worker: "europe-west4", web: "europe-west4", livekit: "eu-central", openai: "us-realtime", channel: "pstn" },
};
const message = "⏱️ TTFA: 434ms mean · 534ms p95 (4 resp) · Greeting: 0.82s · Setup: 1110ms (connect 120ms · sip 40ms · cfg 300ms · sess 650ms) · Cache: 88% hit · Tokens: 95,555 (~$0.4321) · Trans: 210ms · EOU: 380ms · FirstAudio: 290ms";
const row = { id: "m1", level: "info", source: "latency", event: "call_metrics", message, metadata, userId: "11111111-1111-4111-8111-111111111111", createdAt: new Date("2030-01-01T10:00:00Z") };

const read = (isAdmin: boolean) => JSON.stringify(eventRowsForBrowser(eventsForViewer([row], isAdmin)));
const PLANTED = ["costUsd", "0.4321", "Tokens", "95555", "95,555", "gpt-realtime-2", "openai", "pricing", "usage", "promptCache", "us-realtime", "TWILIO_AUTH_TOKEN", "greetingSource"];

// PROBE FIRST: the admin read of the same row carries every planted value (the sensor sees them).
const admin = read(true);
for (const p of PLANTED) assert.ok(admin.includes(p), `probe: the admin read carries "${p}"`);
assert.ok((wireWords(admin) as string[]).length > 0, "probe: the word list sees the admin's raw row");

// The tenant: none of them.
const tenantJson = read(false);
for (const p of PLANTED) assert.ok(!tenantJson.includes(p), `tenant: "${p}" never reaches the read: ${tenantJson}`);
assert.deepEqual(wireWords(tenantJson), [], "tenant: no listed word");
const [t] = JSON.parse(tenantJson) as Array<{ message: string; metadata: Record<string, unknown> }>;
// Only the allow-listed keys, and the durations DO reach the tenant.
for (const k of Object.keys(t.metadata)) assert.ok((CALL_METRICS_TENANT_KEYS as readonly string[]).includes(k), `tenant: unexpected key ${k}`);
assert.deepEqual(t.metadata.ttfaMs, stats(434));
assert.deepEqual(t.metadata.responseDurationMs, stats(2100));
assert.deepEqual(t.metadata.wallclockTurnLatenciesMs, stats(900));
assert.deepEqual(t.metadata.serverTranscriptionDelayMs, stats(210));
assert.deepEqual(t.metadata.serverEouDelayMs, stats(380));
assert.deepEqual(t.metadata.serverFirstAudioDelayMs, stats(290));
assert.deepEqual(t.metadata.endOfUtteranceDelayMs, { count: 0, mean: null, p50: null, p95: null, max: null });
assert.equal(t.metadata.greetingMs, 820);
assert.deepEqual(t.metadata.setupMs, { connect: 120, sipWait: 40, configFetch: 300, sessionStart: 650, total: 1110 });
assert.deepEqual(t.metadata.rawTtftMs, [400, 420, 450, 466]);
assert.equal(t.message, "⏱️ TTFA: 434ms mean · 534ms p95 (4 resp) · Greeting: 0.82s · Setup: 1110ms · Trans: 210ms · EOU: 380ms · FirstAudio: 290ms");

// A planted value in an ALLOWED slot is dropped (not a number), never passed through.
{
  const bad = { ...row, metadata: { ttfaMs: { count: 1, mean: "openai gpt-realtime-2", p95: "$0.43" }, greetingMs: "costUsd", setupMs: { total: "x", connect: 5 }, rawTtftMs: [1, "openai", 3] } };
  const j = JSON.stringify(eventsForViewer([bad], false));
  for (const p of ["openai", "gpt-realtime", "$0.43", "costUsd"]) assert.ok(!j.includes(p), `planted "${p}" in an allowed slot is dropped: ${j}`);
  const m = eventsForViewer([bad], false)[0].metadata as Record<string, unknown>;
  assert.deepEqual(m, { ttfaMs: { count: 1 }, setupMs: { connect: 5 }, rawTtftMs: [1, 3] });
}

// The logs view renders tokens / cost for admins only (showEngine = isAdmin in developer-console.tsx).
{
  const src = readFileSync(path.join(__dirname, "../../app/[locale]/dashboard/logs/logs-view.tsx"), "utf8");
  assert.match(src, /group\.kind === "call" &&\s*showEngine &&\s*\(typeof group\.totalTokens === "number" \|\| typeof group\.costUsd === "number"\)/, "tokens / cost gated on the admin flag");
  assert.match(readFileSync(path.join(__dirname, "../../app/[locale]/dashboard/logs/developer-console.tsx"), "utf8"), /<LogsView asUserId=\{asUserId\} showEngine=\{isAdmin\} \/>/);
}

console.log(`call-metrics-tenant: ${CALL_METRICS_TENANT_KEYS.length} allowed keys; ${PLANTED.length} planted values reach the admin only`);

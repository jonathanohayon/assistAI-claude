// Per-call engine resolution for the admin Monitoring cards (lib/call-engine).
// Run : npx tsx scripts/tests/call-engine.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { callPricing, engineDisplayName, fallbackFromDisplayName, resolveCallEngine } from "../../lib/call-engine";

let passed = 0;
const failures: string[] = [];
const group = (label: string, fn: () => void) => {
  try {
    fn();
    passed++;
  } catch (e) {
    failures.push(`[${label}] ${e instanceof Error ? e.message : e}`);
  }
};

const ev = (event: string, metadata: Record<string, unknown> = {}) => ({ event, metadata });

group("metadata.engine wins over realtime_provider and usage.model", () => {
  const r = resolveCallEngine([
    ev("call_started", { engine: { provider: "xai", model: "grok-voice-3.0" } }),
    ev("realtime_provider", { provider: "openai", model: "gpt-realtime-2" }),
    ev("call_metrics", { usage: { model: "gpt-realtime-2" } }),
  ]);
  assert.deepStrictEqual(r, { provider: "xai", model: "grok-voice-3.0", source: "engine" });
});

group("engine only on call_metrics (late/partial group) still found", () => {
  const r = resolveCallEngine([ev("call_started"), ev("call_metrics", { engine: { provider: "gemini", model: "gemini-3.8-live" } })]);
  assert.equal(r?.model, "gemini-3.8-live");
});

group("fallback 1: realtime_provider event (calls since 2026-11-03)", () => {
  const r = resolveCallEngine([ev("call_started"), ev("realtime_provider", { provider: "gemini", model: "gemini-3.8-live" })]);
  assert.deepStrictEqual(r, { provider: "gemini", model: "gemini-3.8-live", source: "realtime_provider" });
});

group("fallback 2: usage.model on older calls is OpenAI", () => {
  const r = resolveCallEngine([ev("call_started"), ev("call_metrics", { usage: { model: "gpt-realtime", totalTokens: 1200 } })]);
  assert.deepStrictEqual(r, { provider: "openai", model: "gpt-realtime", source: "usage" });
});

group("nothing known → null (shown as —), never guessed", () => {
  assert.equal(resolveCallEngine([ev("call_started"), ev("call_ended")]), null);
  assert.equal(resolveCallEngine([ev("call_started", { engine: { provider: "xai" } })]), null, "incomplete engine");
  assert.equal(resolveCallEngine([]), null);
});

// Recorded shape of a worker #70 fallback (mock values): xAI refuses before
// speaking, OpenAI serves the call; call_started still names xAI.
const at = (i: number) => `2026-12-04T10:00:0${i}.000Z`;
const fallbackCall = () => [
  { ...ev("call_started", { roomName: "room-mock", engine: { provider: "xai", model: "grok-voice-3.0" } }), createdAt: at(0) },
  { ...ev("realtime_provider", { provider: "xai", model: "grok-voice-3.0" }), createdAt: at(1) },
  { ...ev("realtime_provider_refused", { provider: "xai", status: 429, code: "rate_limit", reason: "rate_limited" }), createdAt: at(2) },
  { ...ev("realtime_provider_fallback", { from: "xai", to: "openai", reason: "rate_limited" }), createdAt: at(3) },
  { ...ev("call_metrics", { engine: { provider: "openai", model: "gpt-realtime-2" }, usage: { model: "gpt-realtime-2", totalTokens: 900 } }), createdAt: at(4) },
  { ...ev("call_ended", { engine: { provider: "openai", model: "gpt-realtime-2" } }), createdAt: at(5) },
];
const FALLBACK_RESOLVED = {
  provider: "openai",
  model: "gpt-realtime-2",
  source: "engine",
  fallbackFrom: "xai",
  fallbackFromModel: "grok-voice-3.0",
};

group("fallback call: the engine that SERVED the call, with the refused side", () => {
  const r = resolveCallEngine(fallbackCall());
  assert.deepStrictEqual(r, FALLBACK_RESOLVED);
  assert.equal(fallbackFromDisplayName(r!), "Grok Voice 3.0");
  assert.equal(engineDisplayName(r!), "gpt-realtime-2");
});

group("fallback call: same result whatever the events' order (asc or desc)", () => {
  assert.deepStrictEqual(resolveCallEngine([...fallbackCall()].reverse()), FALLBACK_RESOLVED);
  const shuffled = fallbackCall();
  [shuffled[0], shuffled[4]] = [shuffled[4]!, shuffled[0]!];
  assert.deepStrictEqual(resolveCallEngine(shuffled), FALLBACK_RESOLVED);
});

group("fallback call without createdAt: the given order is taken as chronological", () => {
  const plain = fallbackCall().map(({ event, metadata }) => ({ event, metadata }));
  assert.deepStrictEqual(resolveCallEngine(plain), FALLBACK_RESOLVED);
});

group("fallback without a model for the refused side: provider id shown", () => {
  const r = resolveCallEngine([
    ev("call_started"),
    ev("realtime_provider_fallback", { from: "xai", to: "openai" }),
    ev("call_metrics", { engine: { provider: "openai", model: "gpt-realtime-2" } }),
  ]);
  assert.deepStrictEqual(r, { provider: "openai", model: "gpt-realtime-2", source: "engine", fallbackFrom: "xai" });
  assert.equal(fallbackFromDisplayName(r!), "xai");
});

group("fallback still running on the refused side (no later engine): no annotation", () => {
  const r = resolveCallEngine(fallbackCall().slice(0, 4));
  assert.deepStrictEqual(r, { provider: "xai", model: "grok-voice-3.0", source: "engine" });
  assert.equal(fallbackFromDisplayName(r!), null);
});

group("normal call (one engine throughout): unchanged, no fallback keys", () => {
  const events = [
    { ...ev("call_started", { engine: { provider: "xai", model: "grok-voice-3.0" } }), createdAt: at(0) },
    { ...ev("realtime_provider", { provider: "xai", model: "grok-voice-3.0" }), createdAt: at(1) },
    { ...ev("call_metrics", { engine: { provider: "xai", model: "grok-voice-3.0" }, usage: { pricing: "per_minute" } }), createdAt: at(2) },
    { ...ev("call_ended", { engine: { provider: "xai", model: "grok-voice-3.0" } }), createdAt: at(3) },
  ];
  const expected = { provider: "xai", model: "grok-voice-3.0", source: "engine" };
  assert.deepStrictEqual(resolveCallEngine(events), expected);
  assert.deepStrictEqual(resolveCallEngine([...events].reverse()), expected);
  assert.ok(!("fallbackFrom" in resolveCallEngine(events)!));
});

group("old calls: realtime_provider and usage.model paths, either order", () => {
  const rp = [
    { ...ev("call_started"), createdAt: at(0) },
    { ...ev("realtime_provider", { provider: "gemini", model: "gemini-3.8-live" }), createdAt: at(1) },
  ];
  const rpExpected = { provider: "gemini", model: "gemini-3.8-live", source: "realtime_provider" };
  assert.deepStrictEqual(resolveCallEngine(rp), rpExpected);
  assert.deepStrictEqual(resolveCallEngine([...rp].reverse()), rpExpected);
  const usage = [
    { ...ev("call_started"), createdAt: at(0) },
    { ...ev("call_metrics", { usage: { model: "gpt-realtime", totalTokens: 1200 } }), createdAt: at(1) },
  ];
  const usageExpected = { provider: "openai", model: "gpt-realtime", source: "usage" };
  assert.deepStrictEqual(resolveCallEngine(usage), usageExpected);
  assert.deepStrictEqual(resolveCallEngine([...usage].reverse()), usageExpected);
});

group("display names", () => {
  assert.equal(engineDisplayName({ provider: "openai", model: "gpt-realtime-2.1" }), "gpt-realtime-2.1");
  assert.equal(engineDisplayName({ provider: "xai", model: "grok-voice-3.0" }), "Grok Voice 3.0");
  assert.equal(engineDisplayName({ provider: "gemini", model: "gemini-3.8-live" }), "Gemini 3.8 Live");
  assert.equal(engineDisplayName({ provider: "xai", model: "grok-voice-latest" }), "Grok Voice Latest");
});

group("pricing mode", () => {
  assert.equal(callPricing([ev("call_metrics", { usage: { pricing: "per_minute", costUsd: 0.16 } })]), "per_minute");
  assert.equal(callPricing([ev("call_metrics", { usage: { pricing: "tokens" } })]), "tokens");
  assert.equal(callPricing([ev("call_metrics", { usage: {} })]), null);
});

group("no supplier name literals in the module (it ships in tenant bundles)", () => {
  // Comments are stripped from production bundles, so only code counts.
  const src = readFileSync(resolve(__dirname, "../../lib/call-engine.ts"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(src, /Grok|Gemini|grok-voice|gemini-3/, "derive display names from the model id instead");
});

console.log(`call-engine: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.error("  ✗", f);
  process.exit(1);
}

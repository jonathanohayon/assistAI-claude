// Tenants never see which engine / supplier took a call (lib/engine-visibility.ts).
// Run with:  npx tsx scripts/tests/engine-visibility.test.ts

import assert from "node:assert/strict";

import { eventRowsForBrowser } from "../../lib/event-display";
import { eventsForViewer, stripEngineFromMetadata } from "../../lib/engine-visibility";

const rows = [
  { id: 1, event: "call_started", message: "Session démarrée", metadata: { origin: { kind: "sip" } } },
  { id: 2, event: "config_loaded", message: "Config chargée : grok-voice-3.0 / eve", metadata: {} },
  { id: 3, event: "realtime_provider", message: "Realtime provider: xai", metadata: { engine: { provider: "xai", model: "grok-voice-3.0" } } },
  {
    id: 4,
    event: "call_metrics",
    message: "TTFA 434ms",
    metadata: {
      engine: { provider: "xai", model: "grok-voice-3.0" },
      usage: { provider: "xai", model: "grok-voice-3.0", costUsd: 0.12, pricing: "per_minute" },
      topology: { openai: "us-realtime" },
      ttfaMs: { mean: 434 },
    },
  },
  { id: 5, event: "openai_usage", message: "usage", metadata: { model: "gpt-realtime-2" } },
  { id: 6, event: "realtime_fatal_error", message: "OpenAI Realtime fatal", metadata: {} },
];

// admin: everything, untouched
assert.deepEqual(eventsForViewer(rows, true), rows);

// tenant: supplier events dropped, engine/model/topology stripped, cost kept
const tenant = eventsForViewer(rows, false);
assert.deepEqual(tenant.map((r) => r.id), [1, 4]);
const metrics = tenant.find((r) => r.id === 4)!.metadata as Record<string, unknown>;
assert.equal("engine" in metrics, false);
assert.equal("topology" in metrics, false);
assert.deepEqual(metrics.usage, { costUsd: 0.12, pricing: "per_minute" });
assert.deepEqual(metrics.ttfaMs, { mean: 434 });
// no supplier string anywhere in what a tenant receives
const json = JSON.stringify(tenant);
for (const s of ["grok", "xai", "gemini", "openai", "gpt-realtime"]) {
  assert.equal(json.toLowerCase().includes(s), false, `tenant payload must not contain "${s}"`);
}

// Provider refusal / fallback events (worker #67 / #70), through the exact
// composition GET /api/dashboard/events returns:
// eventRowsForBrowser(eventsForViewer(rows, viewerIsAdmin)). Mock rows.
const refusalRows = [
  { id: "r0", level: "info", source: "agent", event: "call_started", message: "Session démarrée", metadata: { roomName: "room-mock" }, createdAt: new Date("2026-12-04T10:00:00Z") },
  { id: "r1", level: "error", source: "agent", event: "realtime_provider_refused", message: "Realtime provider xai refused: status 429, code rate_limit, reason rate_limited", metadata: { provider: "xai", status: 429, code: "rate_limit", reason: "rate_limited" }, createdAt: new Date("2026-12-04T10:00:01Z") },
  { id: "r2", level: "warn", source: "agent", event: "realtime_provider_fallback", message: "Realtime provider xai refused before the agent spoke (rate_limited): the call retries once on openai", metadata: { from: "xai", to: "openai", reason: "rate_limited" }, createdAt: new Date("2026-12-04T10:00:02Z") },
  { id: "r3", level: "error", source: "agent", event: "realtime_provider_fallback_failed", message: "The fallback from gemini to grok could not be built: the caller hears the refusal message", metadata: { from: "gemini", to: "xai", reason: "unknown" }, createdAt: new Date("2026-12-04T10:00:03Z") },
  { id: "r4", level: "info", source: "agent", event: "provider_refusal_message_played", message: "Provider openai refused: busy line message, then the line closed", metadata: { provider: "openai", language: "fr", variant: "busy" }, createdAt: new Date("2026-12-04T10:00:04Z") },
];
const REFUSAL_EVENTS = ["realtime_provider_refused", "realtime_provider_fallback", "realtime_provider_fallback_failed", "provider_refusal_message_played"];
const asTenant = eventRowsForBrowser(eventsForViewer(refusalRows, false));
assert.deepEqual(asTenant.map((r) => r.event), ["call_started"], "a tenant receives none of the refusal / fallback events");
const tenantJson = JSON.stringify(asTenant).toLowerCase();
for (const s of ["xai", "openai", "gemini", "grok"]) {
  assert.equal(tenantJson.includes(s), false, `tenant refusal payload must not contain "${s}"`);
}
const asAdmin = eventRowsForBrowser(eventsForViewer(refusalRows, true));
assert.deepEqual(asAdmin.map((r) => r.event), ["call_started", ...REFUSAL_EVENTS], "an admin still receives them");
assert.match(JSON.stringify(asAdmin), /retries once on openai/);

// robust to odd metadata
assert.equal(stripEngineFromMetadata(null), null);
assert.deepEqual(stripEngineFromMetadata({ usage: "x", a: 1 }), { usage: "x", a: 1 });

console.log("ALL ENGINE-VISIBILITY TESTS PASSED");

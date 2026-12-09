// Tenants never see which engine / supplier took a call (lib/engine-visibility.ts).
// Run with:  npx tsx scripts/tests/engine-visibility.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { eventRowsForBrowser } from "../../lib/event-display";
import { eventClass } from "../../lib/event-classes";
import {
  eventsForViewer,
  isAdminOnlyEvent,
  stripEngineFromMetadata,
  TENANT_UNAVAILABLE_MESSAGE_FR,
} from "../../lib/engine-visibility";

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

// tenant: supplier events dropped; call_metrics through its allow-list (W2, VP):
// durations kept, the cost / tokens / pricing / engine / topology dropped (REVERSED:
// the cost is OUR supplier cost, a tenant never sees it).
const tenant = eventsForViewer(rows, false);
assert.deepEqual(tenant.map((r) => r.id), [1, 4]);
const metrics = tenant.find((r) => r.id === 4)!.metadata as Record<string, unknown>;
assert.equal("engine" in metrics, false);
assert.equal("topology" in metrics, false);
assert.equal("usage" in metrics, false, "no usage (cost / tokens / pricing) for a tenant");
assert.deepEqual(metrics.ttfaMs, { mean: 434 });
assert.doesNotMatch(tenant.find((r) => r.id === 4)!.message ?? "", /\$|token|xai|grok/i, "the rebuilt line names no cost / token / engine");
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
const SUPPLIER_WORDS = ["xai", "openai", "gemini", "grok"];
const assertNoSupplier = (rows: unknown, label: string) => {
  const json = JSON.stringify(rows).toLowerCase();
  for (const s of SUPPLIER_WORDS) assert.equal(json.includes(s), false, `${label} must not contain "${s}"`);
};
const asTenant = eventRowsForBrowser(eventsForViewer(refusalRows, false));
// The supplier events are gone; the refusal message becomes ONE neutral line.
assert.deepEqual(asTenant.map((r) => r.event), ["call_started", "assistant_unavailable"], "a tenant receives none of the refusal / fallback events");
assertNoSupplier(asTenant, "tenant refusal payload");
const asAdmin = eventRowsForBrowser(eventsForViewer(refusalRows, true));
assert.deepEqual(asAdmin.map((r) => r.event), ["call_started", ...REFUSAL_EVENTS], "an admin still receives them");
assert.match(JSON.stringify(asAdmin), /retries once on openai/);

// Prefix guard: an UNKNOWN realtime_provider_* / provider_refusal_* event
// never reaches a tenant; an admin still gets it. realtime_provider stays admin-only.
const unknownRows = [
  { id: "u1", level: "warn", source: "agent", event: "realtime_provider_x", message: "Realtime provider gemini did something", metadata: { provider: "gemini" }, createdAt: new Date("2026-12-04T11:00:00Z") },
  { id: "u2", level: "info", source: "agent", event: "provider_refusal_y", message: "Provider grok note", metadata: { provider: "xai" }, createdAt: new Date("2026-12-04T11:00:01Z") },
  { id: "u3", level: "info", source: "agent", event: "realtime_provider", message: "Realtime provider: openai", metadata: { provider: "openai" }, createdAt: new Date("2026-12-04T11:00:02Z") },
];
assert.deepEqual(eventRowsForBrowser(eventsForViewer(unknownRows, false)), [], "unknown prefixed events never reach a tenant");
assert.deepEqual(eventRowsForBrowser(eventsForViewer(unknownRows, true)).map((r) => r.id), ["u1", "u2", "u3"]);
assert.equal(isAdminOnlyEvent("realtime_provider"), true);
assert.equal(eventClass("realtime_providerx"), undefined, "the prefix includes the underscore");
// W2: the read is default-deny: a name the table does not know is admin-only.
assert.equal(isAdminOnlyEvent("realtime_providerx"), true, "an unknown name is admin-only (allow-list)");
assert.equal(isAdminOnlyEvent("call_started"), false);

// A call that ended on the refusal message: the tenant sees exactly the neutral
// line (in the viewer's language when the route passes it), no supplier word.
const refusedCall = [
  { id: "a0", level: "info", source: "agent", event: "call_started", message: "Session démarrée", metadata: { roomName: "room-a" }, createdAt: new Date("2026-12-04T12:00:00Z") },
  { id: "a1", level: "info", source: "agent", event: "realtime_provider", message: "Realtime provider: xai", metadata: { provider: "xai" }, createdAt: new Date("2026-12-04T12:00:01Z") },
  { id: "a2", level: "error", source: "agent", event: "realtime_provider_refused", message: "Realtime provider xai refused: status 429", metadata: { provider: "xai", status: 429 }, createdAt: new Date("2026-12-04T12:00:02Z") },
  { id: "a3", level: "error", source: "agent", event: "realtime_provider_fallback_failed", message: "The fallback from xai to openai could not be built", metadata: { from: "xai", to: "openai" }, createdAt: new Date("2026-12-04T12:00:03Z") },
  { id: "a4", level: "info", source: "agent", event: "provider_refusal_message_played", message: "Provider xai refused: busy message, then the line closed", metadata: { provider: "xai", language: "fr", variant: "busy" }, createdAt: new Date("2026-12-04T12:00:04Z") },
  { id: "a5", level: "info", source: "agent", event: "call_ended", message: "Appel terminé", metadata: { engine: { provider: "xai", model: "grok-voice-3.0" }, durationSec: 6 }, createdAt: new Date("2026-12-04T12:00:05Z") },
];
const refusedTenant = eventRowsForBrowser(eventsForViewer(refusedCall, false));
assert.deepEqual(refusedTenant.map((r) => [r.id, r.event]), [["a0", "call_started"], ["a4", "assistant_unavailable"], ["a5", "call_ended"]]);
const neutral = refusedTenant.find((r) => r.id === "a4")!;
assert.equal(neutral.message, TENANT_UNAVAILABLE_MESSAGE_FR);
assert.deepEqual(neutral.metadata, {});
assert.equal(neutral.createdAt.toISOString(), "2026-12-04T12:00:04.000Z");
assertNoSupplier(refusedTenant, "refused call, tenant");
const enTenant = eventsForViewer(refusedCall, false, { unavailableMessage: "The voice assistant was temporarily unavailable." });
assert.equal(enTenant.find((r) => r.id === "a4")!.message, "The voice assistant was temporarily unavailable.");
assert.deepEqual(eventsForViewer(refusedCall, true), refusedCall, "admin view unchanged");

// The neutral line's wording lives in the messages (the route reads them);
// the module default is the fr one; no supplier word in any language.
for (const l of ["fr", "en", "he"]) {
  const m = JSON.parse(readFileSync(resolve(__dirname, `../../messages/${l}.json`), "utf8"));
  const line: string = m.DashboardLogs.assistantUnavailable;
  assert.ok(line && line.length > 10, `${l} neutral line`);
  assertNoSupplier(line, `${l} neutral line`);
  if (l === "fr") assert.equal(line, TENANT_UNAVAILABLE_MESSAGE_FR);
}

// A fallback that then served the call: the tenant view is identical to the
// same call without any refusal / fallback event (the call simply happened).
const servedBase = [
  { id: "b0", level: "info", source: "agent", event: "call_started", message: "Session démarrée", metadata: { roomName: "room-b", engine: { provider: "xai", model: "grok-voice-3.0" } }, createdAt: new Date("2026-12-04T13:00:00Z") },
  { id: "b4", level: "info", source: "latency", event: "call_metrics", message: "TTFA 500ms", metadata: { engine: { provider: "openai", model: "gpt-realtime-2" }, usage: { model: "gpt-realtime-2", costUsd: 0.05 } }, createdAt: new Date("2026-12-04T13:01:00Z") },
  { id: "b5", level: "info", source: "agent", event: "call_ended", message: "Appel terminé", metadata: { engine: { provider: "openai", model: "gpt-realtime-2" } }, createdAt: new Date("2026-12-04T13:01:01Z") },
];
const servedWithFallback = [
  servedBase[0]!,
  { id: "b1", level: "info", source: "agent", event: "realtime_provider", message: "Realtime provider: xai", metadata: { provider: "xai" }, createdAt: new Date("2026-12-04T13:00:01Z") },
  { id: "b2", level: "error", source: "agent", event: "realtime_provider_refused", message: "Realtime provider xai refused: status 429", metadata: { provider: "xai" }, createdAt: new Date("2026-12-04T13:00:02Z") },
  { id: "b3", level: "warn", source: "agent", event: "realtime_provider_fallback", message: "…the call retries once on openai", metadata: { from: "xai", to: "openai" }, createdAt: new Date("2026-12-04T13:00:03Z") },
  servedBase[1]!,
  servedBase[2]!,
];
assert.deepEqual(
  eventRowsForBrowser(eventsForViewer(servedWithFallback, false)),
  eventRowsForBrowser(eventsForViewer(servedBase, false)),
  "fallback-then-served: tenant view identical to a normal call",
);
assertNoSupplier(eventRowsForBrowser(eventsForViewer(servedWithFallback, false)), "served fallback, tenant");
assert.deepEqual(eventsForViewer(servedWithFallback, true), servedWithFallback, "admin view unchanged");

// robust to odd metadata
assert.equal(stripEngineFromMetadata(null), null);
assert.deepEqual(stripEngineFromMetadata({ usage: "x", a: 1 }), { usage: "x", a: 1 });

console.log("ALL ENGINE-VISIBILITY TESTS PASSED");

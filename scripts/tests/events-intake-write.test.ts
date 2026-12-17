// The worker's event intake (app/api/events) decides at WRITE time
// (lib/events/worker-intake.ts). The REAL route and the REAL lib/logger.ts
// run; only the database is a recording double (fixtures/events-intake/
// mock-db.ts, mapped on "@/lib/db" by a module hook registered BEFORE anything
// imports it). Outbound HTTP / fetch are blocked first: a network attempt
// fails the test.
//   1. An AUDIT name posted by the worker (free text + extra keys) → 422,
//      nothing stored under it (nor under the unclassified wrapper), ONE
//      admin-only worker_event_rejected { originalEvent, reason } per name
//      (a second post of the same name writes none; another name writes its own).
//   2. A TENANT-class worker name with extra free-text keys → the stored row
//      keeps only the worker's keys for that name; ONE admin-only
//      worker_event_keys_dropped carries the key NAMES (never a value). An
//      unlisted tenant name keeps no metadata; an over-long message is capped.
//   3. Presence controls: call_started / call_ended / call_metrics in the
//      worker's exact shape are stored byte-identical to what the route
//      stored before (logEvent(body) → eventForStorage(body)), with no metric
//      event; an admin name keeps its extra keys; an unknown name is still
//      wrapped as worker_event_unclassified with its original name.
//   4. Every tenant-class name the class table marks "// worker" has its key
//      list, and every listed name is tenant-class.
// Mock data only (+1555, example.com). No DB, no network.
// Run with:  npx tsx scripts/tests/events-intake-write.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import * as nodeModule from "node:module";

// ── Network blocked before any driver / route is imported ─────────────────
const outbound: string[] = [];
const block = (mod: typeof http | typeof https, proto: string) => {
  const deny = ((...args: unknown[]) => {
    const a = args[0] as { hostname?: string; host?: string } | string | URL;
    const host = typeof a === "string" ? a : a instanceof URL ? a.host : (a?.hostname ?? a?.host ?? "?");
    outbound.push(`${proto}${host}`);
    throw new Error(`outbound request blocked in test: ${proto}${host}`);
  }) as typeof http.request;
  mod.request = deny;
  mod.get = deny as unknown as typeof http.get;
};
block(http, "http://");
block(https, "https://");
globalThis.fetch = (async (input: unknown) => {
  outbound.push(`fetch:${String(input)}`);
  throw new Error(`outbound fetch blocked in test: ${String(input)}`);
}) as typeof fetch;

// registerHooks (Node >= 22.15) is missing from the repo's @types/node.
type ResolveHook = (specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) => unknown;
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: ResolveHook }) => void };
const MOCK_DB = new URL("./fixtures/events-intake/mock-db.ts", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    return specifier === "@/lib/db" ? { url: MOCK_DB, shortCircuit: true } : next(specifier, context);
  },
});

const SECRET = "test-internal-secret";
const env = process.env as Record<string, string | undefined>;
for (const k of Object.keys(env)) if (/^DATABASE_URL$|^EVENT_PII_HASH_KEY$|^SECRETS_KEY$|^RESEND_API_KEY$/.test(k)) delete env[k];
env.INTERNAL_SECRET = SECRET;
env.NODE_ENV = "test";

const USER = "00000000-0000-4000-8000-0000000000d1";
const TENANT_LINE = "+15550100999";
const CALLER = "+15550100123";
const PLANTED_NAME = "Ana Example";
const PLANTED_TEXT = "caller said she is Ana Example, ana@example.com";

async function main() {
  const { writtenRows } = (await import(MOCK_DB)) as typeof import("./fixtures/events-intake/mock-db");
  const { NextRequest } = await import("next/server");
  const { POST } = await import("../../app/api/events/route");
  const { eventForStorage } = await import("../../lib/event-pii");
  const { EVENT_CLASSES } = await import("../../lib/event-classes");
  const { AUDIT_EVENT_NAMES } = await import("../../lib/events/audit-events");
  const { WORKER_TENANT_EVENT_KEYS, WORKER_TENANT_MESSAGE_MAX } = await import("../../lib/events/worker-intake");

  const post = (body: Record<string, unknown>, secret = SECRET) =>
    POST(
      new NextRequest("http://localhost/api/events", {
        method: "POST",
        headers: { "content-type": "application/json", "x-internal-secret": secret },
        body: JSON.stringify(body),
      }),
    );
  type Row = { event: string; message: string; userId: string | null; metadata: Record<string, unknown> };
  const rows = () => writtenRows().map((w) => w.row as unknown as Row);
  const named = (e: string) => rows().filter((r) => r.event === e);
  const reset = () => writtenRows().splice(0);
  const results: string[] = [];

  // The worker's session-injected keys (src/remote-log.ts finalMetadata).
  const injected = { origin: { kind: "sip", calledNumber: TENANT_LINE, channel: "pstn" }, callId: "call-mock-1", job_id: "AJ_mock1" };

  // ── 1. An audit name is refused, once-per-name rejection row ────────────
  {
    reset();
    const forged = {
      source: "agent",
      event: "subscription_paid",
      message: `Paid by ${PLANTED_NAME}`,
      level: "info",
      userId: USER,
      metadata: { orderId: "ord_mock_1", amount: 99, payerName: PLANTED_NAME, note: PLANTED_TEXT },
    };
    const res = await post(forged);
    assert.equal(res.status, 422, "audit name → 422");
    assert.ok(!JSON.stringify(await res.json()).includes(PLANTED_NAME), "the answer echoes nothing posted");
    assert.equal(named("subscription_paid").length, 0, "nothing stored under the audit name");
    assert.equal(named("worker_event_unclassified").length, 0, "nor under the wrapper");
    const rej = named("worker_event_rejected");
    assert.equal(rej.length, 1, "one rejection row");
    assert.equal(rej[0].userId, null);
    assert.equal(rej[0].metadata.originalEvent, "subscription_paid");
    assert.equal(rej[0].metadata.reason, "audit_name_web_only");
    assert.deepEqual(Object.keys(rej[0].metadata).sort(), ["day", "dedupKey", "originalEvent", "reason"]);
    assert.ok(!JSON.stringify(rows()).includes(PLANTED_NAME) && !JSON.stringify(rows()).includes("ord_mock_1"), "no posted value written anywhere");

    // Same name again (any body) → refused, no second rejection row.
    assert.equal((await post({ ...forged, message: "again" })).status, 422);
    assert.equal(named("worker_event_rejected").length, 1, "deduped per name");
    // Another audit name → its own rejection row.
    assert.equal((await post({ source: "agent", event: "connector_number_released", message: "x", userId: USER, metadata: { claimId: "c1" } })).status, 422);
    const rej2 = named("worker_event_rejected");
    assert.equal(rej2.length, 2, "a second name gets its own row");
    assert.equal(rej2[1].metadata.originalEvent, "connector_number_released");
    assert.equal(rows().length, 2, "only the two rejection rows were written");
    // Every audit name is refused (pure decision, all 34).
    const { workerIntakeDecision } = await import("../../lib/events/worker-intake");
    for (const n of AUDIT_EVENT_NAMES) assert.equal(workerIntakeDecision({ name: n, message: "m" }).kind, "refuse", `${n} refused`);
    // Gate kept: a wrong secret is still 403, nothing written.
    reset();
    assert.equal((await post(forged, "wrong")).status, 403);
    assert.equal(rows().length, 0);
    results.push("ok   audit name: 422, nothing stored, one worker_event_rejected per name");
  }

  // ── 2. Tenant-class worker name: extra keys dropped, names counted ──────
  {
    reset();
    const workerMeta = { ok: false, reason: "caller_asked_for_person", error: "refer_timeout", durationMs: 1200, ...injected };
    const res = await post({
      source: "agent",
      event: "call_transfer",
      message: "Call transfer failed: refer_timeout",
      level: "warn",
      userId: USER,
      metadata: { ...workerMeta, callerName: PLANTED_NAME, notes: PLANTED_TEXT },
    });
    assert.equal(res.status, 200);
    const [t] = named("call_transfer");
    assert.ok(t, "call_transfer stored");
    assert.deepEqual(t.metadata, eventForStorage({ message: "", metadata: workerMeta }).metadata, "only the worker's keys kept");
    assert.equal(t.metadata.callerName, undefined, "callerName dropped");
    assert.equal(t.metadata.notes, undefined, "notes dropped");
    assert.equal(t.userId, USER);
    const m = named("worker_event_keys_dropped");
    assert.equal(m.length, 1, "one metric row");
    assert.equal(m[0].metadata.originalEvent, "call_transfer");
    assert.deepEqual(m[0].metadata.droppedKeys, ["callerName", "notes"]);
    assert.equal(m[0].metadata.droppedCount, 2);
    assert.ok(!JSON.stringify(rows()).includes(PLANTED_NAME), "the planted name is written nowhere");
    assert.ok(!JSON.stringify(rows()).includes("Ana"), "no part of it either");
    // Same name + same key set again → stored, no second metric row.
    await post({ source: "agent", event: "call_transfer", message: "x", level: "warn", userId: USER, metadata: { ...workerMeta, callerName: "Bob Example", notes: "n" } });
    assert.equal(named("call_transfer").length, 2);
    assert.equal(named("worker_event_keys_dropped").length, 1, "deduped per name + key set");

    // A tenant name the worker has no list for → no metadata kept.
    reset();
    await post({ source: "agent", event: "book_success", message: "RDV créé", userId: USER, metadata: { clientName: PLANTED_NAME, eventId: "ev1" } });
    assert.deepEqual(named("book_success")[0].metadata, {}, "unlisted tenant name: default deny");
    assert.deepEqual(named("worker_event_keys_dropped")[0].metadata.droppedKeys, ["clientName", "eventId"]);

    // A key name that is not a plain identifier is counted, never recorded.
    reset();
    await post({ source: "agent", event: "auto_hangup", message: "Hangup auto: max_duration", userId: USER, metadata: { reason: "max_duration", transcriptEntries: 4, [`${PLANTED_NAME} said`]: 1, ...injected } });
    const ah = named("auto_hangup")[0];
    assert.deepEqual(Object.keys(ah.metadata).sort(), ["callId", "job_id", "origin", "reason", "transcriptEntries"]);
    const ahm = named("worker_event_keys_dropped")[0].metadata;
    assert.deepEqual(ahm.droppedKeys, []);
    assert.equal(ahm.droppedCount, 1);
    assert.ok(!JSON.stringify(rows()).includes("Ana"), "the planted key name is written nowhere");

    // Over-long message capped; the exact cap kept as is.
    reset();
    const long = "x".repeat(WORKER_TENANT_MESSAGE_MAX + 300);
    await post({ source: "agent", event: "call_transfer", message: long, level: "warn", userId: USER, metadata: workerMeta });
    assert.equal(named("call_transfer")[0].message.length, WORKER_TENANT_MESSAGE_MAX);
    reset();
    const exact = "y".repeat(WORKER_TENANT_MESSAGE_MAX);
    await post({ source: "agent", event: "call_transfer", message: exact, level: "warn", userId: USER, metadata: workerMeta });
    assert.equal(named("call_transfer")[0].message, exact);
    results.push("ok   tenant name: extra keys dropped (names counted once), unlisted name keeps {}, message capped");
  }

  // ── 3. Presence controls: today's shapes unchanged ───────────────────────
  {
    reset();
    const today = (message: string, metadata: Record<string, unknown>) => eventForStorage({ message, metadata });
    const started = { message: `Session démarrée — SIP ${TENANT_LINE}`, metadata: { origin: injected.origin, roomName: "call-_…0123_mock", callId: injected.callId, job_id: injected.job_id } };
    const ended = {
      message: "Appel terminé · 7 entries · from=…0123 to=" + TENANT_LINE,
      metadata: { transcriptEntries: 7, fromNumber: CALLER, toNumber: TENANT_LINE, engine: { provider: "openai", model: "mock" }, ...injected },
    };
    const stats = { count: 3, mean: 410, p50: 400, p95: 600, max: 620 };
    const metrics = {
      message: "⏱️ TTFA: 410ms mean · 600ms p95 (3 resp) · Tokens: 1,200 (~$0.0400)",
      metadata: {
        ttfaMs: stats,
        responseDurationMs: stats,
        greetingMs: 900,
        greetingSource: "prerendered",
        serverTranscriptionDelayMs: stats,
        serverEouDelayMs: stats,
        serverFirstAudioDelayMs: stats,
        endOfUtteranceDelayMs: stats,
        transcriptionDelayMs: stats,
        wallclockTurnLatenciesMs: stats,
        promptCache: { inputTokensTotal: 1000, cachedInputTokens: 500, cacheHitRatio: 50 },
        usage: { provider: "openai", model: "mock", inputTokens: 1000, outputTokens: 200, totalTokens: 1200, cachedInputTokens: 500, costUsd: 0.04, pricing: "mock" },
        engine: { provider: "openai", model: "mock" },
        transfer: { attempted: true, ok: true, reason: "caller_asked_for_person", durationMs: 800 },
        fromNumber: CALLER,
        toNumber: TENANT_LINE,
        origin: injected.origin,
        setupMs: { connect: 10, sipWait: 20, configFetch: 30, sessionStart: 40, total: 100 },
        rawTtftMs: [400, 410, 420],
        rawServerEouMs: [1, 2],
        rawServerTransMs: [3],
        rawServerFirstAudioMs: [4],
        topology: { twilio: "unknown", worker: "unknown", web: "unknown", livekit: "unknown", openai: "unknown", channel: "pstn" },
        callId: injected.callId,
        job_id: injected.job_id,
      },
    };
    for (const [event, ev, source] of [
      ["call_started", started, "agent"],
      ["call_ended", ended, "agent"],
      ["call_metrics", metrics, "latency"],
    ] as const) {
      assert.equal((await post({ source, event, message: ev.message, level: "info", userId: USER, metadata: ev.metadata })).status, 200);
      const [r] = named(event);
      const want = today(ev.message, ev.metadata);
      assert.equal(JSON.stringify(r.metadata), JSON.stringify(want.metadata), `${event}: metadata byte-identical to today`);
      assert.equal(r.message, want.message, `${event}: message identical`);
      assert.equal(r.userId, USER);
    }
    assert.ok(named("call_ended")[0].metadata.fromHash, "call_ended: the caller number hashed as today");
    assert.equal(named("call_ended")[0].metadata.fromNumber, undefined);
    // Admin-class name: extra keys kept as posted (unchanged).
    await post({ source: "agent", event: "chatctx_snapshot", message: "ChatCtx", userId: USER, metadata: { items: ["mock"], anything: "kept" } });
    assert.deepEqual(named("chatctx_snapshot")[0].metadata, { items: ["mock"], anything: "kept" });
    // Unknown name: wrapped as today, extra keys kept for the admin.
    await post({ source: "agent", event: "worker_brand_new_thing", message: "m", userId: USER, metadata: { foo: "bar" } });
    const [u] = named("worker_event_unclassified");
    assert.deepEqual(u.metadata, { foo: "bar", originalEvent: "worker_brand_new_thing" });
    assert.equal(named("worker_event_keys_dropped").length, 0, "no metric for today's shapes");
    assert.equal(named("worker_event_rejected").length, 0);
    results.push("ok   presence: call_started / call_ended / call_metrics byte-identical; admin + unknown names unchanged");
  }

  // ── 4. The list covers the class table's tenant-class worker names ──────
  {
    const src = readFileSync(new URL("../../lib/event-classes.ts", import.meta.url), "utf8");
    const workerTenant = [...src.matchAll(/^ {2}([a-z0-9_]+): "tenant", \/\/ worker\b/gm)].map((m) => m[1]).sort();
    assert.ok(workerTenant.length >= 8, `found ${workerTenant.length} tenant-class worker names`);
    assert.deepEqual(Object.keys(WORKER_TENANT_EVENT_KEYS).sort(), workerTenant, "a key list per tenant-class worker name, no other");
    for (const n of Object.keys(WORKER_TENANT_EVENT_KEYS)) assert.equal(EVENT_CLASSES[n], "tenant", `${n} is tenant-class`);
    results.push("ok   key lists = the class table's tenant-class worker names");
  }

  assert.deepEqual(outbound, [], `no network attempt: ${outbound.join(", ")}`);
  for (const r of results) console.log(r);
  console.log(`events-intake-write: ${results.length} blocks ok`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

// The voice_contract_fallback event is written AT MOST ONCE per (stored row,
// reason) per UTC day (lib/voice/fallback-event.ts). Behavioural, no DB: the
// store is an in-memory double with the live store's rule (same key since the
// start of the UTC day → nothing written). The live store's SQL (advisory lock
// + query + insert) is proven on a throwaway Postgres by
// scripts/voice-fallback-event-db.sh. Fixed instants only; the day is the UTC
// day whatever process.env.TZ says (run under Asia/Jerusalem and UTC).
// Run with:  npx tsx scripts/tests/voice-fallback-event.test.ts

import assert from "node:assert/strict";

import {
  fallbackDedupKey,
  recordVoiceContractFallback,
  resetFallbackMemo,
  utcDayOf,
  type FallbackRecord,
  type FallbackStore,
} from "../../lib/voice/fallback-event";
import { eventsForViewer, isAdminOnlyEvent } from "../../lib/engine-visibility";
import {
  readStoredVoice,
  setVoiceContractFallbackSink,
  storedVoiceRow,
  VOICE_CONTRACT_FALLBACK_EVENT,
  type VoiceContractFallback,
} from "../../lib/voice/read";

// Fixed instants. 22:30Z and 23:30Z on 7 Dec are already 8 Dec in Jerusalem (UTC+2).
const T = {
  morning: new Date("2026-12-07T08:00:00.000Z"),
  lateUtc: new Date("2026-12-07T22:30:00.000Z"),
  lastMinute: new Date("2026-12-07T23:59:59.999Z"),
  nextDay: new Date("2026-12-08T00:00:00.000Z"),
  nextDayLater: new Date("2026-12-08T09:15:00.000Z"),
};
assert.equal(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(T.lateUtc), "2026-12-08", "the late instant is the next day in Jerusalem");
assert.deepEqual(utcDayOf(T.lateUtc), { day: "2026-12-07", start: new Date("2026-12-07T00:00:00.000Z") });
assert.equal(utcDayOf(T.nextDay).day, "2026-12-08");

/** The live store's rule, in memory: a row with this key created since `start` → nothing written. */
function memoryStore() {
  const rows: FallbackRecord[] = [];
  const store: FallbackStore = {
    async recordOnce(r) {
      if (rows.some((x) => x.key === r.key && x.userId === r.userId && x.now >= r.start)) return false;
      rows.push(r);
      return true;
    },
  };
  return { rows, store };
}

const connectorA = storedVoiceRow("connector", { id: "00000000-0000-4000-8000-00000000000a", userId: "00000000-0000-4000-8000-000000000001" });
const connectorB = storedVoiceRow("connector", { id: "00000000-0000-4000-8000-00000000000b", userId: "00000000-0000-4000-8000-000000000001" });
const ev = (o: Partial<VoiceContractFallback> = {}): VoiceContractFallback => ({ reason: "future_version", version: 3, where: "inbound_current", row: connectorA, ...o });

async function main() {
  // ── 1. Through the reader: two reads of the same unreadable row, same UTC day → ONE event ──
  {
    resetFallbackMemo();
    const { rows, store } = memoryStore();
    let now = T.morning;
    const pending: Promise<boolean>[] = [];
    const restore = setVoiceContractFallbackSink((e) => void pending.push(recordVoiceContractFallback(e, { now: () => now, store })));
    const raw = { version: 3, voiceId: "marin" };
    readStoredVoice(raw, "inbound_current", connectorA);
    readStoredVoice(raw, "connector_route", connectorA); // another reader, same row + reason
    now = T.lateUtc; // already tomorrow in Jerusalem, still today in UTC
    readStoredVoice(raw, "inbound_current", connectorA);
    now = T.lastMinute;
    readStoredVoice(raw, "inbound_current", connectorA);
    await Promise.all(pending);
    assert.equal(rows.length, 1, "one event for the whole UTC day");
    assert.deepEqual(rows[0].metadata, {
      dedupKey: `connector:${connectorA.id}:future_version:2026-12-07`,
      day: "2026-12-07",
      reason: "future_version",
      version: 3,
      where: "inbound_current",
      rowKind: "connector",
      rowId: connectorA.id,
    });
    assert.equal(rows[0].userId, connectorA.userId);
    assert.ok(!JSON.stringify(rows[0]).includes("marin"), "no voice content in the event");
    // The next UTC day → a second one.
    now = T.nextDay;
    readStoredVoice(raw, "inbound_current", connectorA);
    now = T.nextDayLater;
    readStoredVoice(raw, "inbound_current", connectorA);
    await Promise.all(pending);
    assert.equal(rows.length, 2, "the next UTC day: a second event");
    assert.equal(rows[1].metadata.day, "2026-12-08");
    restore();
  }

  // ── 2. A different reason or a different row → its own event ──
  {
    resetFallbackMemo();
    const { rows, store } = memoryStore();
    const deps = { now: () => T.morning, store };
    assert.equal(await recordVoiceContractFallback(ev(), deps), true);
    assert.equal(await recordVoiceContractFallback(ev(), deps), false, "same row + reason");
    assert.equal(await recordVoiceContractFallback(ev({ reason: "unreadable", version: 2 }), deps), true, "another reason");
    assert.equal(await recordVoiceContractFallback(ev({ row: connectorB }), deps), true, "another row");
    assert.equal(await recordVoiceContractFallback(ev({ row: storedVoiceRow("agent_config", { id: connectorA.id }) }), deps), true, "same id, another table");
    assert.equal(rows.length, 4);
  }

  // ── 3. Another process (memo empty): the store's own check still holds the day ──
  {
    resetFallbackMemo();
    const { rows, store } = memoryStore();
    assert.equal(await recordVoiceContractFallback(ev(), { now: () => T.morning, store }), true);
    resetFallbackMemo(); // a restart / another replica
    assert.equal(await recordVoiceContractFallback(ev(), { now: () => T.lateUtc, store }), false, "the store finds today's row");
    resetFallbackMemo();
    assert.equal(await recordVoiceContractFallback(ev(), { now: () => T.nextDay, store }), true, "midnight UTC starts a new day");
    assert.equal(rows.length, 2);
  }

  // ── 4. Never throws, never blocks: a failing store → false, the read unchanged ──
  {
    resetFallbackMemo();
    const broken: FallbackStore = {
      async recordOnce() {
        throw new Error("db down");
      },
    };
    assert.equal(await recordVoiceContractFallback(ev(), { now: () => T.morning, store: broken }), false);
    const throwingNow = { now: () => { throw new Error("clock"); }, store: broken };
    assert.equal(await recordVoiceContractFallback(ev(), throwingNow), false);
    // The read returns before the store answers (fire-and-forget).
    let release!: () => void;
    const slow: FallbackStore = { recordOnce: () => new Promise<boolean>((r) => (release = () => r(true))) };
    resetFallbackMemo();
    const restore = setVoiceContractFallbackSink((e) => void recordVoiceContractFallback(e, { now: () => T.morning, store: slow }));
    assert.deepEqual(readStoredVoice({ version: 3 }, "inbound_current", connectorA), { version: 0, v1: null, v2: null }, "the read answers at once");
    release();
    restore();
  }

  // ── 4b. Admin-only: hidden from a tenant's events list (lib/engine-visibility.ts) ──
  {
    const rows = [
      { event: VOICE_CONTRACT_FALLBACK_EVENT, metadata: {}, message: "m" },
      { event: "call_started", metadata: {}, message: "m" },
    ];
    assert.equal(isAdminOnlyEvent(VOICE_CONTRACT_FALLBACK_EVENT), true);
    assert.deepEqual(eventsForViewer(rows, false).map((r) => r.event), ["call_started"], "tenant");
    assert.deepEqual(eventsForViewer(rows, true).map((r) => r.event), [VOICE_CONTRACT_FALLBACK_EVENT, "call_started"], "admin");
  }

  // ── 5. A reader without a row id is keyed by its label ──
  assert.equal(fallbackDedupKey({ reason: "module_threw", version: 2, where: "engine_settings" }, "2026-12-07"), "unknown:engine_settings:module_threw:2026-12-07");

  console.log("ok: voice_contract_fallback at most once per (row, reason) per UTC day; fire-and-forget");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

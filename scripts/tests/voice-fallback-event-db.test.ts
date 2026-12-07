// The live store of the voice_contract_fallback event (lib/voice/fallback-event.ts
// LIVE_FALLBACK_STORE: advisory lock + query + insert in one transaction)
// against a THROWAWAY Postgres. Run with:  bash scripts/voice-fallback-event-db.sh
// (skips without VOICE_FALLBACK_EVENT_TEST_DATABASE_URL; only a 127.0.0.1 /
// localhost URL is accepted; DATABASE_URL from the shell is never read).
// Mock data only. Fixed instants (the rows' created_at are the injected now).
// DB state it provokes: one mock user (fallback-user@example.test) and the
// voice_contract_fallback rows below, on the throwaway database only.

import assert from "node:assert/strict";

const url = process.env.VOICE_FALLBACK_EVENT_TEST_DATABASE_URL;
if (!url) {
  console.log("skip: voice-fallback-event-db (no VOICE_FALLBACK_EVENT_TEST_DATABASE_URL — see scripts/voice-fallback-event-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing to run against non-local database host ${host}`);
process.env.DATABASE_URL = url;

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { LIVE_FALLBACK_STORE, recordVoiceContractFallback, resetFallbackMemo } = await import("../../lib/voice/fallback-event");
  const { storedVoiceRow } = await import("../../lib/voice/read");

  const USER = "00000000-0000-4000-8000-0000000000f1";
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES (${USER}, 'fallback-user@example.test', 'x', 'user', true)`);
  const row = storedVoiceRow("connector", { id: "00000000-0000-4000-8000-0000000000c1", userId: USER });
  const other = storedVoiceRow("connector", { id: "00000000-0000-4000-8000-0000000000c2", userId: USER });
  const e = { reason: "future_version" as const, version: 3, where: "connector_route", row };
  const deps = (iso: string) => ({ now: () => new Date(iso), store: LIVE_FALLBACK_STORE });
  const count = async () => {
    const r = (await db.execute(sql`SELECT metadata->>'dedupKey' AS k, user_id AS u, created_at AS c FROM events WHERE event = 'voice_contract_fallback' ORDER BY created_at, metadata->>'dedupKey'`)) as unknown as Array<{ k: string; u: string }>;
    return Array.isArray(r) ? r : (r as unknown as { rows: Array<{ k: string; u: string }> }).rows;
  };

  // Two reads the same UTC day (the second already the next day in Jerusalem), the memo cleared in between (another replica).
  assert.equal(await recordVoiceContractFallback(e, deps("2026-12-07T08:00:00.000Z")), true);
  resetFallbackMemo();
  assert.equal(await recordVoiceContractFallback(e, deps("2026-12-07T22:30:00.000Z")), false, "the same UTC day: the row exists");
  assert.equal((await count()).length, 1);

  // Ten concurrent calls from "ten processes" (each with an empty memo): one row.
  const at = "2026-12-08T00:00:00.000Z";
  const results = await Promise.all(
    Array.from({ length: 10 }, () => {
      resetFallbackMemo();
      return LIVE_FALLBACK_STORE.recordOnce({
        key: `connector:${row.id}:future_version:2026-12-08`,
        start: new Date(at),
        now: new Date(at),
        userId: USER,
        message: "A saved voice could not be read (future_version); the usual voice was used.",
        metadata: { dedupKey: `connector:${row.id}:future_version:2026-12-08`, day: "2026-12-08" },
      });
    }),
  );
  assert.equal(results.filter(Boolean).length, 1, "exactly one concurrent writer");
  assert.equal((await count()).length, 2, "the next UTC day: a second row");

  // Another reason, another row: their own.
  resetFallbackMemo();
  assert.equal(await recordVoiceContractFallback({ ...e, reason: "unreadable", version: 2 }, deps("2026-12-08T09:00:00.000Z")), true);
  assert.equal(await recordVoiceContractFallback({ ...e, row: other }, deps("2026-12-08T09:00:00.000Z")), true);
  const rows = await count();
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.u === USER), "the row's account (the user_id + event + created_at index)");
  // A row without an account: user_id NULL, deduped the same way.
  const anon = { reason: "module_threw" as const, version: 2, where: "engine_settings" };
  resetFallbackMemo();
  assert.equal(await recordVoiceContractFallback(anon, deps("2026-12-08T10:00:00.000Z")), true);
  resetFallbackMemo();
  assert.equal(await recordVoiceContractFallback(anon, deps("2026-12-08T11:00:00.000Z")), false);
  assert.equal((await count()).length, 5);
  console.log("ok: voice-fallback-event-db (one row per row × reason × UTC day, concurrent-safe)");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

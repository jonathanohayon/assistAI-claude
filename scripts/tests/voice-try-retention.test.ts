// #669: the try's record bound on the card (« au plus {days} jours »),
// VOICE_TRY_RECORD_MAX_DAYS (lib/voice-try/policy.ts), tied to the purge's
// REAL cadence (lib/voice-try/purge.ts runVoiceTryCleanup, its one-UTC-hour
// gate), with injected fakes: no DB, no network.
//   - RECORD_MAX_DAYS = HISTORY_DAYS + ceil(INTERVAL_HOURS / 24) = 31;
//   - 48 consecutive hourly runs from 2026-12-01T00:00:00Z: the history step
//     runs exactly twice, at most INTERVAL_HOURS apart, each in
//     VOICE_TRY_HISTORY_HOUR_UTC; the ledger step runs all 48 times.
// MUTANT (proved once locally, not kept): with the hour gate removed from
// runVoiceTryCleanup, the history step runs 48 times and check (i) is RED.
// Run with:  npx tsx scripts/tests/voice-try-retention.test.ts   (and under TZ=UTC)
import assert from "node:assert/strict";

import { runVoiceTryCleanup, VOICE_TRY_HISTORY_HOUR_UTC, type VoiceTryCleanupDeps } from "../../lib/voice-try/purge";
import { VOICE_TRY_HISTORY_DAYS, VOICE_TRY_HISTORY_INTERVAL_HOURS, VOICE_TRY_RECORD_MAX_DAYS } from "../../lib/voice-try/policy";

const HOUR = 3_600_000;

async function main() {
  assert.equal(VOICE_TRY_RECORD_MAX_DAYS, 31, "the card's bound");
  assert.equal(VOICE_TRY_RECORD_MAX_DAYS, VOICE_TRY_HISTORY_DAYS + Math.ceil(VOICE_TRY_HISTORY_INTERVAL_HOURS / 24), "the window + one run interval");
  console.log("  ✓ RECORD_MAX_DAYS = HISTORY_DAYS + ceil(INTERVAL_HOURS / 24) = 31");

  const history: Date[] = [];
  const ledgers: Date[] = [];
  const deps: VoiceTryCleanupDeps = {
    history: async (now) => (history.push(now), { calls: 0, events: 0 }),
    ledgers: async (now) => (ledgers.push(now), 0),
    report: async () => {
      throw new Error("no step should fail");
    },
  };
  const start = Date.UTC(2026, 11, 1, 0, 0, 0);
  for (let i = 0; i < 48; i++) await runVoiceTryCleanup(new Date(start + i * HOUR), deps);
  assert.equal(history.length, 2, "(i) the history step ran exactly twice in 48 hourly runs");
  for (let i = 1; i < history.length; i++) {
    assert.ok(history[i].getTime() - history[i - 1].getTime() <= VOICE_TRY_HISTORY_INTERVAL_HOURS * HOUR, "(ii) consecutive history runs at most INTERVAL_HOURS apart");
  }
  for (const h of history) assert.equal(h.getUTCHours(), VOICE_TRY_HISTORY_HOUR_UTC, "(iii) each in the gate's UTC hour");
  assert.equal(ledgers.length, 48, "(iv) the ledger step ran every time");
  console.log("  ✓ the real gate's cadence: history 2× in 48 h, ≤ 24 h apart, in its UTC hour; ledgers 48×");
  console.log("voice-try-retention: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

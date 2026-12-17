// #689: trial-cleanup's summary (the cron's JSON answer, its log line) always
// carries the vox try's two step counts: tryRowsPurged (the history step's
// calls + events) and ledgerPruned (the limiter ledgers' entries). A count is
// a number only when its step ran: outside the one UTC history hour the
// history is "skipped", a failed step is "failed" (never a faked 0). Counts
// only, no id. The WHOLE answer is compared (elapsedMs aside), not a substring.
// lib/db is the fake database (every query resolves to []); the steps are
// injected (runVoiceTryCleanup's deps), so no Postgres; the network is off.
// Mock data only.
// Run with:  npx tsx scripts/tests/cleanup-log-counts.test.ts
import Module from "node:module";
import { join } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const SWAP: Record<string, string> = { [join(ROOT, "lib/db/index.ts")]: join(ROOT, "scripts/tests/helpers/fake-db.ts") };
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveFile = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const file = resolveFile.call(this, req, ...rest);
  return SWAP[file] ?? file;
};
for (const k of Object.keys(process.env)) {
  if (/^(TWILIO|OPENAI|RESEND|WHATSAPP|DATABASE|ADMIN_ALERT|TRIAL_END_EMAIL)/.test(k)) delete process.env[k];
}
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

import assert from "node:assert/strict";

import { NextRequest } from "next/server";

import type { VoiceTryCleanupDeps } from "../../lib/voice-try/purge";

async function main() {
  process.env.INTERNAL_SECRET = "mock-internal-secret";
  const fake = await import("./helpers/fake-db");
  const purge = await import("../../lib/voice-try/purge");
  const { GET } = await import("../../app/api/cron/trial-cleanup/route");
  // #708: the orphan-events step is pinned (its own hour gate reads the real clock); its line is tested in orphan-events-scrub.test.ts.
  const orphan = await import("../../lib/events/orphan-scrub-run");
  orphan.orphanEventsScrubHook.run = async () => ({ state: "skipped" });

  // The cron at a given instant, with the try's steps injected.
  const runAt = async (iso: string, steps: Pick<VoiceTryCleanupDeps, "history" | "ledgers">) => {
    purge.voiceTryCleanupHook.run = () => purge.runVoiceTryCleanup(new Date(iso), { ...purge.VOICE_TRY_CLEANUP_DEPS, ...steps });
    fake.resetFakeDbOps();
    const res = await GET(new NextRequest("http://localhost/api/cron/trial-cleanup", { headers: { "x-internal-secret": "mock-internal-secret" } }));
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(typeof body.elapsedMs, "number");
    const { elapsedMs: _elapsed, ...shape } = body;
    void _elapsed;
    const failures = fake
      .fakeDbOps()
      .filter((o) => o.kind === "insert" && o.table === "events")
      .map((o) => o.values as { event: string; metadata: unknown; userId?: unknown })
      .filter((e) => e.event === "voice_try_purge_failed");
    return { shape, failures };
  };
  // The answer with nothing else to do (every trial phase finds no row), plus the given try fields.
  const base = { ok: true, warnedCount: 0, pausedCount: 0, numbersReleasedCount: 0, warned: [], paused: [], released: [], orphanEvents: "orphan events: skipped", unresolvedNumberReleases: { claims: 0, legacy: 0 } };
  const expected = (extra: Record<string, unknown>) => ({ ...base, ...extra });
  const hourOf = (h: number) => `2026-12-15T${String(h).padStart(2, "0")}:10:00.000Z`;
  const AT_HISTORY = hourOf(purge.VOICE_TRY_HISTORY_HOUR_UTC);
  const OTHER_HOUR = hourOf((purge.VOICE_TRY_HISTORY_HOUR_UTC + 7) % 24);
  const show = (label: string, o: unknown) => console.log(`    ${label}: ${JSON.stringify(o)}`);
  // The line's rule, compared on the WHOLE object.
  const checkLine = (got: Record<string, unknown>, want: Record<string, unknown>) => assert.deepEqual(got, want);

  // 1. At the history hour: both counts (3 calls + 2 events = 5 rows; 4 ledger entries).
  let historyCalls = 0;
  const at = await runAt(AT_HISTORY, {
    history: async () => {
      historyCalls++;
      return { calls: 3, events: 2 };
    },
    ledgers: async () => 4,
  });
  show("before (#678, history hour)", expected({ voiceTry: { calls: 3, events: 2, ledgerEntries: 4, failed: 0 } }));
  show("after  (#689, history hour)", at.shape);
  checkLine(at.shape, expected({ tryRowsPurged: 5, ledgerPruned: 4, voiceTry: { calls: 3, events: 2, ledgerEntries: 4, failed: 0 } }));
  assert.equal(historyCalls, 1, "presence control: the history step ran at its hour");
  assert.deepEqual(at.failures, []);
  console.log("  ok - the history hour: tryRowsPurged = calls + events, ledgerPruned = the ledger count");

  // 2. Another hour: the history step did not run → "skipped", not 0; the ledger count is there (0 when none).
  historyCalls = 0;
  const other = await runAt(OTHER_HOUR, {
    history: async () => {
      historyCalls++;
      return { calls: 9, events: 9 };
    },
    ledgers: async () => 0,
  });
  show("before (#678, another hour)", base);
  show("after  (#689, another hour)", other.shape);
  checkLine(other.shape, expected({ tryRowsPurged: "skipped", ledgerPruned: 0 }));
  assert.equal(historyCalls, 0, "the history step did not run outside its hour");
  console.log("  ok - another hour: tryRowsPurged \"skipped\" (never a faked 0), ledgerPruned 0 present");

  // 3. A failing step: its voice_try_purge_failed event unchanged (step + error class), the summary still printed.
  const ko = await runAt(AT_HISTORY, {
    history: async () => Promise.reject(new RangeError("planted")),
    ledgers: async () => 2,
  });
  show("after  (#689, history failed)", ko.shape);
  checkLine(ko.shape, expected({ tryRowsPurged: "failed", ledgerPruned: 2, voiceTry: { calls: 0, events: 0, ledgerEntries: 2, failed: 1 } }));
  assert.equal(ko.failures.length, 1);
  assert.deepEqual(ko.failures[0].metadata, { step: "history", errorClass: "RangeError" });
  assert.ok(!ko.failures[0].userId, "no account on the event");
  const koLedger = await runAt(OTHER_HOUR, { history: async () => ({ calls: 0, events: 0 }), ledgers: async () => Promise.reject(new TypeError("planted")) });
  checkLine(koLedger.shape, expected({ tryRowsPurged: "skipped", ledgerPruned: "failed", voiceTry: { calls: 0, events: 0, ledgerEntries: 0, failed: 1 } }));
  assert.deepEqual(koLedger.failures.map((e) => e.metadata), [{ step: "ledgers", errorClass: "TypeError" }]);
  console.log("  ok - a failing step: \"failed\" in the summary, its voice_try_purge_failed unchanged, the answer still 200");

  // 4. Counts only: no id, no other key in the two fields.
  for (const s of [at.shape, other.shape, ko.shape]) {
    for (const k of ["tryRowsPurged", "ledgerPruned"]) assert.ok(typeof s[k] === "number" || s[k] === "skipped" || s[k] === "failed", `${k}: a count or a state`);
  }

  // 5. Mutants: a count dropped, or a skipped history faked as 0: the whole-object check is RED.
  const { tryRowsPurged: _dropped, ...withoutTry } = at.shape;
  void _dropped;
  assert.throws(() => checkLine(withoutTry, expected({ tryRowsPurged: 5, ledgerPruned: 4, voiceTry: { calls: 3, events: 2, ledgerEntries: 4, failed: 0 } })), "mutant: tryRowsPurged dropped is RED");
  const { ledgerPruned: _droppedL, ...withoutLedger } = other.shape;
  void _droppedL;
  assert.throws(() => checkLine(withoutLedger, expected({ tryRowsPurged: "skipped", ledgerPruned: 0 })), "mutant: ledgerPruned dropped is RED");
  assert.throws(() => checkLine({ ...other.shape, tryRowsPurged: 0 }, expected({ tryRowsPurged: "skipped", ledgerPruned: 0 })), "mutant: a skipped history faked as 0 is RED");
  // The real summary function, mutated: the history count dropped.
  const mutant = (r: Parameters<typeof purge.voiceTrySummary>[0]) => ({ ledgerPruned: purge.voiceTrySummary(r).ledgerPruned });
  const r = { calls: 3, events: 2, ledgerEntries: 4, failed: 0, history: "ran", ledgers: "ran" } as const;
  assert.deepEqual(purge.voiceTrySummary(r), { tryRowsPurged: 5, ledgerPruned: 4 });
  assert.throws(() => assert.deepEqual(mutant(r), { tryRowsPurged: 5, ledgerPruned: 4 }), "mutant summary: RED");
  console.log("  ok - mutants: a dropped count (either field), a faked 0, a summary without the history count: each RED");
  console.log("cleanup-log-counts: 5 ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

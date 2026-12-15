// The HOURLY trial-cleanup cron (app/api/cron/trial-cleanup/route.ts) never
// fails because of the vox try's cleanup (#669 / #678): with the try's
// cleanup THROWING, the route still runs its other phases and answers 200,
// and one voice_try_purge_failed event (step + error class only) is written.
// lib/db is swapped for the fake database (scripts/tests/helpers/fake-db.ts:
// every query resolves to [] and is recorded); the network is off. Mock data only.
// Run with:  npx tsx scripts/tests/voice-try-cleanup-route.test.ts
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

async function main() {
  process.env.INTERNAL_SECRET = "mock-internal-secret";
  const fake = await import("./helpers/fake-db");
  const purge = await import("../../lib/voice-try/purge");
  const { GET } = await import("../../app/api/cron/trial-cleanup/route");
  const run = async () => {
    fake.resetFakeDbOps();
    const res = await GET(new NextRequest("http://localhost/api/cron/trial-cleanup", { headers: { "x-internal-secret": "mock-internal-secret" } }));
    return { status: res.status, body: (await res.json()) as Record<string, unknown>, ops: [...fake.fakeDbOps()] };
  };
  const userSelects = (ops: { kind: string; table: string | null }[]) => ops.filter((o) => o.kind === "select" && o.table === "users").length;
  const purgeEvents = (ops: { kind: string; table: string | null; values?: unknown }[]) =>
    ops.filter((o) => o.kind === "insert" && o.table === "events").map((o) => o.values as { event: string; metadata: Record<string, unknown>; userId?: unknown });

  // Presence control: a passing cleanup is called, no failure event.
  let called = 0;
  purge.voiceTryCleanupHook.run = async () => {
    called++;
    return { calls: 0, events: 0, ledgerEntries: 0, failed: 0, history: "skipped", ledgers: "ran" };
  };
  const ok = await run();
  assert.equal(ok.status, 200);
  assert.equal(called, 1, "the cron runs the try's cleanup");
  assert.ok(userSelects(ok.ops) >= 4, "the trial phases ran (their user selections)");
  assert.equal(purgeEvents(ok.ops).filter((e) => e.event === "voice_try_purge_failed").length, 0);
  assert.ok(!("voiceTry" in ok.body), "nothing done → the response is the previous one");
  console.log("  ok - presence: the cleanup runs inside the cron, 200, no failure event");

  // The cleanup THROWS: the route still answers 200 after its other phases.
  purge.voiceTryCleanupHook.run = async () => {
    throw new RangeError("planted");
  };
  const ko = await run();
  assert.equal(ko.status, 200);
  assert.equal(ko.body.ok, true);
  assert.equal(userSelects(ko.ops), userSelects(ok.ops), "the other phases ran exactly as before");
  const failed = purgeEvents(ko.ops).filter((e) => e.event === "voice_try_purge_failed");
  assert.equal(failed.length, 1);
  assert.deepEqual(failed[0].metadata, { step: "run", errorClass: "RangeError" });
  assert.ok(!failed[0].userId, "no account on the event");
  assert.deepEqual(ko.body.voiceTry, { calls: 0, events: 0, ledgerEntries: 0, failed: 1 });
  console.log("  ok - an injected cleanup failure: the other phases still run, the route answers 200, one voice_try_purge_failed");

  // A real step failing (the database refuses the ledger read): reported, 200.
  purge.voiceTryCleanupHook.run = (now) => purge.runVoiceTryCleanup(now);
  fake.setFakeDb((op) => {
    if (op.kind === "execute") throw new Error("db down");
    return [];
  });
  const step = await run();
  assert.equal(step.status, 200);
  const stepFailed = purgeEvents(step.ops).filter((e) => e.event === "voice_try_purge_failed");
  assert.ok(stepFailed.some((e) => e.metadata.step === "ledgers"), JSON.stringify(stepFailed));
  console.log("  ok - a failing step (ledgers): reported, the route answers 200");
  console.log("voice-try-cleanup-route: 3 ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

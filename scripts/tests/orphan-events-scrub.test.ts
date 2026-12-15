// #708: the events left unscrubbed by accounts deleted before #706
// (lib/events/orphan-scrub.ts, the pure decision; lib/events/orphan-scrub-run.ts,
// the step trial-cleanup runs once a day).
//   1. The decision, in scope (user_id null, created before the cutoff):
//      - a TENANT event with a name / number → metadata scrubbed + message "";
//      - an ADMIN event with a personal key + a diagnostic message → the key
//        gone, the message KEPT;
//      - a SYSTEM event with nothing personal → unchanged (null);
//      - the same tenant row created AFTER the cutoff, or linked to an
//        account → out of scope (null);
//      - idempotent: a decided row, once applied, no longer changes.
//   2. The switch: exactly "on" writes; anything else counts only.
//   3. The summary line's exact strings.
//   4. The step through the route (fake DB): its hour only; a throw is
//      fail-open (200, other phases ran, one orphan_events_scrub_failed).
//   5. Mutants: (a) the cutoff dropped, (b) admin messages blanked too: RED.
// lib/db is the fake database for part 4 (no Postgres); network off. Mock data only.
// Run with:  npx tsx scripts/tests/orphan-events-scrub.test.ts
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
  if (/^(TWILIO|OPENAI|RESEND|WHATSAPP|DATABASE|ADMIN_ALERT|TRIAL_END_EMAIL|ORPHAN_EVENTS_SCRUB)/.test(k)) delete process.env[k];
}
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

import assert from "node:assert/strict";

import { NextRequest } from "next/server";

import { EVENT_CLASSES, eventClass } from "../../lib/event-classes";
import {
  decideOrphanEventScrub,
  ORPHAN_EVENTS_CUTOFF,
  ORPHAN_EVENTS_SCRUB_HOUR_UTC,
  orphanEventsSummary,
  parseOrphanEventsScrubSwitch,
  type OrphanEventChange,
  type OrphanEventRow,
} from "../../lib/events/orphan-scrub";

let groups = 0;
const ok = (m: string) => {
  groups++;
  console.log(`  ok - ${m}`);
};

const BEFORE = new Date(ORPHAN_EVENTS_CUTOFF.getTime() - 24 * 3600 * 1000);
const AFTER = new Date(ORPHAN_EVENTS_CUTOFF.getTime() + 60 * 1000);

const TENANT_EVENT = "client_added";
const ADMIN_EVENT = "agent_config_loaded";
assert.equal(eventClass(TENANT_EVENT), "tenant", "fixture: a tenant-class name");
assert.equal(eventClass(ADMIN_EVENT), "admin", "fixture: an admin-class name");

const tenantRow: OrphanEventRow = {
  userId: null,
  createdAt: BEFORE,
  eventName: TENANT_EVENT,
  message: "Client added: planted-name-8812 +15550001234",
  metadata: { callId: "c-1", name: "planted-name-8812", fromNumber: "+15550001234", costUsd: 0.25, numericLast4: 1234 },
};
const adminRow: OrphanEventRow = {
  userId: null,
  createdAt: BEFORE,
  eventName: ADMIN_EVENT,
  message: "config loaded in 120 ms (fallback: none)",
  metadata: { callId: "c-2", calledNumber: 15550009999, latencyMs: 120, ok: true },
};
const systemRow: OrphanEventRow = {
  userId: null,
  createdAt: BEFORE,
  eventName: "voice_try_purge_failed",
  message: "Voice try: the cleanup step failed",
  metadata: { step: "history", errorClass: "RangeError" },
};
// errorClass is a string under a key NOT in the keep list: the scrub drops it,
// so a truly "nothing personal" system row carries codes / numbers only.
const cleanSystemRow: OrphanEventRow = { ...systemRow, metadata: { mode: "count", code: "E1", count: 3, ok: false, latencies: [1, 2] } };

// The decision under test, swappable for the mutants.
type Decide = (r: OrphanEventRow) => OrphanEventChange | null;

function checkDecision(decide: Decide) {
  const t = decide(tenantRow);
  assert.ok(t, "tenant row changes");
  assert.equal(t.blankMessage, true, "tenant message blanked");
  assert.deepEqual(t.metadata, { callId: "c-1", costUsd: 0.25 }, "tenant metadata scrubbed (name, number, numeric last4 gone)");

  const a = decide(adminRow);
  assert.ok(a, "admin row with a personal key changes");
  assert.equal(a.blankMessage, false, "admin diagnostic message KEPT");
  assert.deepEqual(a.metadata, { callId: "c-2", latencyMs: 120, ok: true }, "admin: the personal key gone, the rest kept");

  assert.equal(decide(cleanSystemRow), null, "system row with nothing personal: unchanged");
  // An admin/system row whose only change would be its message: unchanged (messages kept).
  assert.equal(decide({ ...cleanSystemRow, eventName: ADMIN_EVENT, message: "diagnostic text" }), null, "admin row: message alone never a change");

  assert.equal(decide({ ...tenantRow, createdAt: AFTER }), null, "created after the cutoff: out of scope");
  assert.equal(decide({ ...tenantRow, createdAt: ORPHAN_EVENTS_CUTOFF }), null, "created AT the cutoff: out of scope");
  assert.equal(decide({ ...tenantRow, userId: "00000000-0000-4000-8000-00000000000a" }), null, "a live account's event: out of scope");
}

// ── 1. the decision ────────────────────────────────────────────────────────
checkDecision(decideOrphanEventScrub);
// The system row with errorClass (a string under a non-keep key) DOES change: presence control of the sensor.
const sys = decideOrphanEventScrub(systemRow);
assert.ok(sys && sys.blankMessage === false && sys.metadata && !("errorClass" in sys.metadata), "presence: a string under a non-keep key is seen");
// Idempotent: the decided row, applied, no longer changes.
for (const r of [tenantRow, adminRow, systemRow]) {
  const c = decideOrphanEventScrub(r)!;
  const applied = { ...r, message: c.blankMessage ? "" : r.message, metadata: c.metadata ?? r.metadata };
  assert.equal(decideOrphanEventScrub(applied), null, `${r.eventName}: a second pass changes nothing`);
}
// A tenant row already blanked with clean metadata: unchanged.
assert.equal(decideOrphanEventScrub({ ...tenantRow, message: "", metadata: { callId: "c-1" } }), null);
// Every tenant name blanks, every admin name keeps (whole table).
for (const [name, cls] of Object.entries(EVENT_CLASSES)) {
  const c = decideOrphanEventScrub({ ...cleanSystemRow, eventName: name, message: "x" });
  assert.equal(c?.blankMessage ?? false, cls === "tenant", `${name}: message blanked iff tenant`);
}
assert.equal(decideOrphanEventScrub({ ...cleanSystemRow, eventName: "some_future_event", message: "x" }), null, "an unknown name keeps its message");
ok("decision: tenant scrubbed + message \"\", admin keys gone + message kept, system unchanged, after-cutoff / linked out of scope, idempotent");

// ── 2. the switch ──────────────────────────────────────────────────────────
assert.equal(parseOrphanEventsScrubSwitch("on"), "on");
for (const v of [undefined, null, "", "ON", " on", "on ", "true", "1", "off", "count"]) assert.equal(parseOrphanEventsScrubSwitch(v), "count", `${JSON.stringify(v)} → count-only`);
ok("switch: exactly \"on\" writes; unset / anything else counts only");

// ── 3. the summary line ────────────────────────────────────────────────────
assert.equal(orphanEventsSummary({ state: "counted", examined: 5000, wouldChange: 812 }), "orphan events to scrub: 5000 (would change 812)");
assert.equal(orphanEventsSummary({ state: "scrubbed", changed: 812, remaining: 3 }), "orphan events scrubbed: 812 (remaining: 3)");
assert.equal(orphanEventsSummary({ state: "skipped" }), "orphan events: skipped");
assert.equal(orphanEventsSummary({ state: "failed" }), "orphan events: failed");
ok("summary: the exact strings in both modes, skipped, failed");

// ── 5. mutants ─────────────────────────────────────────────────────────────
// (a) the cutoff dropped: every user-less row is in scope.
const noCutoff: Decide = (r) => decideOrphanEventScrub({ ...r, createdAt: r.createdAt.getTime() >= ORPHAN_EVENTS_CUTOFF.getTime() ? BEFORE : r.createdAt });
assert.throws(() => checkDecision(noCutoff), /out of scope/, "mutant (a) cutoff dropped: RED");
// (b) admin messages blanked too.
const blankAll: Decide = (r) => {
  const c = decideOrphanEventScrub(r);
  if (!c) return r.userId === null && r.createdAt < ORPHAN_EVENTS_CUTOFF && r.message !== "" ? { blankMessage: true, metadata: null } : null;
  return { ...c, blankMessage: r.message !== "" };
};
assert.throws(() => checkDecision(blankAll), /message KEPT/, "mutant (b) admin messages blanked: RED");
ok("mutants: (a) cutoff dropped, (b) admin messages blanked: each RED");

// ── 4. through the route (fake DB) ─────────────────────────────────────────
async function routePart() {
  process.env.INTERNAL_SECRET = "mock-internal-secret";
  const fake = await import("./helpers/fake-db");
  const purge = await import("../../lib/voice-try/purge");
  const orphan = await import("../../lib/events/orphan-scrub-run");
  const { GET } = await import("../../app/api/cron/trial-cleanup/route");
  purge.voiceTryCleanupHook.run = async () => ({ calls: 0, events: 0, ledgerEntries: 0, failed: 0, history: "skipped", ledgers: "ran" });
  const defaultRun = orphan.orphanEventsScrubHook.run;
  const call = async () => {
    fake.resetFakeDbOps();
    const res = await GET(new NextRequest("http://localhost/api/cron/trial-cleanup", { headers: { "x-internal-secret": "mock-internal-secret" } }));
    const ops = [...fake.fakeDbOps()];
    return {
      status: res.status,
      body: (await res.json()) as Record<string, unknown>,
      ops,
      failures: ops.filter((o) => o.kind === "insert" && o.table === "events").map((o) => o.values as { event: string; metadata: unknown; userId?: unknown }).filter((e) => e.event === "orphan_events_scrub_failed"),
    };
  };
  const userSelects = (ops: { kind: string; table: string | null }[]) => ops.filter((o) => o.kind === "select" && o.table === "users").length;
  const at = (h: number) => new Date(`2026-12-16T${String(h).padStart(2, "0")}:10:00.000Z`);

  // The default hook: its hour → a count-only run (switch unset; fake DB: no row) and NO write.
  const inHour = await defaultRun(at(ORPHAN_EVENTS_SCRUB_HOUR_UTC));
  assert.deepEqual(inHour, { state: "counted", examined: 0, wouldChange: 0 });
  assert.ok(fake.fakeDbOps().some((o) => o.kind === "select" && o.table === "events"), "presence: the count run read events");
  assert.ok(!fake.fakeDbOps().some((o) => o.kind === "update" || o.kind === "execute" || o.kind === "delete"), "count-only writes nothing");
  fake.resetFakeDbOps();
  assert.deepEqual(await defaultRun(at((ORPHAN_EVENTS_SCRUB_HOUR_UTC + 7) % 24)), { state: "skipped" });
  assert.equal(fake.fakeDbOps().length, 0, "another hour: no query at all");

  // Presence: a passing step's line is in the answer, no failure event.
  orphan.orphanEventsScrubHook.run = async () => ({ state: "counted", examined: 7, wouldChange: 2 });
  const good = await call();
  assert.equal(good.status, 200);
  assert.equal(good.body.orphanEvents, "orphan events to scrub: 7 (would change 2)");
  assert.equal(good.failures.length, 0);

  // The step THROWS: 200, the other phases ran as before, one admin event, "failed".
  orphan.orphanEventsScrubHook.run = async () => {
    throw new RangeError("planted");
  };
  const ko = await call();
  assert.equal(ko.status, 200);
  assert.equal(ko.body.ok, true);
  assert.equal(userSelects(ko.ops), userSelects(good.ops), "the other phases ran exactly as before");
  assert.equal(ko.body.orphanEvents, "orphan events: failed");
  assert.equal(ko.failures.length, 1);
  assert.deepEqual(ko.failures[0].metadata, { mode: "count", errorClass: "RangeError" });
  assert.ok(!ko.failures[0].userId, "no account on the event");
  assert.equal(eventClass("orphan_events_scrub_failed"), "admin", "the failure event is admin-only");
  ok("route: its hour only, count-only writes nothing, a throw is fail-open (200, one admin orphan_events_scrub_failed, \"failed\")");
}

routePart()
  .then(() => {
    console.log(`orphan-events-scrub: all assertions passed (${groups} groups)`);
    process.exit(0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

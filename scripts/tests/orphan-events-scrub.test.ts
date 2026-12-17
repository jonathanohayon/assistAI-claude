// #708: the events left unscrubbed by accounts deleted before #706
// (lib/events/orphan-scrub.ts, the pure decision; lib/events/orphan-scrub-run.ts,
// the step trial-cleanup runs once a day).
//   1. The decision, in scope (user_id null, created before the cutoff):
//      - a TENANT event with a name / number → metadata scrubbed + message "";
//      - an ADMIN event with a personal key + a diagnostic message → the key
//        gone, the message KEPT;
//      - an UNCLASSIFIED name with a personal message → message "" +
//        metadata scrubbed, flagged unclassified (U); a known admin name is not;
//      - a SYSTEM event with nothing personal → unchanged (null);
//      - the same tenant row created AFTER the cutoff, or linked to an
//        account → out of scope (null);
//      - idempotent: a decided row, once applied, no longer changes.
//   2. The switch: exactly "on" writes; anything else counts only.
//   3. The summary line's exact strings: the TOTAL of in-scope candidates
//      (not the capped sample N), "examined N = the cap" only when the sample
//      was cut, ceil(total / cap) daily passes, the unclassified NAMES
//      (sanitized, distinct, sorted, 20 then "(+k more)"); mutant: N reported
//      as the total → RED.
//   4. The step through the route (fake DB): its hour only; a throw is
//      fail-open (200, other phases ran, one orphan_events_scrub_failed).
//   5. Mutants: (a) the cutoff dropped, (b) admin messages blanked too,
//      (c) unclassified messages kept: RED.
//   6. The SQL lists (ORPHAN_MESSAGE_KEPT_LISTS) say the same as the decision
//      for every table name, the prefix families and unknown names.
//   7. The four RETIRED names prod's first count met unclassified
//      (contact_added, signup_cancelled: tenant; reasoning_effort_*: tenant, by « if unsure, blank »):
//      each classified, its sample row's decision; a planted unknown name
//      is still unclassified (presence control).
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

import { ADMIN_EVENT_PREFIXES, EVENT_CLASSES, eventClass, isClassifiedEventName, WORKER_EVENT_UNCLASSIFIED } from "../../lib/event-classes";
import { isAuditEvent } from "../../lib/events/audit-events";
import {
  decideOrphanEventScrub,
  ORPHAN_EVENTS_CUTOFF,
  ORPHAN_EVENTS_SCRUB_HOUR_UTC,
  ORPHAN_MESSAGE_KEPT_LISTS,
  orphanMessageKept,
  orphanMessageKeptByLists,
  orphanEventsSummary,
  orphanScrubPasses,
  ORPHAN_EVENTS_SCRUB_CAP,
  type OrphanEventsScrubResult,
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
const UNCLASSIFIED_EVENT = "some_future_event";
assert.equal(isClassifiedEventName(UNCLASSIFIED_EVENT), false, "fixture: an unclassified name");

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
const unclassifiedRow: OrphanEventRow = {
  userId: null,
  createdAt: BEFORE,
  eventName: UNCLASSIFIED_EVENT,
  message: "Worker said: planted-name-8812 +15550001234",
  metadata: { callId: "c-9", callerName: "planted-name-8812", n: 1 },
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

  assert.equal(a.unclassified, false, "a known admin name is not counted in U");

  const u = decide(unclassifiedRow);
  assert.ok(u, "unclassified row changes");
  assert.equal(u.blankMessage, true, "unclassified message blanked");
  assert.deepEqual(u.metadata, { callId: "c-9", n: 1 }, "unclassified metadata scrubbed");
  assert.equal(u.unclassified, true, "unclassified row counted in U");
  assert.equal(t.unclassified, false, "a tenant name is not counted in U");

  assert.equal(decide(cleanSystemRow), null, "system row with nothing personal: unchanged");
  // An admin/system row whose only change would be its message: unchanged (messages kept).
  assert.equal(decide({ ...cleanSystemRow, eventName: ADMIN_EVENT, message: "diagnostic text" }), null, "admin row: message alone never a change");

  assert.equal(decide({ ...tenantRow, createdAt: AFTER }), null, "created after the cutoff: out of scope");
  assert.equal(decide({ ...tenantRow, createdAt: ORPHAN_EVENTS_CUTOFF }), null, "created AT the cutoff: out of scope");
  assert.equal(decide({ ...tenantRow, createdAt: new Date(ORPHAN_EVENTS_CUTOFF.getTime() + 1) }), null, "created 1 ms after the cutoff: out of scope");
  assert.ok(decide({ ...tenantRow, createdAt: new Date(ORPHAN_EVENTS_CUTOFF.getTime() - 1) }), "created 1 ms before the cutoff: in scope");
  assert.equal(decide({ ...tenantRow, userId: "00000000-0000-4000-8000-00000000000a" }), null, "a live account's event: out of scope");
}

// ── 1. the decision ────────────────────────────────────────────────────────
assert.equal(ORPHAN_EVENTS_CUTOFF.toISOString(), "2026-12-15T04:14:00.000Z", "the cutoff: the #706 deploy, read by the VP");
checkDecision(decideOrphanEventScrub);
// The system row with errorClass (a string under a non-keep key) DOES change: presence control of the sensor.
const sys = decideOrphanEventScrub(systemRow);
assert.ok(sys && sys.blankMessage === false && sys.metadata && !("errorClass" in sys.metadata), "presence: a string under a non-keep key is seen");
// Idempotent: the decided row, applied, no longer changes.
for (const r of [tenantRow, adminRow, systemRow, unclassifiedRow]) {
  const c = decideOrphanEventScrub(r)!;
  const applied = { ...r, message: c.blankMessage ? "" : r.message, metadata: c.metadata ?? r.metadata };
  assert.equal(decideOrphanEventScrub(applied), null, `${r.eventName}: a second pass changes nothing`);
}
// A tenant row already blanked with clean metadata: unchanged.
assert.equal(decideOrphanEventScrub({ ...tenantRow, message: "", metadata: { callId: "c-1" } }), null);
// Whole table: a tenant name blanks, a classified admin name keeps; the intake wrapper counts as unclassified.
// AUDIT names (lib/events/audit-events.ts) follow their own keep spec instead: scripts/tests/audit-events.test.ts.
for (const [name, cls] of Object.entries(EVENT_CLASSES)) {
  if (isAuditEvent(name)) continue;
  const c = decideOrphanEventScrub({ ...cleanSystemRow, eventName: name, message: "x" });
  const unclassified = name === WORKER_EVENT_UNCLASSIFIED;
  assert.equal(c?.blankMessage ?? false, cls === "tenant" || unclassified, `${name}: message blanked iff tenant or unclassified`);
  assert.equal(c?.unclassified ?? false, unclassified, `${name}: U iff unclassified`);
}
assert.equal(isClassifiedEventName(WORKER_EVENT_UNCLASSIFIED), false, "the intake wrapper is unclassified");
// An admin prefix family (not in the table) is a classified admin name: message kept.
for (const p of ADMIN_EVENT_PREFIXES) assert.equal(decideOrphanEventScrub({ ...cleanSystemRow, eventName: `${p}x_future`, message: "x" }), null, `${p}*: message kept`);
const unk = decideOrphanEventScrub({ ...cleanSystemRow, eventName: UNCLASSIFIED_EVENT, message: "x" });
assert.ok(unk && unk.blankMessage && unk.metadata === null && unk.unclassified, "an unknown name with clean metadata: message alone is a change");
ok("decision: tenant + unclassified scrubbed + message \"\" (U = unclassified only), admin keys gone + message kept, system unchanged, after-cutoff / linked out of scope, idempotent");

// ── 7. the four RETIRED names prod's first count met unclassified ──────────
// Each row is shaped like what the name carried WHEN it was logged (git
// history, lib/event-classes.ts comments), mock data only.
{
  const retired: Array<{ row: OrphanEventRow; cls: "tenant" | "admin"; blank: boolean; metadata: Record<string, unknown> | null }> = [
    {
      // app/api/sheets/contact/route.ts @7936fdbb: the caller's name, phone, e-mail, notes.
      row: { userId: null, createdAt: BEFORE, eventName: "contact_added", message: "Contact ajouté : planted-name-8812 · +15550001234", metadata: { name: "planted-name-8812", phone: "+15550001234", email: "planted@example.com", notes: "planted note" } },
      cls: "tenant",
      blank: true,
      metadata: {},
    },
    {
      // app/api/auth/cancel-signup/route.ts @30bf2a28: the e-mail in clear (before a160bb95).
      row: { userId: null, createdAt: BEFORE, eventName: "signup_cancelled", message: "Signup annulé par planted@example.com avant vérification — compte supprimé", metadata: { email: "planted@example.com" } },
      cls: "tenant",
      blank: true,
      metadata: {},
    },
    {
      // worker agent.ts @ba07fac: fixed param-path labels.
      row: { userId: null, createdAt: BEFORE, eventName: "reasoning_effort_exhausted", message: "Toutes les variantes (4) ont été rejetées par OpenAI Realtime", metadata: { variants: ["session.reasoning_effort", "session.reasoning.effort"] } },
      cls: "tenant",
      blank: true,
      metadata: {},
    },
    {
      // worker agent.ts @ba07fac: a fixed label + the supplier's error text about our session.update.
      row: { userId: null, createdAt: BEFORE, eventName: "reasoning_effort_rejected", message: "session.reasoning_effort rejeté : Unknown parameter: 'session.reasoning_effort'.", metadata: { variant: "session.reasoning_effort", param: "session.reasoning_effort", error: "Unknown parameter" } },
      cls: "tenant",
      blank: true,
      metadata: {},
    },
  ];
  for (const { row, cls, blank, metadata } of retired) {
    assert.equal(isClassifiedEventName(row.eventName), true, `${row.eventName}: classified`);
    assert.equal(eventClass(row.eventName), cls, `${row.eventName}: ${cls}`);
    const c = decideOrphanEventScrub(row);
    assert.ok(c, `${row.eventName}: the row changes`);
    assert.equal(c.unclassified, false, `${row.eventName}: no longer counted in U`);
    assert.equal(c.blankMessage, blank, `${row.eventName}: message ${blank ? "blanked" : "kept"}`);
    assert.deepEqual(c.metadata, metadata, `${row.eventName}: metadata scrubbed to ${JSON.stringify(metadata)}`);
    assert.equal(orphanMessageKeptByLists(row.eventName), !blank, `${row.eventName}: the SQL lists agree`);
  }
  // The later signup_cancelled shape (a160bb95 → 4357d7e2): the user id in the message, an e-mail hash.
  const later = decideOrphanEventScrub({ userId: null, createdAt: BEFORE, eventName: "signup_cancelled", message: "Signup annulé par 00000000-0000-4000-8000-00000000000b avant vérification — compte supprimé", metadata: { emailHash: "0123456789ab" } });
  assert.ok(later && later.blankMessage && isDeepEqualEmpty(later.metadata), "signup_cancelled (later shape): message blanked, emailHash dropped");
  // Presence control: a planted unknown name is STILL unclassified (blanked + counted in U).
  const planted = decideOrphanEventScrub({ userId: null, createdAt: BEFORE, eventName: "planted_unknown_event_7731", message: "planted-name-8812", metadata: {} });
  assert.ok(planted && planted.unclassified && planted.blankMessage, "presence: an unknown name is still unclassified");
  // The summary over the four: unclassified 0.
  const fourChanges = retired.map(({ row }) => decideOrphanEventScrub(row)!);
  const u = fourChanges.filter((c) => c.unclassified).length;
  assert.equal(
    orphanEventsSummary({ state: "counted", examined: 4, wouldChange: fourChanges.length, unclassified: u, total: 4, unclassifiedNames: [] }),
    "orphan events to scrub: 4 in scope (would change 4, of which unclassified: 0; ~1 daily pass at 5000/run)",
  );
  ok("retired names: contact_added + signup_cancelled tenant (message \"\", metadata {}), reasoning_effort_* tenant too (message blanked, metadata {}: « if unsure, blank »); a planted unknown name still unclassified");
}
function isDeepEqualEmpty(m: Record<string, unknown> | null): boolean {
  return !!m && Object.keys(m).length === 0;
}

// ── 6. the SQL lists ≡ the decision ────────────────────────────────────────
const probe = [...Object.keys(EVENT_CLASSES), ...ADMIN_EVENT_PREFIXES.map((p) => `${p}x_future`), UNCLASSIFIED_EVENT, "", "realtime_providerX"];
for (const n of probe) assert.equal(orphanMessageKeptByLists(n), orphanMessageKept(n), `${n}: SQL lists ≡ decision`);
assert.ok(!ORPHAN_MESSAGE_KEPT_LISTS.keptTableNames.includes(WORKER_EVENT_UNCLASSIFIED), "the wrapper is not a kept name");
// Presence control: a hand-trimmed list (one admin name dropped) is caught.
const trimmed = { ...ORPHAN_MESSAGE_KEPT_LISTS, keptTableNames: ORPHAN_MESSAGE_KEPT_LISTS.keptTableNames.filter((n) => n !== ADMIN_EVENT) };
assert.notEqual(orphanMessageKeptByLists(ADMIN_EVENT, trimmed), orphanMessageKept(ADMIN_EVENT), "sensor: a drifted list differs");
ok(`SQL lists ≡ decision on ${probe.length} names (table, prefix families, unknown, wrapper)`);

// ── 2. the switch ──────────────────────────────────────────────────────────
assert.equal(parseOrphanEventsScrubSwitch("on"), "on");
for (const v of [undefined, null, "", "ON", " on", "on ", "true", "1", "off", "count"]) assert.equal(parseOrphanEventsScrubSwitch(v), "count", `${JSON.stringify(v)} → count-only`);
ok("switch: exactly \"on\" writes; unset / anything else counts only");

// ── 3. the summary line ────────────────────────────────────────────────────
assert.equal(ORPHAN_EVENTS_SCRUB_CAP, 5000);
type Line = (r: OrphanEventsScrubResult) => string;
const UNC = ["worker_event_unclassified", "some_future_event", "worker_event_unclassified"];
function checkLines(line: Line) {
  // total > cap (prod's first line had N = the cap): the total, the sample note, the passes, the names.
  assert.equal(
    line({ state: "counted", examined: 5000, wouldChange: 4726, unclassified: 5, total: 12345, unclassifiedNames: UNC }),
    "orphan events to scrub: 12345 in scope (examined 5000 = the cap, would change 4726 of them, of which unclassified: 5 [some_future_event, worker_event_unclassified]; ~3 daily passes at 5000/run)",
    "total > cap",
  );
  // total <= cap and the sample not cut: no "examined" wording.
  assert.equal(
    line({ state: "counted", examined: 812, wouldChange: 700, unclassified: 0, total: 700, unclassifiedNames: [] }),
    "orphan events to scrub: 700 in scope (would change 700, of which unclassified: 0; ~1 daily pass at 5000/run)",
    "total <= cap",
  );
  assert.equal(
    line({ state: "counted", examined: 0, wouldChange: 0, unclassified: 0, total: 0, unclassifiedNames: [] }),
    "orphan events to scrub: 0 in scope (would change 0, of which unclassified: 0; ~0 daily passes at 5000/run)",
    "nothing in scope",
  );
  assert.equal(
    line({ state: "scrubbed", changed: 812, unclassified: 2, remaining: 3, unclassifiedNames: UNC }),
    "orphan events scrubbed: 812 (of which unclassified: 2 [some_future_event, worker_event_unclassified]; remaining: 3)",
    "write mode names them too",
  );
}
checkLines(orphanEventsSummary);
assert.deepEqual([0, 1, 4999, 5000, 5001, 12345].map((t) => orphanScrubPasses(t)), [0, 1, 1, 1, 2, 3], "passes = ceil(total / cap)");
// Names: sanitized (charset, 64 max), distinct, sorted.
const sanitized = orphanEventsSummary({ state: "scrubbed", changed: 5, unclassified: 5, remaining: 0, unclassifiedNames: ["bad name!", "x".repeat(65), "ok.name:v-1", "ok.name:v-1", "", "<script>", "x".repeat(64)] });
assert.equal(sanitized, `orphan events scrubbed: 5 (of which unclassified: 5 [[unnamed], ok.name:v-1, ${"x".repeat(64)}]; remaining: 0)`, "names sanitized");
assert.ok(!sanitized.includes("bad name") && !sanitized.includes("<script>") && !sanitized.includes("x".repeat(65)), "no unsafe name leaks (presence: the 64-char one IS shown)");
// The 20-name cap.
const many = Array.from({ length: 25 }, (_, i) => `n${String(i).padStart(2, "0")}`).reverse();
const capped = orphanEventsSummary({ state: "scrubbed", changed: 25, unclassified: 25, remaining: 0, unclassifiedNames: many });
assert.equal(capped, `orphan events scrubbed: 25 (of which unclassified: 25 [${many.slice().sort().slice(0, 20).join(", ")} (+5 more)]; remaining: 0)`, "20 names then (+k more)");
assert.equal(orphanEventsSummary({ state: "scrubbed", changed: 20, unclassified: 20, remaining: 0, unclassifiedNames: many.slice(0, 20) }).includes("more"), false, "exactly 20: no (+k more)");
// MUTANT: the capped sample N reported as the total → RED.
const nAsTotal: Line = (r) => orphanEventsSummary(r.state === "counted" ? { ...r, total: r.examined } : r);
assert.throws(() => checkLines(nAsTotal), /total > cap/, "mutant: N reported as the total is RED");
assert.equal(orphanEventsSummary({ state: "skipped" }), "orphan events: skipped");
assert.equal(orphanEventsSummary({ state: "failed" }), "orphan events: failed");
ok("summary: the total (not N), sample note, passes, sanitized / capped unclassified names in both modes; skipped, failed; mutant N-as-total RED");

// ── 5. mutants ─────────────────────────────────────────────────────────────
// (a) the cutoff dropped: every user-less row is in scope.
const noCutoff: Decide = (r) => decideOrphanEventScrub({ ...r, createdAt: r.createdAt.getTime() >= ORPHAN_EVENTS_CUTOFF.getTime() ? BEFORE : r.createdAt });
assert.throws(() => checkDecision(noCutoff), /out of scope/, "mutant (a) cutoff dropped: RED");
// (b) admin messages blanked too.
const blankAll: Decide = (r) => {
  const c = decideOrphanEventScrub(r);
  if (!c) return r.userId === null && r.createdAt < ORPHAN_EVENTS_CUTOFF && r.message !== "" ? { blankMessage: true, message: "", metadata: null, unclassified: !isClassifiedEventName(r.eventName) } : null;
  return { ...c, blankMessage: r.message !== "", message: r.message !== "" ? "" : null };
};
assert.throws(() => checkDecision(blankAll), /message KEPT/, "mutant (b) admin messages blanked: RED");
// (c) unclassified messages kept (the pre-decision rule: tenant only).
const keepUnclassified: Decide = (r) => {
  const c = decideOrphanEventScrub(r);
  if (!c || !c.unclassified) return c;
  return c.metadata ? { ...c, blankMessage: false } : null;
};
assert.throws(() => checkDecision(keepUnclassified), /unclassified message blanked/, "mutant (c) unclassified messages kept: RED");
ok("mutants: (a) cutoff dropped, (b) admin messages blanked, (c) unclassified messages kept: each RED");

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
  assert.deepEqual(inHour, { state: "counted", examined: 0, wouldChange: 0, unclassified: 0, total: 0, unclassifiedNames: [] });
  assert.ok(fake.fakeDbOps().some((o) => o.kind === "select" && o.table === "events"), "presence: the count run read events");
  assert.ok(!fake.fakeDbOps().some((o) => o.kind === "update" || o.kind === "execute" || o.kind === "delete"), "count-only writes nothing");
  fake.resetFakeDbOps();
  assert.deepEqual(await defaultRun(at((ORPHAN_EVENTS_SCRUB_HOUR_UTC + 7) % 24)), { state: "skipped" });
  assert.equal(fake.fakeDbOps().length, 0, "another hour: no query at all");

  // Presence: a passing step's line is in the answer, no failure event.
  orphan.orphanEventsScrubHook.run = async () => ({ state: "counted", examined: 7, wouldChange: 2, unclassified: 1, total: 2, unclassifiedNames: ["some_future_event"] });
  const good = await call();
  assert.equal(good.status, 200);
  assert.equal(good.body.orphanEvents, "orphan events to scrub: 2 in scope (would change 2, of which unclassified: 1 [some_future_event]; ~1 daily pass at 5000/run)");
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

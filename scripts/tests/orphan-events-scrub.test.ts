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
//      was cut, ceil(total / cap) passes and the hourly write runs they take
//      (12 passes a run), the unclassified NAMES
//      (sanitized, distinct, sorted, 20 then "(+k more)"); mutant: N reported
//      as the total → RED.
//   4. The step through the route (fake DB): its hour only; a throw is
//      fail-open (200, other phases ran, one orphan_events_scrub_failed).
//      Since scope B (VP 17/12): the write run reads A, B and T (one read
//      each when empty, one marker each), its ONE admin line carries each
//      scope's part; the count line each scope's count (scope B / T's own
//      checks: scripts/tests/orphan-events-scrub-scope-b.test.ts).
//   5. Mutants: (a) the cutoff dropped, (b) admin messages blanked too,
//      (c) unclassified messages kept: RED.
//   6. The SQL lists (ORPHAN_MESSAGE_KEPT_LISTS) say the same as the decision
//      for every table name, the prefix families and unknown names.
//   8. WRITE mode (VP 17/12): every hour (count-only: its hour only); passes
//      of 5,000 with a keyset cursor (no pass re-reads), ≤ 500-row statements,
//      budget 12 passes / 45 s / route 60 s (injected clock), a cut inside or
//      between passes leaves rows all-or-nothing and the next run continues,
//      an empty scope = one read (no UPDATE, no count), the admin line's
//      wording (budget hit / over); the DRAINED MARKER (app_settings, key =
//      the cutoff's): recorded by an empty first pass; then an hourly run is
//      ONE key read (no events read, no UPDATE); the 04 UTC re-verify ignores
//      it, clears it (before any UPDATE) when it finds candidates; another
//      cutoff's marker is never read; mutants keyset-removed, no-op-UPDATE,
//      marker-ignored: RED. (#818) The « tenant events written without an
//      account (last 24 h) » part: 0, 2 names by count, the 10-name cap,
//      [unnamed], a failed read → « (count unavailable) », never a throw.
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
let networkAttempts = 0;
globalThis.fetch = (async () => {
  networkAttempts++;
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
  orphanScrubHourlyRuns,
  orphanScrubBudgetStop,
  orphanScrubRunLine,
  orphanScrubRunsAt,
  orphanScrubDrainedKey,
  accountlessTenantEventsPart,
  ACCOUNTLESS_NAMES_SHOWN,
  runOrphanScrubWriteLoop,
  ORPHAN_EVENTS_ROUTE_BUDGET_MS,
  ORPHAN_EVENTS_SCRUB_BUDGET_MS,
  ORPHAN_EVENTS_SCRUB_MAX_PASSES,
  ORPHAN_EVENTS_UPDATE_CHUNK,
  type OrphanEventsScrubbed,
  type OrphanScrubCandidate,
  type OrphanScrubWriteOps,
  ORPHAN_EVENTS_SCRUB_CAP,
  type OrphanEventsScrubResult,
  parseOrphanEventsScrubSwitch,
  type OrphanEventChange,
  type OrphanEventRow,
  ORPHAN_SCOPE_LABELS,
  type OrphanEventsWriteRun,
} from "../../lib/events/orphan-scrub";

// Scope B (lib/events/orphan-scrub.ts ORPHAN_EVENTS_CUTOFF2): the lines name each scope.
const LA = "scope A (user-less, before 2026-12-15T04:14:00.000Z)";
const LB = "scope B (user-less tenant / unclassified, 2026-12-15T04:14:00.000Z to before 2026-12-17T05:20:00.000Z)";
const LT = "tenant_deleted (old shape)";
assert.deepEqual(ORPHAN_SCOPE_LABELS, { A: LA, B: LB, T: LT }, "the scope labels");
/** The B / T parts of a count line when both are empty. */
const BT0 = `${LB}: 0 in scope; ${LT}: 0 in scope; `;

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
    orphanEventsSummary({ state: "counted", examined: 4, wouldChange: fourChanges.length, unclassified: u, total: 4, unclassifiedNames: [], totalB: 0, totalT: 0, accountless: { total: 0, byName: [] } }),
    `orphan events to scrub: ${LA}: 4 in scope (would change 4, of which unclassified: 0; when on: ~1 pass of 5000, up to 12 per hourly run: ~1 hourly run); ${BT0}tenant events written without an account (last 24 h): 0`,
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
/** A write run's stats (not part of the summary line). */
const RUN = { passes: 1, elapsedMs: 10, routeElapsedMs: 20, stoppedBy: null, verify: false, marker: { action: "none" as const, at: null } };
type ScopeStats = Omit<OrphanEventsScrubbed, "state" | "passes" | "elapsedMs" | "routeElapsedMs" | "stoppedBy" | "verify" | "marker"> & Partial<OrphanEventsScrubbed>;
const EMPTY_SCOPE: OrphanEventsScrubbed = { state: "scrubbed", changed: 0, unclassified: 0, remaining: 0, unclassifiedNames: [], ...RUN };
/** A write run whose scope A has these stats (B and T: nothing changed, remaining 0). */
const runA = (a: ScopeStats): OrphanEventsWriteRun => {
  const A: OrphanEventsScrubbed = { ...RUN, ...a, state: "scrubbed" };
  return { state: "scrubbed", scopes: { A, B: EMPTY_SCOPE, T: EMPTY_SCOPE }, changed: A.changed, passes: A.passes + 2, elapsedMs: 30, routeElapsedMs: 40, stoppedBy: null, verify: false };
};
/** The B / T parts of a write summary when both changed nothing. */
const BT_DONE = `; ${LB}: 0 (of which unclassified: 0; remaining: 0); ${LT}: 0 (of which unclassified: 0; remaining: 0)`;
function checkLines(line: Line) {
  // total > cap (prod's first line had N = the cap): the total, the sample note, the passes, the names.
  assert.equal(
    line({ state: "counted", examined: 5000, wouldChange: 4726, unclassified: 5, total: 12345, unclassifiedNames: UNC, totalB: 42, totalT: 3, accountless: { total: 5, byName: [{ name: "book_success", n: 2 }, { name: "client_added", n: 3 }] } }),
    `orphan events to scrub: ${LA}: 12345 in scope (examined 5000 = the cap, would change 4726 of them, of which unclassified: 5 [some_future_event, worker_event_unclassified]; when on: ~3 passes of 5000, up to 12 per hourly run: ~1 hourly run); ${LB}: 42 in scope; ${LT}: 3 in scope; tenant events written without an account (last 24 h): 5 [client_added × 3, book_success × 2]`,
    "total > cap",
  );
  // total <= cap and the sample not cut: no "examined" wording.
  assert.equal(
    line({ state: "counted", examined: 812, wouldChange: 700, unclassified: 0, total: 700, unclassifiedNames: [], totalB: 0, totalT: 0, accountless: null }),
    `orphan events to scrub: ${LA}: 700 in scope (would change 700, of which unclassified: 0; when on: ~1 pass of 5000, up to 12 per hourly run: ~1 hourly run); ${BT0}tenant events written without an account (last 24 h): (count unavailable)`,
    "total <= cap",
  );
  assert.equal(
    line({ state: "counted", examined: 0, wouldChange: 0, unclassified: 0, total: 0, unclassifiedNames: [], totalB: 0, totalT: 0, accountless: { total: 0, byName: [] } }),
    `orphan events to scrub: ${LA}: 0 in scope (would change 0, of which unclassified: 0; when on: ~0 passes of 5000, up to 12 per hourly run: ~0 hourly runs); ${BT0}tenant events written without an account (last 24 h): 0`,
    "nothing in scope",
  );
  assert.equal(
    line(runA({ changed: 812, unclassified: 2, remaining: 3, unclassifiedNames: UNC })),
    `orphan events scrubbed: ${LA}: 812 (of which unclassified: 2 [some_future_event, worker_event_unclassified]; remaining: 3)${BT_DONE}`,
    "write mode names them too",
  );
}
checkLines(orphanEventsSummary);
assert.deepEqual([0, 1, 4999, 5000, 5001, 12345].map((t) => orphanScrubPasses(t)), [0, 1, 1, 1, 2, 3], "passes = ceil(total / cap)");
// Names: sanitized (charset, 64 max), distinct, sorted.
const sanitized = orphanEventsSummary(runA({ changed: 5, unclassified: 5, remaining: 0, unclassifiedNames: ["bad name!", "x".repeat(65), "ok.name:v-1", "ok.name:v-1", "", "<script>", "x".repeat(64)] }));
assert.equal(sanitized, `orphan events scrubbed: ${LA}: 5 (of which unclassified: 5 [[unnamed], ok.name:v-1, ${"x".repeat(64)}]; remaining: 0)${BT_DONE}`, "names sanitized");
assert.ok(!sanitized.includes("bad name") && !sanitized.includes("<script>") && !sanitized.includes("x".repeat(65)), "no unsafe name leaks (presence: the 64-char one IS shown)");
// The 20-name cap.
const many = Array.from({ length: 25 }, (_, i) => `n${String(i).padStart(2, "0")}`).reverse();
const capped = orphanEventsSummary(runA({ changed: 25, unclassified: 25, remaining: 0, unclassifiedNames: many }));
assert.equal(capped, `orphan events scrubbed: ${LA}: 25 (of which unclassified: 25 [${many.slice().sort().slice(0, 20).join(", ")} (+5 more)]; remaining: 0)${BT_DONE}`, "20 names then (+k more)");
assert.equal(orphanEventsSummary(runA({ changed: 20, unclassified: 20, remaining: 0, unclassifiedNames: many.slice(0, 20) })).includes("more"), false, "exactly 20: no (+k more)");
// MUTANT: the capped sample N reported as the total → RED.
const nAsTotal: Line = (r) => orphanEventsSummary(r.state === "counted" ? { ...r, total: r.examined } : r);
assert.throws(() => checkLines(nAsTotal), /total > cap/, "mutant: N reported as the total is RED");
assert.equal(
  orphanEventsSummary(runA({ changed: 0, unclassified: 0, remaining: null, unclassifiedNames: [], passes: 0 })),
  `orphan events scrubbed: ${LA}: 0 (of which unclassified: 0; remaining: not counted)${BT_DONE}`,
  "no pass ran (route over budget): remaining not counted",
);
assert.deepEqual([0, 1, 5000, 60000, 60001, 120000, 120001].map(orphanScrubHourlyRuns), [0, 1, 1, 1, 2, 2, 3], "hourly runs = ceil(passes / 12)");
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

// ── 8. write mode: the hourly gate, the pass loop (keyset, budget, cut, no-op), the admin line ──
// The loop runs over an IN-MEMORY store (the DB suite runs it on Postgres):
// a candidate = in scope AND the decision changes it (the SQL filter ≡ the
// decision, proven in the DB suite); updateChunk applies a chunk ALL or
// NOTHING (as one autocommit statement does) and can be told to fail (a cut).
type MemRow = OrphanScrubCandidate & { sticky?: boolean };
const memId = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
function memRows(n: number, from = 0): MemRow[] {
  return Array.from({ length: n }, (_, k) => ({ ...tenantRow, id: memId(from + k), metadata: { ...(tenantRow.metadata as object) } }));
}
function memStore(rows: MemRow[], o: { perPassMs?: number; clock?: { t: number }; cutAtUpdate?: number; markers?: Map<string, string> } = {}) {
  const byId = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
  const markers = o.markers ?? new Map<string, string>();
  const log = { selects: [] as Array<{ afterId: string | null; ids: string[] }>, updates: [] as number[], counts: 0, markerReads: [] as string[], steps: [] as string[] };
  const isCandidate = (r: MemRow) => decideOrphanEventScrub(r) !== null;
  const index = new Map(byId.map((r) => [r.id, r]));
  const firstAfter = (id: string) => {
    let lo = 0;
    let hi = byId.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (byId[mid]!.id <= id) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const ops: OrphanScrubWriteOps = {
    selectPass: async (afterId, limit) => {
      if (o.clock) o.clock.t += o.perPassMs ?? 0;
      // Like the index range scan: start past afterId, stop at `limit` candidates.
      const out: MemRow[] = [];
      for (let i = afterId === null ? 0 : firstAfter(afterId); i < byId.length && out.length < limit; i++) if (isCandidate(byId[i]!)) out.push(byId[i]!);
      log.selects.push({ afterId, ids: out.map((r) => r.id) });
      log.steps.push("select");
      return out.map((r) => ({ ...r }));
    },
    updateChunk: async (chunk) => {
      log.updates.push(chunk.length);
      log.steps.push("update");
      // A cut: the statement never commits (Postgres rolls an interrupted statement back whole).
      if (o.cutAtUpdate === log.updates.length) throw new Error("simulated cut");
      const done = new Set<string>();
      for (const c of chunk) {
        const r = index.get(c.id)!;
        if (r.sticky) {
          done.add(r.id); // "written", but a concurrent writer re-dirties it: still a candidate
          continue;
        }
        if (c.blankMessage) r.message = "";
        if (c.metadata) r.metadata = c.metadata;
        done.add(r.id);
      }
      return done;
    },
    countRemaining: async () => {
      log.counts++;
      return byId.filter(isCandidate).length;
    },
    readMarker: async (key) => {
      log.markerReads.push(key);
      return markers.get(key) ?? null;
    },
    recordMarker: async (key, at) => {
      log.steps.push("record");
      markers.set(key, at);
    },
    clearMarker: async (key) => {
      log.steps.push("clear");
      const was = markers.get(key) ?? null;
      markers.delete(key);
      return was;
    },
  };
  return { ops, log, rows: byId, markers };
}
const snap = (rows: MemRow[]) => JSON.stringify(rows.map(({ id, message, metadata }) => ({ id, message, metadata })));
const isScrubbed = (r: MemRow) => r.message === "" && JSON.stringify(r.metadata) === JSON.stringify({ callId: "c-1", costUsd: 0.25 });
const isUntouched = (r: MemRow) => r.message === tenantRow.message && JSON.stringify(r.metadata) === JSON.stringify(tenantRow.metadata);

/** The write-mode checks, against a loop (the real one, or a mutant). */
async function checkWriteLoop(loop: typeof runOrphanScrubWriteLoop) {
  // KEYSET: a sticky row (re-dirtied after its write) at the lowest id; CAP + 3 candidates → 2 passes.
  {
    const rows = memRows(ORPHAN_EVENTS_SCRUB_CAP + 3);
    rows[0]!.sticky = true;
    const m = memStore(rows);
    const r = await loop(m.ops);
    assert.equal(r.passes, 2, "keyset: 2 passes");
    assert.equal(m.log.selects[1]!.afterId, m.log.selects[0]!.ids.at(-1), "keyset: pass 2 starts after pass 1's last id");
    const all = m.log.selects.flatMap((x) => x.ids);
    assert.equal(new Set(all).size, all.length, "keyset: no pass re-reads a row this run already selected");
    assert.equal(r.changed, ORPHAN_EVENTS_SCRUB_CAP + 3, "keyset: each row written once");
    assert.equal(r.remaining, 1, "keyset: the sticky row is left for the next run, counted once");
    assert.equal(m.log.counts, 1, "remaining counted ONCE");
    assert.deepEqual(m.log.updates.slice(0, 10), Array(10).fill(ORPHAN_EVENTS_UPDATE_CHUNK), "pass 1: ten 500-row statements");
    assert.ok(m.log.updates.every((n) => n > 0 && n <= ORPHAN_EVENTS_UPDATE_CHUNK), "every statement 1..500 rows");
  }
  // NO-OP: a drained scope is ONE read: no UPDATE, no count.
  {
    const nothing = memStore([{ ...memRows(1)[0]!, message: "", metadata: { callId: "c-1" } }]);
    const r = await loop(nothing.ops);
    assert.deepEqual(nothing.log.updates, [], "no-op: NO UPDATE statement");
    assert.equal(nothing.log.selects.length, 1, "no-op: one read");
    assert.equal(nothing.log.counts, 0, "no-op: no count (the first, cursor-less pass IS the count's WHERE)");
    assert.deepEqual([r.changed, r.remaining, r.passes, r.stoppedBy], [0, 0, 1, null]);
    assert.equal(r.marker.action, "recorded", "the empty first pass records the drained marker");
    assert.equal(nothing.markers.get(orphanScrubDrainedKey()), r.marker.at);
  }
  // DRAINED MARKER: once set, an HOURLY run is ONE marker read: no events read, no UPDATE, no count.
  {
    const KEY = orphanScrubDrainedKey();
    const AT = "2026-12-17T05:00:00.000Z";
    const m = memStore(memRows(3), { markers: new Map([[KEY, AT]]) });
    const r = await loop(m.ops);
    assert.deepEqual(m.log.markerReads, [KEY], "hourly: ONE marker read, its own key");
    assert.deepEqual([m.log.selects.length, m.log.updates.length, m.log.counts], [0, 0, 0], "hourly with the marker: no events read, no UPDATE, no count");
    assert.deepEqual([r.passes, r.changed, r.remaining, r.marker.action, r.marker.at], [0, 0, 0, "drained", AT], "drained: returned at once");
    assert.equal(orphanScrubRunLine(r), `Orphan events scrub (write): drained (marker ${AT}), nothing read`);
    // The daily RE-VERIFY ignores the marker and reads the scope; candidates found → the marker CLEARED before any write.
    const v = await loop(m.ops, { verify: true });
    assert.deepEqual(m.log.markerReads, [KEY], "re-verify: the marker is not read");
    assert.equal(m.log.steps[0], "select");
    assert.deepEqual(m.log.steps.slice(1, 3), ["clear", "update"], "the marker is cleared BEFORE the first UPDATE");
    assert.deepEqual([v.changed, v.remaining, v.marker.action, v.marker.at, m.markers.has(KEY)], [3, 0, "cleared", AT, false], "re-verify with candidates: marker cleared, rows scrubbed");
    assert.match(orphanScrubRunLine(v), /^Orphan events scrub \(write, daily re-verify\): 3 rows changed in \d+ ms over 1 pass \(remaining: 0\); the daily re-verify found candidates: drained marker \(2026-12-17T05:00:00.000Z\) cleared$/);
    // The re-verify on a drained scope: the full read, the marker (re)recorded.
    const d = await loop(m.ops, { verify: true });
    assert.deepEqual([d.passes, d.changed, d.marker.action, m.markers.has(KEY)], [1, 0, "recorded", true], "re-verify on a drained scope: one full read, marker recorded");
    // A marker for ANOTHER cutoff (a later scope B) is never inherited: the hourly run reads its own key only.
    const otherKey = orphanScrubDrainedKey(new Date("2027-01-01T00:00:00Z"));
    assert.notEqual(otherKey, KEY);
    const b = memStore(memRows(2), { markers: new Map([[otherKey, AT]]) });
    const rb = await loop(b.ops);
    assert.deepEqual([b.log.markerReads, b.log.selects.length, rb.changed, rb.marker.action], [[KEY], 1, 2, "none"], "another cutoff's marker: ignored, the scope is read and scrubbed");
  }
  // CUT inside a pass (the 2nd of 3 statements fails): chunk 1 fully scrubbed, the rest untouched; the next run finishes.
  {
    const m = memStore(memRows(1200), { cutAtUpdate: 2 });
    await assert.rejects(loop(m.ops), /simulated cut/, "the cut surfaces (orphanEventsScrubSafely reports it)");
    assert.ok(m.rows.slice(0, 500).every(isScrubbed), "cut: the committed chunk is fully scrubbed");
    assert.ok(m.rows.slice(500).every(isUntouched), "cut: every other row untouched (no half-written row)");
    const next = memStore(m.rows);
    const r = await loop(next.ops);
    assert.deepEqual([r.changed, r.remaining], [700, 0], "the next run continues: the 700 left, then 0");
    assert.ok(next.rows.every(isScrubbed));
  }
  // CUT between passes (pass 2's first statement fails): pass 1 stays written; the next run takes the 3 left.
  {
    const m = memStore(memRows(ORPHAN_EVENTS_SCRUB_CAP + 3), { cutAtUpdate: ORPHAN_EVENTS_SCRUB_CAP / ORPHAN_EVENTS_UPDATE_CHUNK + 1 });
    await assert.rejects(loop(m.ops), /simulated cut/);
    assert.ok(m.rows.slice(0, ORPHAN_EVENTS_SCRUB_CAP).every(isScrubbed) && m.rows.slice(ORPHAN_EVENTS_SCRUB_CAP).every(isUntouched), "cut between passes: pass 1 written, the rest untouched");
    const r = await loop(memStore(m.rows).ops);
    assert.deepEqual([r.changed, r.remaining, r.passes], [3, 0, 1]);
  }
  // BUDGET (injected clock): the 12-pass cap.
  {
    const clock = { t: 1_000_000 };
    const m = memStore(memRows(ORPHAN_EVENTS_SCRUB_CAP * (ORPHAN_EVENTS_SCRUB_MAX_PASSES + 1)), { clock, perPassMs: 100 });
    const r = await loop(m.ops, { clock: () => clock.t, routeStartMs: clock.t });
    assert.deepEqual([r.passes, r.stoppedBy, r.changed, r.remaining, r.elapsedMs], [12, "passes", 60000, 5000, 1200], "12 passes, then stop");
  }
  // BUDGET: 45 s of passes (5 s each → 9 passes, the 10th never starts).
  {
    const clock = { t: 1_000_000 };
    const m = memStore(memRows(ORPHAN_EVENTS_SCRUB_CAP * 13), { clock, perPassMs: 5000 });
    const r = await loop(m.ops, { clock: () => clock.t, routeStartMs: clock.t });
    assert.deepEqual([r.passes, r.stoppedBy, r.elapsedMs], [9, "scrub-time", 45000], "45 s of passes: stop");
  }
  // BUDGET: the ROUTE's 60 s, counted from the route's start (58 s already used by the phases before).
  {
    const clock = { t: 1_000_000 };
    const m = memStore(memRows(ORPHAN_EVENTS_SCRUB_CAP * 13), { clock, perPassMs: 1000 });
    const r = await loop(m.ops, { clock: () => clock.t, routeStartMs: clock.t - 58_000 });
    assert.deepEqual([r.passes, r.stoppedBy, r.routeElapsedMs, r.elapsedMs], [2, "route-time", 60000, 2000], "route at 60 s: no new pass");
    // Already over when the step starts: no pass, no count.
    const late = memStore(memRows(10), { clock, perPassMs: 1000 });
    const r2 = await loop(late.ops, { clock: () => clock.t, routeStartMs: clock.t - 61_000 });
    assert.deepEqual([r2.passes, r2.remaining, r2.stoppedBy, late.log.selects.length, late.log.counts], [0, null, "route-time", 0, 0], "route already over: nothing read");
  }
}

async function writeModePart() {
  // The gate: WRITE every hour, COUNT-ONLY in its one hour.
  for (let h = 0; h < 24; h++) {
    const at = new Date(`2026-12-16T${String(h).padStart(2, "0")}:10:00.000Z`);
    assert.equal(orphanScrubRunsAt("on", at), true, `write runs at ${h} UTC`);
    assert.equal(orphanScrubRunsAt("count", at), h === ORPHAN_EVENTS_SCRUB_HOUR_UTC, `count-only at ${h} UTC iff its hour`);
  }
  assert.deepEqual(
    [
      orphanScrubBudgetStop({ passes: 11, scrubElapsedMs: 44_999, routeElapsedMs: 59_999 }),
      orphanScrubBudgetStop({ passes: 12, scrubElapsedMs: 0, routeElapsedMs: 0 }),
      orphanScrubBudgetStop({ passes: 0, scrubElapsedMs: 45_000, routeElapsedMs: 0 }),
      orphanScrubBudgetStop({ passes: 0, scrubElapsedMs: 0, routeElapsedMs: 60_000 }),
    ],
    [null, "passes", "scrub-time", "route-time"],
  );
  assert.equal(orphanScrubDrainedKey(), "orphan_events_scrub_drained:2026-12-15T04:14:00.000Z", "the marker key encodes the cutoff");
  assert.deepEqual([ORPHAN_EVENTS_SCRUB_MAX_PASSES, ORPHAN_EVENTS_SCRUB_BUDGET_MS, ORPHAN_EVENTS_ROUTE_BUDGET_MS, ORPHAN_EVENTS_UPDATE_CHUNK], [12, 45_000, 60_000, 500]);

  await checkWriteLoop(runOrphanScrubWriteLoop);

  // MUTANT: keyset removed (every pass from the start) → RED.
  const noKeyset: typeof runOrphanScrubWriteLoop = (ops, o) => runOrphanScrubWriteLoop({ ...ops, selectPass: (_after, limit) => ops.selectPass(null, limit) }, o);
  await assert.rejects(checkWriteLoop(noKeyset), /keyset/, "mutant: keyset removed is RED");
  // MUTANT: the no-op issues an UPDATE (an empty statement) → RED.
  const noopUpdate: typeof runOrphanScrubWriteLoop = async (ops, o) => {
    const r = await runOrphanScrubWriteLoop(ops, o);
    if (r.changed === 0) await ops.updateChunk([]);
    return r;
  };
  await assert.rejects(checkWriteLoop(noopUpdate), /NO UPDATE/, "mutant: an UPDATE in the no-op is RED");
  // MUTANT: an hourly run ignoring the marker → RED.
  const ignoreMarker: typeof runOrphanScrubWriteLoop = (ops, o) => runOrphanScrubWriteLoop({ ...ops, readMarker: async () => null }, o);
  await assert.rejects(checkWriteLoop(ignoreMarker), /marker/, "mutant: the hourly run ignoring the marker is RED");

  // The admin line: exact wording, and it SAYS when a budget was hit / exceeded.
  const base: OrphanEventsScrubbed = { state: "scrubbed", changed: 60000, unclassified: 0, remaining: 5000, unclassifiedNames: [], passes: 12, elapsedMs: 4210, routeElapsedMs: 5120, stoppedBy: null, verify: false, marker: { action: "none", at: null } };
  assert.equal(orphanScrubRunLine({ ...base, changed: 1, passes: 1, remaining: 0 }), "Orphan events scrub (write): 1 row changed in 4210 ms over 1 pass (remaining: 0)");
  assert.equal(orphanScrubRunLine({ ...base, changed: 0, passes: 1, remaining: 0, elapsedMs: 3 }), "Orphan events scrub (write): 0 rows changed in 3 ms over 1 pass (remaining: 0)");
  assert.equal(orphanScrubRunLine({ ...base, stoppedBy: "passes" }), "Orphan events scrub (write): 60000 rows changed in 4210 ms over 12 passes (remaining: 5000); BUDGET HIT: stopped at the 12-pass cap");
  assert.equal(orphanScrubRunLine({ ...base, passes: 9, elapsedMs: 45200, stoppedBy: "scrub-time" }), "Orphan events scrub (write): 60000 rows changed in 45200 ms over 9 passes (remaining: 5000); BUDGET HIT: stopped after 45000 ms of passes");
  assert.equal(
    orphanScrubRunLine({ ...base, passes: 0, changed: 0, remaining: null, elapsedMs: 0, routeElapsedMs: 61000, stoppedBy: "route-time" }),
    "Orphan events scrub (write): 0 rows changed in 0 ms over 0 passes (remaining: not counted); BUDGET HIT: the route had run 61000 ms (budget 60000 ms), no new pass started",
  );
  assert.equal(
    orphanScrubRunLine({ ...base, passes: 1, changed: 10, remaining: 0, elapsedMs: 50000, routeElapsedMs: 52000 }),
    "Orphan events scrub (write): 10 rows changed in 50000 ms over 1 pass (remaining: 0); OVER BUDGET: the last pass ran past it (step 50000 ms / 45000 ms, route 52000 ms / 60000 ms)",
    "drained, but the last pass exceeded the budget: the line says so",
  );
  assert.equal(
    orphanScrubRunLine({ ...base, changed: 0, passes: 1, remaining: 0, elapsedMs: 2400, verify: true, marker: { action: "recorded", at: "2026-12-18T04:10:02.400Z" } }),
    "Orphan events scrub (write, daily re-verify): 0 rows changed in 2400 ms over 1 pass (remaining: 0); scope drained: marker recorded (2026-12-18T04:10:02.400Z)",
  );
  assert.equal(eventClass("orphan_events_scrub_run"), "admin", "the run line's event is admin-only");

  // The accountless-tenant-events part (#818's tenant_event_without_account, last 24 h).
  assert.equal(eventClass("tenant_event_without_account"), "admin", "fixture: the counted event is admin-only");
  assert.equal(accountlessTenantEventsPart({ total: 0, byName: [] }), "tenant events written without an account (last 24 h): 0");
  assert.equal(accountlessTenantEventsPart(null), "tenant events written without an account (last 24 h): (count unavailable)");
  assert.equal(
    accountlessTenantEventsPart({ total: 5, byName: [{ name: "book_success", n: 2 }, { name: "client_added", n: 3 }] }),
    "tenant events written without an account (last 24 h): 5 [client_added × 3, book_success × 2]",
    "2 names, by count desc",
  );
  const twelve = Array.from({ length: 12 }, (_, i) => ({ name: `ev_${String(i).padStart(2, "0")}`, n: i + 1 }));
  assert.equal(
    accountlessTenantEventsPart({ total: 78, byName: twelve }),
    `tenant events written without an account (last 24 h): 78 [${twelve.slice().reverse().slice(0, ACCOUNTLESS_NAMES_SHOWN).map((x) => `${x.name} × ${x.n}`).join(", ")}, … (+2 more)]`,
    "the cap: 10 names, then … (+k more)",
  );
  assert.equal(
    accountlessTenantEventsPart({ total: 4, byName: [{ name: null, n: 1 }, { name: "bad name!", n: 1 }, { name: "b_ev", n: 1 }, { name: "a_ev", n: 1 }] }),
    "tenant events written without an account (last 24 h): 4 [[unnamed] × 2, a_ev × 1, b_ev × 1]",
    "a missing / unsafe name is [unnamed]; ties by name",
  );
  ok("write mode: every hour (count-only its hour only); keyset (no re-read), 500-row statements, budget 12 passes / 45 s / route 60 s (injected clock), cut inside and between passes (all-or-nothing, next run continues), empty scope = one read, no UPDATE, no count, marker recorded; marker set → hourly = ONE marker read (no events read), 04 re-verify ignores it and clears it on candidates (before any UPDATE), another cutoff's marker ignored; mutant marker-ignored RED; admin line wording incl. budget hit / over; mutants keyset-removed + no-op-UPDATE RED");
}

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
  assert.ok(inHour.state === "counted" && Number.isInteger(inHour.scanTMs) && inHour.scanTMs! >= 0, "T's count is timed (whole ms)");
  assert.deepEqual({ ...inHour, scanTMs: 0 }, { state: "counted", examined: 0, wouldChange: 0, unclassified: 0, total: 0, unclassifiedNames: [], totalB: 0, totalT: 0, scanTMs: 0, accountless: { total: 0, byName: [] } });
  assert.ok(fake.fakeDbOps().some((o) => o.kind === "select" && o.table === "events"), "presence: the count run read events");
  assert.ok(!fake.fakeDbOps().some((o) => o.kind === "update" || o.kind === "execute" || o.kind === "delete"), "count-only writes nothing");
  fake.resetFakeDbOps();
  assert.deepEqual(await defaultRun(at((ORPHAN_EVENTS_SCRUB_HOUR_UTC + 7) % 24)), { state: "skipped" });
  assert.equal(fake.fakeDbOps().length, 0, "another hour: no query at all");

  // WRITE mode (switch "on", set for this check only): ANOTHER hour runs; the fake scope is empty → the no-op: one read, no write, ONE admin line.
  process.env.ORPHAN_EVENTS_SCRUB = "on";
  try {
    fake.resetFakeDbOps();
    const t0 = Date.now();
    const w = await defaultRun(at((ORPHAN_EVENTS_SCRUB_HOUR_UTC + 7) % 24), t0 - 1000);
    assert.equal(w.state, "scrubbed", "write mode runs outside the count hour");
    const wall = w as OrphanEventsWriteRun;
    const wr = wall.scopes.A;
    assert.deepEqual([wr.changed, wr.remaining, wr.passes, wr.stoppedBy], [0, 0, 1, null]);
    assert.deepEqual([wall.scopes.B.passes, wall.scopes.T.passes, wall.passes, wall.changed], [1, 1, 3, 0], "B and T: one read each");
    assert.ok(wr.routeElapsedMs >= 1000 && wall.routeElapsedMs >= 1000, "the route start passed in is the one the budget counts from");
    const wops = fake.fakeDbOps();
    assert.equal(wops.filter((o) => o.kind === "select" && o.table === "events").length, 4, "no-op: each scope's ONE read (A, B, T) + the accountless count's one read");
    assert.ok(!wops.some((o) => o.kind === "update" || o.kind === "execute" || o.kind === "delete"), "no-op: NO UPDATE");
    const lines = wops.filter((o) => o.kind === "insert" && o.table === "events").map((o) => o.values as { event: string; level: string; message: string; metadata: Record<string, unknown>; userId?: unknown });
    assert.equal(lines.length, 1, "ONE admin line");
    assert.equal(lines[0]!.event, "orphan_events_scrub_run");
    const REC = String.raw`0 rows changed in \d+ ms over 1 pass \(remaining: 0\); scope drained: marker recorded \(\d{4}-\d\d-\d\dT[\d:.]+Z\)`;
    const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(lines[0]!.message, new RegExp(`^Orphan events scrub \\(write\\): ${esc(LA)}: ${REC} \\| ${esc(LB)}: ${REC} \\| ${esc(LT)}: ${REC}; tenant events written without an account \\(last 24 h\\): 0$`));
    assert.deepEqual(Object.keys(lines[0]!.metadata).sort(), ["accountless", "changed", "elapsedMs", "overBudget", "passes", "routeElapsedMs", "scopes", "stoppedBy", "verify"], "counts, times and the scopes only");
    assert.deepEqual(Object.keys(lines[0]!.metadata.scopes as object), ["A", "B", "T"]);
    assert.deepEqual(Object.keys((lines[0]!.metadata.scopes as Record<string, object>).B).sort(), ["changed", "marker", "markerAt", "passes", "remaining", "scanMs", "stoppedBy"], "per scope: counts, the marker and the scan time only");
    assert.ok(wops.some((o) => o.kind === "insert" && o.table === "app_settings"), "the empty scope records the drained marker");

    // Marker SET, another hour: ONE app_settings read, NO events read, no write; the line says drained.
    const MARK = "2026-12-17T05:00:00.000Z";
    const { setFakeDb } = fake;
    let candidateServed = false;
    let serveCandidate = false;
    setFakeDb((op) => {
      // Every scope's marker is set (each reads its own key).
      if (op.kind === "select" && op.table === "app_settings") return [{ key: orphanScrubDrainedKey(), value: MARK, updatedAt: new Date() }];
      if (op.kind === "delete" && op.table === "app_settings") return [{ value: MARK }];
      if (op.kind === "select" && op.table === "events" && !candidateServed && serveCandidate) {
        candidateServed = true;
        return [{ ...tenantRow, id: "00000000-0000-4000-8000-000000000001" }];
      }
      return [];
    });
    try {
      fake.resetFakeDbOps();
      const drAll = (await defaultRun(at((ORPHAN_EVENTS_SCRUB_HOUR_UTC + 7) % 24), Date.now())) as OrphanEventsWriteRun;
      const dr = drAll.scopes.A;
      const dops = fake.fakeDbOps();
      assert.deepEqual(
        [dops.filter((o) => o.kind === "select" && o.table === "app_settings").length, dops.filter((o) => o.table === "events" && o.kind !== "insert").length, dops.filter((o) => o.kind === "execute" || o.kind === "update" || o.kind === "delete").length],
        [3, 1, 0],
        "markers set, hourly: 3 settings reads (one per scope), 0 scope reads (the 1 events read is the accountless count), 0 updates",
      );
      assert.deepEqual([dr.marker.action, dr.passes, drAll.scopes.B.marker.action, drAll.scopes.T.marker.action, drAll.passes], ["drained", 0, "drained", "drained", 0]);
      const dl = dops.filter((o) => o.kind === "insert" && o.table === "events").map((o) => o.values as { event: string; message: string });
      const DR = `drained (marker ${MARK}), nothing read`;
      assert.deepEqual(dl.map((l) => l.message), [`Orphan events scrub (write): ${LA}: ${DR} | ${LB}: ${DR} | ${LT}: ${DR}; tenant events written without an account (last 24 h): 0`]);

      // At 04 UTC the marker is IGNORED (the daily re-verify reads the scope); drained → the marker recorded again.
      fake.resetFakeDbOps();
      const v = ((await defaultRun(at(ORPHAN_EVENTS_SCRUB_HOUR_UTC), Date.now())) as OrphanEventsWriteRun).scopes.A;
      const vops = fake.fakeDbOps();
      assert.equal(vops.filter((o) => o.kind === "select" && o.table === "app_settings").length, 0, "04: no marker is read");
      assert.equal(vops.filter((o) => o.kind === "select" && o.table === "events").length, 4, "04: each scope is read (+ the accountless count)");
      assert.deepEqual([v.verify, v.marker.action], [true, "recorded"]);

      // At 04 with candidates: the marker is CLEARED (a delete on app_settings) before the UPDATE.
      serveCandidate = true;
      fake.resetFakeDbOps();
      const c = ((await defaultRun(at(ORPHAN_EVENTS_SCRUB_HOUR_UTC), Date.now())) as OrphanEventsWriteRun).scopes.A;
      const cops = fake.fakeDbOps();
      const iDel = cops.findIndex((o) => o.kind === "delete" && o.table === "app_settings");
      const iUpd = cops.findIndex((o) => o.kind === "execute");
      assert.ok(iDel >= 0 && iUpd > iDel, "04 with candidates: the marker cleared, before the UPDATE");
      assert.deepEqual([c.marker.action, c.marker.at], ["cleared", MARK]);
    } finally {
      setFakeDb(() => []);
    }

    // The accountless count's read FAILS: never a throw; the run goes on and its line says "(count unavailable)".
    setFakeDb((op) => {
      if (op.kind === "select" && op.table === "events") throw fake.drizzleQueryError("select ... from events", []);
      return [];
    });
    try {
      assert.equal(await orphan.countAccountlessTenantEvents(Date.now()), null, "a failed read → null, no throw");
      const noop: OrphanScrubWriteOps = { selectPass: async () => [], updateChunk: async () => new Set(), countRemaining: async () => 0, readMarker: async () => null, recordMarker: async () => {}, clearMarker: async () => null };
      fake.resetFakeDbOps();
      const fr = await orphan.runOrphanEventsScrub("on", { opsFor: () => noop });
      assert.equal(fr.state, "scrubbed", "the run completes");
      const fl = fake.fakeDbOps().filter((o) => o.kind === "insert" && o.table === "events").map((o) => o.values as { message: string });
      assert.equal(fl.length, 1);
      assert.ok(fl[0]!.message.endsWith("; tenant events written without an account (last 24 h): (count unavailable)"), fl[0]!.message);
    } finally {
      setFakeDb(() => []);
    }
    assert.ok(!lines[0]!.userId, "no account on the line");
    // Count-only outside its hour still skips (presence control of the switch above).
    delete process.env.ORPHAN_EVENTS_SCRUB;
    assert.deepEqual(await defaultRun(at((ORPHAN_EVENTS_SCRUB_HOUR_UTC + 7) % 24)), { state: "skipped" });
  } finally {
    delete process.env.ORPHAN_EVENTS_SCRUB;
  }

  // The route passes ITS start time to the step.
  let seenStart: number | undefined;
  const beforeCall = Date.now();
  orphan.orphanEventsScrubHook.run = async (_now, routeStartMs) => {
    seenStart = routeStartMs;
    return { state: "skipped" };
  };
  await call();
  assert.ok(typeof seenStart === "number" && seenStart >= beforeCall && seenStart <= Date.now(), "the route's start reaches the step");

  // Presence: a passing step's line is in the answer, no failure event.
  orphan.orphanEventsScrubHook.run = async () => ({ state: "counted", examined: 7, wouldChange: 2, unclassified: 1, total: 2, unclassifiedNames: ["some_future_event"], totalB: 0, totalT: 0, accountless: { total: 0, byName: [] } });
  const good = await call();
  assert.equal(good.status, 200);
  assert.equal(good.body.orphanEvents, `orphan events to scrub: ${LA}: 2 in scope (would change 2, of which unclassified: 1 [some_future_event]; when on: ~1 pass of 5000, up to 12 per hourly run: ~1 hourly run); ${BT0}tenant events written without an account (last 24 h): 0`);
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
  ok("route: count-only its hour only (writes nothing), write mode every hour (empty scopes A / B / T: one read each, no UPDATE, one admin line with each scope's part, markers recorded; markers set: 3 settings reads, 0 scope reads, 0 updates (+ the accountless count's 1 read); at 04 the markers ignored, A's cleared on candidates before the UPDATE), the route start passed in, a throw is fail-open (200, one admin orphan_events_scrub_failed, \"failed\")");
}

writeModePart()
  .then(routePart)
  .then(() => {
    assert.equal(networkAttempts, 0, "no network attempt");
    console.log(`orphan-events-scrub: all assertions passed (${groups} groups)`);
    process.exit(0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

// The orphan scrub's SECOND scope and the tenant_deleted shape scope
// (lib/events/orphan-scrub.ts ORPHAN_EVENTS_CUTOFF2, OrphanScope; the DB side
// lib/events/orphan-scrub-run.ts orphanScopeSql). Pure, plus the SQL rendered
// on the fake database (no Postgres; the DB suite is
// scripts/tests/orphan-events-scrub-db.test.ts).
//   1. CUTOFF2 = 2026-12-17T05:20:00Z (VP verbatim), after CUTOFF.
//   2. The scope decision: a tenant row in the B window → in B (blanked +
//      scrubbed); an ADMIN row in the window → out (a presence control shows
//      the same row IS changed in A); a row at exactly CUTOFF2 → out (strict
//      <); 1 s before → in; a row at exactly CUTOFF → B, not A; an
//      unclassified name (and the intake wrapper) → in, counted in U; an
//      admin prefix family → out; a row WITH user_id → out; an audit name in
//      the window → its keep spec (old shape cleaned, current shape null).
//   3. tenant_deleted by SHAPE: the old shape (emailHash, twilioErrors, a
//      free-text message) on the admin's row → a T candidate, cleaned to the
//      spec; the current shape → not a candidate; the same old row user-less
//      before CUTOFF2 is A's / B's, not T's; admin_subscription_set's old
//      shape is NOT in T (only tenant_deleted). The scopes are disjoint.
//   4. Mutants: CUTOFF2 inclusive, admin rows in B, the tenant_deleted shape
//      check removed (current rows rewritten): each RED.
//   5. The write run over the three scopes (in-memory store): exactly the
//      expected rows change, admin B-window rows / post-CUTOFF2 rows /
//      current tenant_deleted rows byte-identical; one marker per scope (3
//      keys, B's apart from A's); a second run is the no-op (3 marker reads,
//      0 events read, 0 UPDATE); B drains apart (A's marker set, B still
//      read); the budget is SHARED (A's 12 passes leave B / T unread, then
//      the next run takes them); the 04 re-verify clears only the scope that
//      found candidates.
//   6. The lines: the count line and the write run's admin line carry each
//      scope's count; the summary; the marker keys.
//   7. The SQL (rendered): B's bounds (>= CUTOFF, strict < CUTOFF2) + the
//      class lists, T's name + the A/B exclusion; count-only reads each scope.
//   8. T's scan duration (VP 17/12): « (scan N ms) » on the 04 count line and
//      on the daily re-verify's T part (injected clock: exact), scanMs in the
//      metadata, « scan failed » on a read error (never a throw).
// Network is blocked BEFORE any import of a project module or driver (they
// load in main()); a network attempt fails the test. Mock data only.
// Run with:  npx tsx scripts/tests/orphan-events-scrub-scope-b.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { join } from "node:path";

let networkAttempts = 0;
globalThis.fetch = (async (input: unknown) => {
  networkAttempts++;
  throw new Error(`network is disabled in orphan-events-scrub-scope-b.test: ${String(input)}`);
}) as typeof fetch;
const ROOT = new URL("../../", import.meta.url).pathname;
const SWAP: Record<string, string> = { [join(ROOT, "lib/db/index.ts")]: join(ROOT, "scripts/tests/helpers/fake-db.ts") };
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveFile = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const file = resolveFile.call(this, req, ...rest);
  return SWAP[file] ?? file;
};
for (const k of Object.keys(process.env)) {
  if (/^(TWILIO|OPENAI|RESEND|WHATSAPP|DATABASE|ADMIN_ALERT|TRIAL_END_EMAIL|ORPHAN_EVENTS_SCRUB|LIVEKIT|GOOGLE|HYP|EMAIL_FROM)/.test(k)) delete process.env[k];
}

let groups = 0;
const ok = (m: string) => {
  groups++;
  console.log(`  ok - ${m}`);
};

async function main() {
  const { PgDialect } = await import("drizzle-orm/pg-core");
  const O = await import("../../lib/events/orphan-scrub");
  const { eventClass, isClassifiedEventName, WORKER_EVENT_UNCLASSIFIED, ADMIN_EVENT_PREFIXES } = await import("../../lib/event-classes");
  const { AUDIT_EVENTS } = await import("../../lib/events/audit-events");
  const fake = await import("./helpers/fake-db");
  const R = await import("../../lib/events/orphan-scrub-run");
  const dialect = new PgDialect();

  type Row = import("../../lib/events/orphan-scrub").OrphanEventRow;
  type Scope = import("../../lib/events/orphan-scrub").OrphanScope;
  type Change = import("../../lib/events/orphan-scrub").OrphanEventChange;
  type Decide = (r: Row, s: Scope) => Change | null;

  const C1 = O.ORPHAN_EVENTS_CUTOFF.getTime();
  const C2 = O.ORPHAN_EVENTS_CUTOFF2.getTime();
  const IN_B = new Date(C1 + 3600e3); // 2026-12-15T05:14Z
  const BEFORE_A = new Date(C1 - 86_400e3);
  const AFTER_C2 = new Date(C2 + 60e3);
  const ADMIN = "00000000-0000-4000-8000-0000000000ad";
  const GONE = "00000000-0000-4000-8000-0000000000d1";
  const TENANT = "client_added";
  const ADMIN_EVENT = "agent_config_loaded";
  const UNKNOWN = "some_future_event";
  assert.equal(eventClass(TENANT), "tenant", "fixture: a tenant-class name");
  assert.equal(eventClass(ADMIN_EVENT), "admin", "fixture: an admin-class name");
  assert.equal(isClassifiedEventName(UNKNOWN), false, "fixture: an unclassified name");
  assert.equal(eventClass(O.TENANT_DELETED_EVENT), "admin", "fixture: tenant_deleted is admin-class (on the admin's row)");

  // ── 1. CUTOFF2 ─────────────────────────────────────────────────────────
  assert.equal(O.ORPHAN_EVENTS_CUTOFF2.toISOString(), "2026-12-17T05:20:00.000Z", "CUTOFF2: VP verbatim « 2026-12-17T05:20:00Z »");
  assert.ok(C2 > C1, "CUTOFF2 after CUTOFF");
  ok("CUTOFF2 = 2026-12-17T05:20:00.000Z, after CUTOFF");

  const tenantB: Row = {
    userId: null,
    createdAt: IN_B,
    eventName: TENANT,
    message: "Client added: planted-name-8812 +15550001234",
    metadata: { callId: "c-1", name: "planted-name-8812", fromNumber: "+15550001234", costUsd: 0.25 },
  };
  const adminB: Row = { userId: null, createdAt: IN_B, eventName: ADMIN_EVENT, message: "config loaded in 120 ms", metadata: { callId: "c-2", calledNumber: 15550009999, latencyMs: 120 } };
  const unknownB: Row = { userId: null, createdAt: IN_B, eventName: UNKNOWN, message: "Worker said: planted-name-8812", metadata: { callId: "c-9", callerName: "planted-name-8812" } };
  const tdOld: Row = {
    userId: ADMIN,
    createdAt: new Date("2026-12-10T09:00:00Z"),
    eventName: "tenant_deleted",
    message: `Admin ${ADMIN} a supprimé le tenant ${GONE} · Twilio: 1 libérés, 0 échecs`,
    metadata: { deletedUserId: GONE, emailHash: "0123456789ab", twilioReleased: 1, twilioFailed: 0, twilioErrors: [{ sid: "PN0001", error: "planted error text" }] },
  };
  const tdCurrent: Row = { userId: ADMIN, createdAt: new Date("2026-12-17T09:00:00Z"), eventName: "tenant_deleted", message: "tenant_deleted", metadata: { deletedUserId: GONE, twilioReleased: 1, twilioFailed: 0 } };
  const TD_SPEC = { deletedUserId: GONE, twilioReleased: 1, twilioFailed: 0 };

  // ── 2 + 3. the scope decision (swappable for the mutants) ─────────────────
  function checkScopes(decide: Decide) {
    const t = decide(tenantB, "B");
    assert.ok(t, "a tenant row in the B window: in B");
    assert.deepEqual([t.blankMessage, t.message, t.metadata, t.unclassified], [true, "", { callId: "c-1", costUsd: 0.25 }, false], "tenant in B: message blanked, metadata scrubbed");
    assert.equal(decide(tenantB, "A"), null, "the B-window tenant row is not A's");

    assert.equal(decide(adminB, "B"), null, "an admin row in the B window: OUT of B");
    // Presence control: the same admin row before CUTOFF IS changed by A (its personal key).
    assert.ok(decide({ ...adminB, createdAt: BEFORE_A }, "A"), "presence: the admin row's personal key is seen (scope A)");
    for (const p of ADMIN_EVENT_PREFIXES) assert.equal(decide({ ...adminB, eventName: `${p}future` }, "B"), null, `${p}*: an admin prefix family is out of B`);

    assert.equal(decide({ ...tenantB, createdAt: new Date(C2) }, "B"), null, "a row at exactly CUTOFF2: out (strict <)");
    assert.ok(decide({ ...tenantB, createdAt: new Date(C2 - 1000) }, "B"), "a row 1 s before CUTOFF2: in");
    assert.equal(decide({ ...tenantB, createdAt: new Date(C2 + 1000) }, "B"), null, "a row 1 s after CUTOFF2: out");
    assert.ok(decide({ ...tenantB, createdAt: new Date(C1) }, "B"), "a row at exactly CUTOFF: B's");
    assert.equal(decide({ ...tenantB, createdAt: new Date(C1) }, "A"), null, "a row at exactly CUTOFF: not A's");
    assert.equal(decide({ ...tenantB, createdAt: new Date(C1 - 1000) }, "B"), null, "a row 1 s before CUTOFF: not B's (A's)");

    const u = decide(unknownB, "B");
    assert.ok(u && u.unclassified && u.blankMessage, "an unclassified name in the window: in B, counted in U");
    const w = decide({ ...unknownB, eventName: WORKER_EVENT_UNCLASSIFIED }, "B");
    assert.ok(w && w.unclassified && w.blankMessage, "the intake wrapper (unclassified) in the window: in B");

    assert.equal(decide({ ...tenantB, userId: ADMIN }, "B"), null, "a row WITH user_id: out");

    // An AUDIT name in the window: its keep spec (old shape cleaned; current shape untouched).
    const paidOld: Row = { userId: null, createdAt: IN_B, eventName: "subscription_paid", message: "Paid by planted@example.com", metadata: { orderId: "o-1", amount: 89, email: "planted@example.com" } };
    assert.deepEqual(decide(paidOld, "B"), { blankMessage: false, message: "subscription_paid", metadata: { orderId: "o-1", amount: 89 }, unclassified: false }, "an audit name in the window: its keep spec");
    assert.equal(decide({ ...paidOld, message: "subscription_paid", metadata: { orderId: "o-1", amount: 89 } }, "B"), null, "a current-shape audit row in the window: untouched");

    // tenant_deleted by SHAPE (T): whatever its date or account.
    assert.deepEqual(decide(tdOld, "T"), { blankMessage: false, message: "tenant_deleted", metadata: TD_SPEC, unclassified: false }, "old-shape tenant_deleted on the admin's row: a T candidate, cleaned to the spec");
    assert.equal(decide(tdCurrent, "T"), null, "current-shape tenant_deleted: NOT a candidate");
    assert.ok(decide({ ...tdOld, createdAt: AFTER_C2 }, "T"), "old shape, after CUTOFF2: still T (by shape, not by date)");
    assert.ok(decide({ ...tdOld, metadata: TD_SPEC }, "T"), "old free-text message alone: a candidate");
    assert.ok(decide({ ...tdOld, message: "tenant_deleted" }, "T"), "old keys alone: a candidate");
    assert.deepEqual(decide({ ...tdCurrent, metadata: { ...TD_SPEC, twilioErrors: [] } }, "T")?.metadata, TD_SPEC, "a key outside the spec (even empty): a candidate");
    // Only tenant_deleted: another admin audit row's old shape is in no scope.
    const subSetOld: Row = { userId: ADMIN, createdAt: tdOld.createdAt, eventName: "admin_subscription_set", message: `Admin ${ADMIN} → ${GONE} : time_zone=Asia/Jerusalem`, metadata: { targetUserId: GONE, changed: ["time_zone=Asia/Jerusalem"] } };
    for (const s of O.ORPHAN_SCOPES) assert.equal(decide(subSetOld, s), null, `admin_subscription_set old shape: not in ${s} (ONLY tenant_deleted)`);
  }

  checkScopes(O.decideOrphanEventScrub);
  // The default scope is A (every earlier caller): unchanged.
  assert.equal(O.decideOrphanEventScrub(tenantB), null, "default scope A: a B-window row is out");
  assert.ok(O.decideOrphanEventScrub({ ...tenantB, createdAt: BEFORE_A }), "default scope A: a pre-CUTOFF row is in");
  ok("scope B decision: tenant in, admin out (presence: A sees it), CUTOFF2 strict (at → out, 1 s before → in), CUTOFF → B not A, unclassified + wrapper in (U), prefix family out, user_id out, audit names by spec");

  // Disjoint: over a grid of rows, at most one scope; a user-less old tenant_deleted is A's / B's, not T's.
  {
    const dates = [BEFORE_A, new Date(C1 - 1), new Date(C1), IN_B, new Date(C2 - 1), new Date(C2), AFTER_C2];
    const names = [TENANT, ADMIN_EVENT, UNKNOWN, WORKER_EVENT_UNCLASSIFIED, "tenant_deleted", "subscription_paid", "admin_subscription_set"];
    let n = 0;
    for (const createdAt of dates)
      for (const eventName of names)
        for (const userId of [null, ADMIN]) {
          const r = { userId, createdAt, eventName };
          const inScopes = O.ORPHAN_SCOPES.filter((s) => O.isOrphanEventInScope(r, s));
          assert.ok(inScopes.length <= 1, `${eventName} ${createdAt.toISOString()} ${userId}: in ${inScopes.join(",")}`);
          assert.equal(O.orphanScopeOf(r), inScopes[0] ?? null);
          n++;
        }
    assert.equal(O.orphanScopeOf({ ...tdOld, userId: null, createdAt: BEFORE_A }), "A");
    assert.equal(O.orphanScopeOf({ ...tdOld, userId: null, createdAt: IN_B }), "B");
    assert.equal(O.orphanScopeOf({ ...tdOld, userId: null, createdAt: AFTER_C2 }), "T");
    assert.equal(O.orphanScopeOf(tdOld), "T");
    ok(`scopes disjoint over ${n} rows; a user-less old tenant_deleted is A's / B's before CUTOFF2, T's after; on the admin's row: T`);
  }

  // ── 4. mutants ─────────────────────────────────────────────────────────
  {
    // CUTOFF2 inclusive (<=): a row at exactly CUTOFF2 treated as in the window.
    const inclusive: Decide = (r, s) => (s === "B" && r.createdAt.getTime() === C2 ? O.decideOrphanEventScrub({ ...r, createdAt: new Date(C2 - 1) }, s) : O.decideOrphanEventScrub(r, s));
    assert.throws(() => checkScopes(inclusive), /exactly CUTOFF2/, "mutant CUTOFF2 inclusive: RED");
    // Admin rows included in B: the class filter dropped (a user-less window row of any class).
    const adminIn: Decide = (r, s) => {
      const d = O.decideOrphanEventScrub(r, s);
      const t = r.createdAt.getTime();
      if (d || s !== "B" || r.userId !== null || t < C1 || t >= C2) return d;
      return O.decideOrphanEventScrub({ ...r, createdAt: BEFORE_A }, "A");
    };
    assert.throws(() => checkScopes(adminIn), /admin row in the B window/, "mutant admin rows in B: RED");
    // The tenant_deleted shape check removed: every T row rewritten to its spec (current rows too).
    const noShape: Decide = (r, s) => {
      if (s !== "T" || !O.isOrphanEventInScope(r, "T")) return O.decideOrphanEventScrub(r, s);
      const meta = r.metadata as Record<string, unknown>;
      return { blankMessage: false, message: "tenant_deleted", metadata: Object.fromEntries(AUDIT_EVENTS.tenant_deleted.keep.filter((k) => k in meta).map((k) => [k, meta[k]])), unclassified: false };
    };
    assert.throws(() => checkScopes(noShape), /current-shape tenant_deleted/, "mutant shape check removed: RED");
    ok("mutants: CUTOFF2 inclusive, admin rows in B, tenant_deleted shape check removed: each RED");
  }

  // ── 5. the write run over the three scopes (in-memory store) ─────────────
  type MemRow = Row & { id: string; key: string };
  const memId = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
  /** One store, three views: each scope's ops select its own candidates (≡ the SQL: scope AND the decision changes it). */
  function memStore(rows: MemRow[], o: { markers?: Map<string, string>; clock?: { t: number }; perPassMs?: number } = {}) {
    const byId = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
    const markers = o.markers ?? new Map<string, string>();
    const log = { selects: [] as Array<{ scope: Scope; n: number }>, updates: 0, counts: 0, markerReads: [] as string[], cleared: [] as string[] };
    const opsFor = (scope: Scope): import("../../lib/events/orphan-scrub").OrphanScrubWriteOps => ({
      selectPass: async (afterId, limit) => {
        if (o.clock) o.clock.t += o.perPassMs ?? 0;
        const out = byId.filter((r) => (afterId === null || r.id > afterId) && O.decideOrphanEventScrub(r, scope) !== null).slice(0, limit);
        log.selects.push({ scope, n: out.length });
        return out.map((r) => ({ ...r }));
      },
      updateChunk: async (chunk) => {
        log.updates++;
        const done = new Set<string>();
        for (const c of chunk) {
          const r = byId.find((x) => x.id === c.id)!;
          // The statement's scope guard.
          if (!O.isOrphanEventInScope(r, scope)) continue;
          if (c.message !== null) r.message = c.message;
          if (c.metadata) r.metadata = c.metadata;
          done.add(r.id);
        }
        return done;
      },
      countRemaining: async () => {
        log.counts++;
        return byId.filter((r) => O.decideOrphanEventScrub(r, scope) !== null).length;
      },
      readMarker: async (key) => {
        log.markerReads.push(key);
        return markers.get(key) ?? null;
      },
      recordMarker: async (key, at) => {
        markers.set(key, at);
      },
      clearMarker: async (key) => {
        log.cleared.push(key);
        const was = markers.get(key) ?? null;
        markers.delete(key);
        return was;
      },
    });
    return { opsFor, log, rows: byId, markers };
  }
  const snap = (rows: MemRow[]) => new Map(rows.map((r) => [r.key, JSON.stringify({ m: r.message, d: r.metadata })]));
  const KEYS = { A: O.orphanScopeDrainedKey("A"), B: O.orphanScopeDrainedKey("B"), T: O.orphanScopeDrainedKey("T") };
  {
    let i = 0;
    const mk = (key: string, r: Row): MemRow => ({ ...r, metadata: JSON.parse(JSON.stringify(r.metadata)), id: memId(++i), key });
    const rows: MemRow[] = [
      mk("tenantA", { ...tenantB, createdAt: BEFORE_A }),
      mk("tenantB", tenantB),
      mk("tenantB_lastSecond", { ...tenantB, createdAt: new Date(C2 - 1000) }),
      mk("unknownB", unknownB),
      mk("adminB", adminB),
      mk("tenantAtC2", { ...tenantB, createdAt: new Date(C2) }),
      mk("tenantAfterC2", { ...tenantB, createdAt: AFTER_C2 }),
      mk("tenantLinkedB", { ...tenantB, userId: ADMIN }),
      mk("tdOld", tdOld),
      mk("tdCurrent", tdCurrent),
    ];
    const CHANGES = ["tenantA", "tenantB", "tenantB_lastSecond", "unknownB", "tdOld"];
    const m = memStore(rows);
    const before = snap(m.rows);
    const r = await O.runOrphanScrubAllScopes(m.opsFor);
    const after = snap(m.rows);
    const changed = [...before.keys()].filter((k) => before.get(k) !== after.get(k)).sort();
    assert.deepEqual(changed, [...CHANGES].sort(), "write: exactly the expected rows change");
    for (const k of ["adminB", "tenantAtC2", "tenantAfterC2", "tenantLinkedB", "tdCurrent"]) assert.equal(after.get(k), before.get(k), `${k}: byte-identical`);
    const td = m.rows.find((x) => x.key === "tdOld")!;
    assert.deepEqual([td.message, td.metadata], ["tenant_deleted", TD_SPEC], "the old tenant_deleted cleaned to its spec");
    assert.deepEqual([r.scopes.A.changed, r.scopes.B.changed, r.scopes.T.changed, r.changed], [1, 3, 1, 5]);
    assert.deepEqual([r.scopes.B.unclassified, r.scopes.B.unclassifiedNames], [1, [UNKNOWN]], "B's unclassified counted and named");
    assert.deepEqual([r.scopes.A.remaining, r.scopes.B.remaining, r.scopes.T.remaining], [0, 0, 0]);
    assert.deepEqual(O.ORPHAN_SCOPES.map((s) => r.scopes[s].scope), ["A", "B", "T"]);
    // The next run: each first pass empty → its OWN marker recorded.
    const r2 = await O.runOrphanScrubAllScopes(m.opsFor);
    assert.deepEqual(O.ORPHAN_SCOPES.map((s) => r2.scopes[s].marker.action), ["recorded", "recorded", "recorded"]);
    assert.deepEqual([...m.markers.keys()].sort(), Object.values(KEYS).sort(), "three markers, one per scope");
    // A second hourly run with the markers: the no-op (3 marker reads, nothing read, nothing written).
    m.log.selects.length = 0;
    m.log.markerReads.length = 0;
    const u0 = m.log.updates;
    const r3 = await O.runOrphanScrubAllScopes(m.opsFor);
    assert.deepEqual([m.log.markerReads, m.log.selects.length, m.log.updates - u0, r3.changed, r3.passes], [[KEYS.A, KEYS.B, KEYS.T], 0, 0, 0, 0], "markers set: 3 key reads, 0 events read, 0 UPDATE");
    assert.deepEqual(snap(m.rows), after, "a second write run is a no-op");
    ok("write run: exactly tenant A + tenant / unclassified B + the old tenant_deleted change; admin B, at / after CUTOFF2, linked, current tenant_deleted byte-identical; 3 markers; then the no-op");
  }
  // B drains APART: A's marker set, B's not → B is read and scrubbed; then the re-verify clears ONLY the scope that found rows.
  {
    const rows: MemRow[] = [{ ...tenantB, metadata: { ...(tenantB.metadata as object) }, id: memId(1), key: "b" }];
    const m = memStore(rows, { markers: new Map([[KEYS.A, "2026-12-18T05:00:00.000Z"], [KEYS.T, "2026-12-18T05:00:00.000Z"]]) });
    const r = await O.runOrphanScrubAllScopes(m.opsFor);
    assert.deepEqual([r.scopes.A.marker.action, r.scopes.B.changed, r.scopes.T.marker.action], ["drained", 1, "drained"], "A drained, B scrubbed apart");
    // Re-verify (04 UTC): every scope read; a planted B candidate → B's marker cleared, A's / T's re-recorded.
    m.markers.set(KEYS.B, "2026-12-18T06:00:00.000Z");
    m.rows.push({ ...tenantB, metadata: { ...(tenantB.metadata as object) }, id: memId(2), key: "b2" });
    const v = await O.runOrphanScrubAllScopes(m.opsFor, { verify: true });
    assert.deepEqual(m.log.cleared, [KEYS.B], "the re-verify clears only B's marker");
    assert.deepEqual(O.ORPHAN_SCOPES.map((s) => v.scopes[s].marker.action), ["recorded", "cleared", "recorded"]);
    ok("B drains apart from A (A's marker set, B read and scrubbed); the re-verify clears only the scope that found candidates");
  }
  // The budget is SHARED: A's 12 passes leave B and T unread; the next run takes them.
  {
    const cap = O.ORPHAN_EVENTS_SCRUB_CAP;
    const rows: MemRow[] = [];
    for (let k = 0; k < cap * O.ORPHAN_EVENTS_SCRUB_MAX_PASSES; k++) rows.push({ ...tenantB, createdAt: BEFORE_A, metadata: { name: "planted-name-8812" }, id: memId(k + 10), key: `a${k}` });
    rows.push({ ...tenantB, metadata: { name: "planted-name-8812" }, id: memId(1), key: "b" });
    rows.push({ ...tdOld, metadata: { ...(tdOld.metadata as object) }, id: memId(2), key: "t" });
    const m = memStore(rows);
    const r = await O.runOrphanScrubAllScopes(m.opsFor);
    assert.deepEqual([r.scopes.A.passes, r.scopes.A.stoppedBy, r.scopes.A.remaining], [12, "passes", 0], "A takes the 12 passes");
    assert.deepEqual([r.scopes.B.passes, r.scopes.B.stoppedBy, r.scopes.B.remaining, r.scopes.T.passes, r.scopes.T.stoppedBy], [0, "passes", null, 0, "passes"], "B and T: no pass left (shared cap)");
    assert.deepEqual([r.passes, r.stoppedBy], [12, "passes"]);
    assert.match(O.orphanScrubRunLineAll(r), new RegExp(`\\| ${O.ORPHAN_SCOPE_LABELS.B.replace(/[()]/g, "\\$&")}: 0 rows changed in \\d+ ms over 0 passes \\(remaining: not counted\\); BUDGET HIT: stopped at the 12-pass cap \\|`));
    const n = await O.runOrphanScrubAllScopes(m.opsFor);
    assert.deepEqual([n.scopes.B.changed, n.scopes.T.changed], [1, 1], "the next run takes B and T");
    // Shared TIME: 25 s a pass → A's 2 passes reach 45 s, B never starts.
    const clock = { t: 1_000_000 };
    const rows2: MemRow[] = [];
    for (let k = 0; k < cap * 3; k++) rows2.push({ ...tenantB, createdAt: BEFORE_A, metadata: { name: "x" }, id: memId(k + 10), key: `a${k}` });
    rows2.push({ ...tenantB, metadata: { name: "x" }, id: memId(1), key: "b" });
    const m2 = memStore(rows2, { clock, perPassMs: 25_000 });
    const r2 = await O.runOrphanScrubAllScopes(m2.opsFor, { clock: () => clock.t, routeStartMs: clock.t });
    assert.deepEqual([r2.scopes.A.passes, r2.scopes.A.stoppedBy, r2.scopes.B.passes, r2.scopes.B.stoppedBy, r2.elapsedMs], [2, "scrub-time", 0, "scrub-time", 50_000], "45 s of passes for the whole step");
    assert.equal(O.orphanScrubRunOverBudget(r2), true);
    ok("budget shared: A's 12 passes leave B / T unread (BUDGET HIT on their parts), the next run takes them; the 45 s count from the step's start");
  }

  // ── 6. the lines and the marker keys ─────────────────────────────────────
  {
    assert.equal(KEYS.A, "orphan_events_scrub_drained:2026-12-15T04:14:00.000Z", "A's key unchanged");
    assert.equal(KEYS.B, "orphan_events_scrub_drained:B:2026-12-15T04:14:00.000Z..2026-12-17T05:20:00.000Z", "B's key encodes its bounds");
    assert.equal(KEYS.T, "orphan_events_scrub_drained:tenant_deleted:deletedUserId,twilioReleased,twilioFailed", "T's key encodes its keep spec");
    const LA = O.ORPHAN_SCOPE_LABELS.A;
    const LB = O.ORPHAN_SCOPE_LABELS.B;
    const LT = O.ORPHAN_SCOPE_LABELS.T;
    assert.equal(
      O.orphanEventsSummary({ state: "counted", examined: 10, wouldChange: 4, unclassified: 1, total: 4, unclassifiedNames: [UNKNOWN], totalB: 37, totalT: 2, accountless: { total: 0, byName: [] } }),
      `orphan events to scrub: ${LA}: 4 in scope (would change 4, of which unclassified: 1 [some_future_event]; when on: ~1 pass of 5000, up to 12 per hourly run: ~1 hourly run); ${LB}: 37 in scope; ${LT}: 2 in scope; tenant events written without an account (last 24 h): 0`,
      "the count line: each scope's count",
    );
    const base = { state: "scrubbed" as const, unclassified: 0, unclassifiedNames: [], elapsedMs: 5, routeElapsedMs: 900, stoppedBy: null, verify: false };
    const run = {
      state: "scrubbed" as const,
      scopes: {
        A: { ...base, scope: "A" as const, changed: 0, remaining: 0, passes: 0, marker: { action: "drained" as const, at: "2026-12-18T05:00:00.000Z" } },
        B: { ...base, scope: "B" as const, changed: 37, unclassified: 2, unclassifiedNames: ["x_ev", "x_ev"], remaining: 0, passes: 1, marker: { action: "none" as const, at: null } },
        T: { ...base, scope: "T" as const, changed: 2, remaining: 0, passes: 1, marker: { action: "recorded" as const, at: "2026-12-18T05:00:01.000Z" } },
      },
      changed: 39,
      passes: 2,
      elapsedMs: 15,
      routeElapsedMs: 910,
      stoppedBy: null,
      verify: false,
    };
    assert.equal(
      O.orphanScrubRunLineAll(run),
      `Orphan events scrub (write): ${LA}: drained (marker 2026-12-18T05:00:00.000Z), nothing read | ${LB}: 37 rows changed in 5 ms over 1 pass (remaining: 0) | ${LT}: 2 rows changed in 5 ms over 1 pass (remaining: 0); scope drained: marker recorded (2026-12-18T05:00:01.000Z)`,
      "the admin line: each scope's part",
    );
    assert.equal(
      O.orphanEventsSummary(run),
      `orphan events scrubbed: ${LA}: 0 (of which unclassified: 0; remaining: 0); ${LB}: 37 (of which unclassified: 2 [x_ev]; remaining: 0); ${LT}: 2 (of which unclassified: 0; remaining: 0)`,
    );
    ok("lines: the count line and the admin line carry each scope; the summary; one marker key per scope (A's unchanged)");
  }

  // ── 7. the SQL, rendered (fake DB) ───────────────────────────────────────
  {
    const render = (q: unknown) => dialect.sqlToQuery(q as Parameters<typeof dialect.sqlToQuery>[0]);
    const param = (q: { sql: string; params: unknown[] }, re: RegExp) => {
      const m = re.exec(q.sql);
      assert.ok(m, `${re} in ${q.sql.slice(0, 200)}`);
      return String(q.params[Number(m[1]) - 1]);
    };
    const asIso = (v: string) => new Date(v).toISOString();
    const b = render(R.orphanScopeSql("B"));
    assert.match(b.sql, /"events"\."user_id" is null/);
    assert.equal(asIso(param(b, /"events"\."created_at" >= \$(\d+)/)), O.ORPHAN_EVENTS_CUTOFF.toISOString(), "B: >= CUTOFF");
    assert.equal(asIso(param(b, /"events"\."created_at" < \$(\d+)/)), O.ORPHAN_EVENTS_CUTOFF2.toISOString(), "B: < CUTOFF2");
    assert.doesNotMatch(b.sql, /<=/, "B: the upper bound is strict");
    // B's class filter: (an audit name) OR NOT (a kept name: the admin names of the table, or an admin prefix family off the table).
    const kept = /OR NOT \("events"\."event" IN \(([^)]*)\)/.exec(b.sql);
    assert.ok(kept, "B: OR NOT <message kept>");
    const keptNames = kept[1]!.split(",").map((ph) => String(b.params[Number(ph.trim().slice(1)) - 1]));
    assert.ok(keptNames.includes(ADMIN_EVENT), "the kept list holds the admin names (their rows are OUT of B)");
    assert.ok(!keptNames.includes(TENANT) && !keptNames.includes(WORKER_EVENT_UNCLASSIFIED), "never a tenant name nor the intake wrapper (their rows are IN B)");
    assert.deepEqual(keptNames, [...O.ORPHAN_MESSAGE_KEPT_LISTS.keptTableNames], "exactly the decision's kept list");
    const t = render(R.orphanScopeSql("T"));
    assert.equal(param(t, /"events"\."event" = \$(\d+)/), "tenant_deleted", "T: the one name");
    assert.match(t.sql, /"events"\."user_id" is not null or "events"\."created_at" >= \$\d+/, "T: the rows A / B cover are left to them");
    // Count-only reads each scope (the fake DB serves no row).
    fake.resetFakeDbOps();
    const c = await R.runOrphanEventsScrub("count");
    assert.ok(c.state === "counted" && Number.isInteger(c.scanTMs) && c.scanTMs! >= 0, "T's count timed (whole ms)");
    assert.deepEqual({ ...c, scanTMs: 0 }, { state: "counted", examined: 0, wouldChange: 0, unclassified: 0, total: 0, unclassifiedNames: [], totalB: 0, totalT: 0, scanTMs: 0, accountless: { total: 0, byName: [] } });
    const reads = fake.fakeDbOps().filter((o) => o.kind === "select" && o.table === "events").map((o) => render(o.whereArg).sql);
    assert.equal(reads.length, 5, "count-only: A's sample, A / B / T counts, the accountless count");
    assert.ok(reads.some((s) => s.includes(`"events"."created_at" >= `) && s.includes(`"events"."created_at" < `)), "B's count is read");
    assert.ok(reads.some((s) => /"events"\."event" = \$\d+ and \("events"\."user_id" is not null/.test(s)), "T's count is read");
    assert.ok(!fake.fakeDbOps().some((o) => o.kind === "update" || o.kind === "execute" || o.kind === "delete" || o.kind === "insert"), "count-only writes nothing");
    ok("SQL: B = user-less, >= CUTOFF, strict < CUTOFF2, NOT the admin lists; T = tenant_deleted, not A's / B's rows; count-only reads each scope and writes nothing");
  }

  // ── 8. T's scan duration (VP 17/12): on the 04 count line and the daily re-verify's admin line ──
  {
    const LT = O.ORPHAN_SCOPE_LABELS.T;
    const render = (q: unknown) => dialect.sqlToQuery(q as Parameters<typeof dialect.sqlToQuery>[0]).sql;
    const isTCount = (op: { kind: string; table: string | null; whereArg?: unknown }) =>
      op.kind === "select" && op.table === "events" && op.whereArg !== undefined && /"events"\."event" = \$\d+ and \("events"\."user_id" is not null/.test(render(op.whereArg));
    // COUNT-ONLY, injected clock: T's count read takes 37 ms → « … (scan 37 ms) ».
    const clock = { t: 5_000_000 };
    let tReads = 0;
    fake.setFakeDb((op) => {
      if (isTCount(op)) {
        tReads++;
        clock.t += 37;
        return [{ n: 2 }];
      }
      return [];
    });
    try {
      const c = await R.runOrphanEventsScrub("count", { clock: () => clock.t });
      assert.equal(tReads, 1, "presence: T's count read is the timed one");
      assert.ok(c.state === "counted");
      assert.deepEqual([c.totalT, c.scanTMs], [2, 37]);
      assert.ok(O.orphanEventsSummary(c).includes(`; ${LT}: 2 in scope (scan 37 ms); tenant events written without an account`), O.orphanEventsSummary(c));
      // T's read FAILS: « scan failed », never a throw; the other counts are still there.
      fake.setFakeDb((op) => {
        if (isTCount(op)) throw fake.drizzleQueryError("select count(*) from events", []);
        return [];
      });
      const f = await R.runOrphanEventsScrub("count", { clock: () => clock.t });
      assert.ok(f.state === "counted");
      assert.deepEqual([f.totalT, f.scanTMs, f.totalB], [null, null, 0]);
      assert.ok(O.orphanEventsSummary(f).includes(`; ${LT}: scan failed; tenant events written without an account`), O.orphanEventsSummary(f));
    } finally {
      fake.setFakeDb(() => []);
    }
    assert.equal(O.orphanScanCountPart(5, undefined), "5 in scope", "a hand-built result without a duration: no scan note");

    // WRITE, the daily re-verify (injected clock, 25 ms a SELECT): T's part says « (scan 25 ms) »; scanMs in the metadata.
    const mk = (key: string, r: Row, i: number) => ({ ...r, metadata: JSON.parse(JSON.stringify(r.metadata)), id: memId(i), key });
    const rows = [mk("t", tdOld, 1)];
    const wclock = { t: 9_000_000 };
    const m = memStore(rows, { clock: wclock, perPassMs: 25 });
    fake.resetFakeDbOps();
    const v = (await R.runOrphanEventsScrub("on", { opsFor: m.opsFor, clock: () => wclock.t, verify: true })) as import("../../lib/events/orphan-scrub").OrphanEventsWriteRun;
    assert.deepEqual([v.scopes.A.scanMs, v.scopes.B.scanMs, v.scopes.T.scanMs, v.scopes.T.changed], [25, 25, 25, 1]);
    const line = fake.fakeDbOps().filter((o) => o.kind === "insert" && o.table === "events").map((o) => o.values as { message: string; metadata: { scopes: Record<string, { scanMs: number | null }> } });
    assert.equal(line.length, 1);
    assert.ok(line[0]!.message.includes(` | ${LT}: 1 row changed in 25 ms over 1 pass (remaining: 0) (scan 25 ms); tenant events written`), line[0]!.message);
    assert.ok(!line[0]!.message.split(" | ")[0]!.includes("(scan"), "A's / B's parts: no scan note (T's full scan only)");
    assert.equal(line[0]!.metadata.scopes.T!.scanMs, 25, "scanMs in the metadata");
    // The same run hourly (not the re-verify): no scan note on the line; still in the metadata.
    const m2 = memStore([mk("t2", tdOld, 2)], { clock: wclock, perPassMs: 25 });
    const h = (await R.runOrphanEventsScrub("on", { opsFor: m2.opsFor, clock: () => wclock.t })) as import("../../lib/events/orphan-scrub").OrphanEventsWriteRun;
    assert.ok(!O.orphanScrubRunLineAll(h).includes("(scan"), "hourly: no scan note");
    assert.equal(h.scopes.T.scanMs, 25);
    ok("T's scan time: « (scan 37 ms) » on the count line (injected clock), « scan failed » on a read error (no throw); « (scan 25 ms) » on the re-verify's T part only, scanMs in the metadata");
  }

  assert.equal(networkAttempts, 0, "no network attempt");
  console.log(`orphan-events-scrub-scope-b: all assertions passed (${groups} groups)`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

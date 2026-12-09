// The admin alert of a failing voice-agent tool (lib/agent/tool-outcome-alert.ts),
// fed by the worker's `tool_outcome` events through /api/events:
//   0. PROBE: a failing write IS captured by the test's alert sink (the
//      sensor sees a presence before any "no alert" is asserted);
//   1. reads (STATE-BASED per account × family): 2 within 30 min → nothing;
//      the 3rd → ONE warning alert; 3 spread over 30 min or more → nothing;
//   2. writes: EVERY failing write alerts at once, critical (quiet hours
//      ignored), deduped per account × family per UTC hour; never muted by an
//      announced read failure;
//   3. ONE daily reminder at +24 h for an announced failure, nothing before;
//   4. « OK again » on the first done after an announced failure, NOT on a
//      done without one (pending reads included);
//   5. 'repeat' kinds are ignored (reads and writes);
//   6. families and accounts are independent;
//   7. a send that doesn't go out leaves the state as it was;
//   8. fail-open: state read / write / alert throws → never thrown; an
//      unreadable account state never mutes a write; an unreadable hour row →
//      the per-account write alert, still one per account per hour;
//   9. the done path reads the state at most once an hour per account × family;
//  10. unknown family / access / outcome / kind → stored as "other", ignored
//      by the state machine (no state key, no alert);
//  13. the global write collapse: in one UTC hour, accounts 1-3 each alert,
//      the 4th → ONE « unconfirmed writes on several accounts: 4 », the 5th →
//      nothing, the next hour → per-account again; the same account twice → one;
//  11. the intake (POST /api/events): the same answer as before, the stored
//      row carries EXACTLY { family, access, outcome[, kind] } and a fixed
//      message (no caller data), and a throwing / hanging handler neither
//      changes nor delays the answer;
//  12. the event is ADMIN-ONLY (a tenant's read is denied) and kept under its
//      own name at intake; the alerts carry no caller data.
// Mock data only: in-memory stores, a mock ledger, a simulated clock, no DB,
// no network.
// Run with:  TZ=UTC npx tsx scripts/tests/tool-outcome-alert.test.ts

import assert from "node:assert/strict";

// No database and no alert channel in this process: nothing can be sent.
delete process.env.DATABASE_URL;
for (const k of Object.keys(process.env)) {
  if (/^(RESEND|TWILIO|WHATSAPP|ADMIN_ALERT)/.test(k)) delete process.env[k];
}
process.env.INTERNAL_SECRET = "test-internal-secret";
globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const HOUR = 3_600_000;
const MIN = 60_000;
// A fixed instant (12:00 UTC = 14:00 in Jerusalem), never the wall clock.
const T0 = Date.parse("2026-12-09T12:00:00Z");
const CALLER = "+15550001111";
const CALLER_NAME = "Mock Caller Name";

type AlertArgs = Parameters<typeof import("../../lib/alerts").alertAdmins>[0];

let finished = false;

async function main() {
  const m = await import("../../lib/agent/tool-outcome-alert");
  const {
    TOOL_OUTCOME_EVENT,
    decideToolOutcomeAlert,
    decideWriteAlert,
    onToolOutcome,
    sanitizeToolOutcome,
    toolOutcomeDeps,
    toolOutcomeFailedAlertKey,
    toolOutcomeWriteAlertKey,
    toolOutcomeWriteCollapseKey,
    toolOutcomeWriteHourKey,
    toolOutcomeStateKey,
    resetToolOutcomeOkMemo,
    toolOutcomeAlertsSettled,
    forgetToolOutcomeAlertsInFlight,
  } = m;
  type State = import("../../lib/agent/tool-outcome-alert").ToolOutcomeState;
  type HourState = import("../../lib/agent/tool-outcome-alert").WriteHourState;
  type Fields = import("../../lib/agent/tool-outcome-alert").ToolOutcomeFields;
  type Fam = import("../../lib/agent/tool-outcome-alert").ToolFamily;

  assert.equal(TOOL_OUTCOME_EVENT, "tool_outcome");

  const sent: AlertArgs[] = [];
  const states = new Map<string, State>();
  const hours = new Map<string, HourState>();
  // A mock ledger with alertAdmins' semantics: one send per key per dedupMs,
  // recorded only when it goes out.
  const ledger = new Map<string, number>();
  let deliver = true;
  let reads = 0;
  let now = T0;
  const key = (u: string, f: string) => toolOutcomeStateKey(u, f as Fam);
  const store = {
    read: async (u: string, f: Fam) => {
      reads++;
      return states.get(key(u, f)) ?? null;
    },
    write: async (u: string, f: Fam, st: State) => void states.set(key(u, f), structuredClone(st)),
    clear: async (u: string, f: Fam) => void states.delete(key(u, f)),
  };
  const hourStore = {
    read: async (k: string) => structuredClone(hours.get(k) ?? null),
    write: async (k: string, st: HourState) => void hours.set(k, structuredClone(st)),
  };
  const alert = async (a: AlertArgs) => {
    if (!deliver) return false;
    const last = ledger.get(a.key);
    if (last !== undefined && now - last < a.dedupMs) return false;
    ledger.set(a.key, now);
    sent.push({ ...a });
    return true;
  };
  const deps = { alert, state: store, writeHour: hourStore, now: () => now };
  const reset = () => {
    sent.length = 0;
    states.clear();
    hours.clear();
    ledger.clear();
    resetToolOutcomeOkMemo();
  };
  const fields = (f: Partial<Fields> & Pick<Fields, "family" | "access" | "outcome">): Fields => ({ ...f });
  const ev = (userId: string, f: Fields) => onToolOutcome({ userId, fields: f }, deps);
  const calRead = fields({ family: "calendar", access: "read", outcome: "not_known", kind: "timeout" });
  const calWrite = fields({ family: "calendar", access: "write", outcome: "not_known", kind: "5xx" });
  const calDone = fields({ family: "calendar", access: "read", outcome: "done" });
  const write = (family: Fam, kind: Fields["kind"] = "thrown") => fields({ family, access: "write", outcome: "not_known", kind });

  const warn = console.warn;
  const logs: string[] = [];
  console.warn = (...a: unknown[]) => void logs.push(a.map(String).join(" "));
  try {
    reset();

    // ── 0. Probe ─────────────────────────────────────────────────────────
    await ev("acc-a", calWrite);
    assert.equal(sent.length, 1, "probe: the sink captures a failing write");
    assert.deepEqual(
      { key: sent[0].key, subject: sent[0].subject, severity: sent[0].severity, dedupMs: sent[0].dedupMs },
      { key: "tool_outcome_write_failed:acc-a:calendar:2026-12-09T12", subject: "Agent calendar tool failing (write)", severity: "critical", dedupMs: HOUR },
    );
    assert.equal(toolOutcomeWriteAlertKey("acc-a", "calendar", T0), sent[0].key);
    assert.match(sent[0].body, /account acc-a/);
    assert.match(sent[0].body, /5xx/);
    assert.deepEqual(states.get(key("acc-a", "calendar")), { pendingReads: [], failingSince: T0, lastAlertAt: T0, access: "write", kinds: ["5xx"] });
    assert.deepEqual(hours.get(toolOutcomeWriteHourKey(T0)), { alerted: ["acc-a:calendar"], collapsedAt: null });
    console.log("ok: 0. probe: a failing write → ONE critical « failing (write) » alert in the sink, the account state + the hour row stored");

    // ── 1. Reads: the 3-in-30-min threshold ─────────────────────────────
    reset();
    now = T0;
    await ev("acc-r", calRead);
    now = T0 + 10 * MIN;
    await ev("acc-r", fields({ family: "calendar", access: "read", outcome: "not_known", kind: "5xx" }));
    assert.equal(sent.length, 0, "2 reads within 30 min → nothing");
    assert.equal(states.get(key("acc-r", "calendar"))?.pendingReads.length, 2, "the 2 pending reads are kept");
    now = T0 + 29 * MIN;
    await ev("acc-r", calRead);
    assert.equal(sent.length, 1, "the 3rd read within 30 min → ONE alert");
    assert.deepEqual([sent[0].key, sent[0].subject, sent[0].severity], [toolOutcomeFailedAlertKey("acc-r", "calendar"), "Agent calendar tool failing (read)", "warning"]);
    assert.match(sent[0].body, /3 times within 30 minutes/);
    assert.match(sent[0].body, /timeout, 5xx/);
    assert.equal(states.get(key("acc-r", "calendar"))!.failingSince, T0, "failing since the first of the 3");
    now = T0 + 31 * MIN;
    for (let i = 0; i < 10; i++) await ev("acc-r", calRead);
    assert.equal(sent.length, 1, "more reads while announced → nothing");
    sent.length = 0;
    for (const t of [0, 20, 40, 60, 80]) {
      now = T0 + 2 * HOUR + t * MIN;
      await ev("acc-s", calRead);
    }
    assert.equal(sent.length, 0, "reads 20 min apart (never 3 within 30 min) → nothing");
    assert.ok(states.get(key("acc-s", "calendar"))!.pendingReads.length <= 2, "the window drops the old reads");
    now = T0 + 5 * HOUR;
    await ev("acc-t", calRead);
    now += 15 * MIN;
    await ev("acc-t", calRead);
    now += 15 * MIN;
    await ev("acc-t", calRead);
    assert.equal(sent.length, 0, "3 reads spanning exactly 30 min → nothing (strictly within)");
    console.log("ok: 1. reads: 2 in 30 min → nothing; the 3rd → ONE warning alert; spread ≥ 30 min → nothing");

    // ── 2. Writes ────────────────────────────────────────────────────────
    reset();
    now = T0;
    await ev("acc-w", calWrite);
    assert.equal(sent.length, 1, "the first write → ONE alert at once");
    now = T0 + 5 * MIN;
    await ev("acc-w", calWrite);
    now = T0 + 59 * MIN;
    await ev("acc-w", calWrite);
    assert.equal(sent.length, 1, "more writes in the same UTC hour → nothing");
    now = T0 + 60 * MIN;
    await ev("acc-w", calWrite);
    assert.equal(sent.length, 2, "the next UTC hour → the write alerts again");
    assert.equal(sent[1].key, "tool_outcome_write_failed:acc-w:calendar:2026-12-09T13");
    assert.equal(sent[1].severity, "critical");
    // (A) an announced READ failure never mutes a write.
    reset();
    now = T0;
    for (let i = 0; i < 3; i++) await ev("acc-ra", calRead);
    assert.equal(sent.length, 1, "probe: the read failure is announced");
    now = T0 + 2 * MIN;
    await ev("acc-ra", calWrite);
    assert.equal(sent.length, 2, "a write while a read failure is announced → its own alert at once");
    assert.equal(sent[1].severity, "critical");
    assert.equal(states.get(key("acc-ra", "calendar"))!.access, "read", "the announced read state is kept as it was");
    console.log("ok: 2. writes: every failing write alerts at once (critical), one per account × family per UTC hour; never muted by a read failure");

    // ── 3. The daily reminder ───────────────────────────────────────────
    reset();
    now = T0;
    for (let i = 0; i < 3; i++) await ev("acc-d", calRead);
    sent.length = 0;
    for (let t = 30 * MIN; t < 24 * HOUR; t += 30 * MIN) {
      now = T0 + t;
      await ev("acc-d", fields({ family: "calendar", access: "read", outcome: "not_known", kind: "5xx" }));
    }
    assert.equal(sent.length, 0, "before +24 h → nothing");
    now = T0 + 24 * HOUR;
    await ev("acc-d", fields({ family: "calendar", access: "read", outcome: "not_known", kind: "5xx" }));
    assert.equal(sent.length, 1, "+24 h → ONE reminder");
    assert.equal(sent[0].key, "tool_outcome_failed_reminder:acc-d:calendar:2026-12-10");
    assert.equal(sent[0].subject, "Agent calendar tool still failing since 2026-12-09 12:00 UTC");
    assert.equal(sent[0].severity, "warning");
    assert.match(sent[0].body, /timeout, 5xx/, "the reminder names the kinds seen");
    for (let t = 24 * HOUR + 5 * MIN; t < 48 * HOUR; t += 30 * MIN) {
      now = T0 + t;
      await ev("acc-d", calRead);
    }
    assert.equal(sent.length, 1, "a day of failures after the reminder → nothing more");
    now = T0 + 48 * HOUR;
    await ev("acc-d", calRead);
    assert.equal(sent.length, 2, "the next day → the next reminder");
    console.log("ok: 3. ONE daily reminder at +24 h, nothing in between");

    // ── 4. « OK again » ────────────────────────────────────────────────
    sent.length = 0;
    now = T0 + 49 * HOUR;
    await ev("acc-d", calDone);
    assert.equal(sent.length, 1, "the first done after an announced failure → ONE « OK again »");
    assert.equal(sent[0].subject, "Agent calendar tool OK again");
    assert.equal(sent[0].severity, "info");
    assert.equal(states.has(key("acc-d", "calendar")), false, "the state is cleared");
    await ev("acc-d", calDone);
    assert.equal(sent.length, 1, "a second done → nothing");
    sent.length = 0;
    resetToolOutcomeOkMemo();
    await ev("acc-n", calDone);
    await ev("acc-p", calRead);
    await ev("acc-p", calRead);
    await ev("acc-p", calDone);
    assert.equal(sent.length, 0, "done without an announced failure → nothing");
    // After a write alert, too.
    now = T0 + 50 * HOUR;
    await ev("acc-n", calWrite);
    sent.length = 0;
    await ev("acc-n", calDone);
    assert.deepEqual(sent.map((s) => s.subject), ["Agent calendar tool OK again"], "a done after a write alert → « OK again »");
    console.log("ok: 4. « OK again » on the first done after an alert (read or write); NOT on a done without one");

    // ── 5. 'repeat' ignored ──────────────────────────────────────────────
    reset();
    const rep = (access: "read" | "write") => fields({ family: "orders", access, outcome: "not_known", kind: "repeat" });
    for (let i = 0; i < 5; i++) await ev("acc-x", rep("read"));
    await ev("acc-x", rep("write"));
    assert.equal(sent.length, 0, "'repeat' reads and writes → nothing");
    assert.equal(states.has(key("acc-x", "orders")), false, "'repeat' never touches the state");
    assert.equal(hours.size, 0, "… nor the hour row");
    await ev("acc-x", fields({ family: "orders", access: "read", outcome: "not_known", kind: "4xx" }));
    await ev("acc-x", rep("read"));
    await ev("acc-x", fields({ family: "orders", access: "read", outcome: "not_known", kind: "4xx" }));
    assert.equal(sent.length, 0, "2 real reads + a repeat → still below the threshold");
    console.log("ok: 5. 'repeat' kinds count for nothing (reads and writes)");

    // ── 6. Independent families and accounts ────────────────────────────
    reset();
    for (let i = 0; i < 2; i++) {
      await ev("acc-1", fields({ family: "calendar", access: "read", outcome: "not_known", kind: "timeout" }));
      await ev("acc-1", fields({ family: "contacts", access: "read", outcome: "not_known", kind: "timeout" }));
      await ev("acc-2", fields({ family: "calendar", access: "read", outcome: "not_known", kind: "timeout" }));
    }
    assert.equal(sent.length, 0, "2 + 2 + 2 reads over two families and two accounts → nothing");
    await ev("acc-1", write("orders"));
    assert.deepEqual(sent.map((s) => s.key), [toolOutcomeWriteAlertKey("acc-1", "orders", now)]);
    await ev("acc-1", write("calendar"));
    await ev("acc-2", write("orders"));
    assert.equal(sent.length, 3, "another family / another account → its own write alert");
    await ev("acc-1", fields({ family: "calendar", access: "read", outcome: "done" }));
    assert.ok(states.has(key("acc-1", "orders")), "a calendar done never recovers the orders failure");
    console.log("ok: 6. families and accounts are independent");

    // ── 7. A send that doesn't go out keeps the state ───────────────────
    reset();
    deliver = false;
    await ev("acc-q", calWrite);
    assert.equal(states.has(key("acc-q", "calendar")), false, "a write alert not delivered → nothing announced");
    assert.equal(hours.size, 0, "… and the hour row untouched");
    deliver = true;
    await ev("acc-q", calWrite);
    assert.equal(sent.length, 1, "the next failure sends it");
    deliver = false;
    await ev("acc-q", calDone);
    assert.ok(states.has(key("acc-q", "calendar")), "« OK again » not delivered → the state stays");
    deliver = true;
    await ev("acc-q", calDone);
    assert.equal(sent.length, 2, "the next done sends « OK again »");
    sent.length = 0;
    await ev("acc-q2", calRead);
    await ev("acc-q2", calRead);
    deliver = false;
    await ev("acc-q2", calRead);
    assert.equal(states.get(key("acc-q2", "calendar"))!.pendingReads.length, 2, "undelivered 3rd read → the state as it was");
    deliver = true;
    await ev("acc-q2", calRead);
    assert.equal(sent.length, 1, "the next read retries and alerts");
    console.log("ok: 7. an undelivered send (quiet hours) keeps the state: the next event retries");

    // ── 8. Fail-open ─────────────────────────────────────────────────────
    reset();
    const SECRET = `${CALLER} secret-detail`;
    const boom = async () => {
      throw new Error(SECRET);
    };
    const broken = { read: boom, write: boom, clear: boom };
    const brokenDeps = { ...deps, state: broken };
    await onToolOutcome({ userId: "acc-f", fields: calWrite }, brokenDeps);
    assert.equal(sent.length, 1, "account state unreadable → the write alert anyway");
    assert.equal(sent[0].key, toolOutcomeWriteAlertKey("acc-f", "calendar", now));
    for (let i = 0; i < 4; i++) await onToolOutcome({ userId: "acc-f", fields: calRead }, brokenDeps);
    await onToolOutcome({ userId: "acc-f", fields: calDone }, brokenDeps);
    assert.equal(sent.length, 1, "account state unreadable on reads / done → nothing (cannot count)");
    // The hour row unreadable: the per-account path, one per account per hour.
    sent.length = 0;
    const noHour = { ...deps, writeHour: { read: boom, write: boom } };
    await onToolOutcome({ userId: "acc-h", fields: calWrite }, noHour);
    await onToolOutcome({ userId: "acc-h", fields: calWrite }, noHour);
    assert.deepEqual(sent.map((s) => s.key), [toolOutcomeWriteAlertKey("acc-h", "calendar", now)], "hour row unreadable → the per-account alert, once per account per hour");
    // The hour row write failing after a sent alert is swallowed.
    await onToolOutcome({ userId: "acc-h2", fields: calWrite }, { ...deps, writeHour: { ...hourStore, write: boom } });
    assert.equal(sent.length, 2);
    await onToolOutcome({ userId: "acc-f", fields: write("orders") }, { ...deps, state: { ...store, write: boom } });
    assert.equal(sent.length, 3, "an account state write failure after a sent alert is swallowed");
    await onToolOutcome({ userId: "acc-f2", fields: calWrite }, { ...deps, alert: boom });
    await onToolOutcome({ userId: "acc-f3", fields: write("contacts") }, { ...deps, writeHour: { ...hourStore, read: () => { throw new Error(SECRET); } } });
    await onToolOutcome({ userId: "acc-f4", fields: calRead }, { ...deps, state: { ...store, read: () => { throw new Error(SECRET); } } });
    for (const l of logs) assert.ok(!l.includes("secret") && !l.includes(CALLER), `logs carry the class only: ${l}`);
    console.log("ok: 8. fail-open: unreadable account state never mutes a write; unreadable hour row → per-account (1/h); write / alert / sync throws swallowed");

    // ── 9. The done path's reads ────────────────────────────────────────
    reset();
    reads = 0;
    now = T0 + 10 * 24 * HOUR;
    for (let i = 0; i < 12; i++) {
      now += 5 * MIN;
      await ev("acc-m", calDone);
    }
    assert.equal(reads, 1, "12 dones in an hour → ONE state read");
    now += HOUR;
    await ev("acc-m", calDone);
    assert.equal(reads, 2, "an hour later → one more read");
    await ev("acc-m", fields({ family: "contacts", access: "read", outcome: "done" }));
    assert.equal(reads, 3, "another family has its own memo");
    states.set(key("acc-m", "calendar"), { pendingReads: [], failingSince: now, lastAlertAt: now, access: "read", kinds: [] });
    sent.length = 0;
    now += HOUR;
    await ev("acc-m", calDone);
    assert.equal(sent.length, 1, "another process's failure → « OK again » within the hour");
    await ev("acc-m", calWrite);
    reads = 0;
    await ev("acc-m", calDone);
    assert.equal(reads, 1, "after a failure in this process the next done reads the state");
    console.log("ok: 9. done path: ≤ 1 state read per account × family per hour; a local failure drops the memo");

    // ── 10. Unknown values ──────────────────────────────────────────────
    reset();
    now = T0 + 20 * 24 * HOUR;
    const unknownFamily = sanitizeToolOutcome({ family: "payments", access: "write", outcome: "not_known", kind: "5xx" });
    assert.deepEqual(unknownFamily, { family: "other", access: "write", outcome: "not_known", kind: "5xx" });
    const unknownOutcome = sanitizeToolOutcome({ family: "calendar", access: "write", outcome: "exploded", kind: "5xx" });
    assert.deepEqual(unknownOutcome, { family: "calendar", access: "write", outcome: "other", kind: "5xx" });
    assert.deepEqual(sanitizeToolOutcome({ family: "calendar", access: "delete", outcome: "not_known" }), { family: "calendar", access: "other", outcome: "not_known" });
    assert.deepEqual(sanitizeToolOutcome({ family: "calendar", access: "read", outcome: "not_known", kind: "weird" }), { family: "calendar", access: "read", outcome: "not_known", kind: "other" });
    assert.deepEqual(sanitizeToolOutcome(undefined), { family: "other", access: "other", outcome: "other" });
    assert.deepEqual(sanitizeToolOutcome({ family: ["calendar"], access: { a: 1 }, outcome: 7, kind: null }), { family: "other", access: "other", outcome: "other" });
    for (let i = 0; i < 3; i++) {
      await ev("acc-u", unknownFamily);
      await ev("acc-u", unknownOutcome);
      await ev("acc-u", sanitizeToolOutcome({ family: "calendar", access: "delete", outcome: "not_known" }));
    }
    assert.equal(sent.length, 0, "unknown family / outcome / access → no alert");
    assert.deepEqual([...states.keys(), ...hours.keys()], [], "… and no state key at all (no « other » key, no hour row)");
    assert.deepEqual(decideToolOutcomeAlert(null, { userId: "acc-u", fields: unknownFamily }, T0), {});
    assert.deepEqual(decideToolOutcomeAlert(null, { userId: "acc-u", fields: unknownOutcome }, T0), {});
    await ev("acc-u", sanitizeToolOutcome({ family: "calendar", access: "write", outcome: "not_known", kind: "weird" }));
    assert.equal(sent.length, 1, "probe: a known family / access / outcome with an unknown kind → the alert, kind « other »");
    assert.match(sent[0].body, /\(other\)/);
    console.log("ok: 10. unknown family / access / outcome → « other », ignored (no state, no alert); unknown kind → « other », counted");

    // ── 13. The global write collapse ───────────────────────────────────
    reset();
    const H0 = Date.parse("2026-12-11T21:00:00Z"); // 23:00 in Jerusalem: quiet hours, writes still go
    now = H0 + 5 * MIN;
    for (const u of ["acc-c1", "acc-c2", "acc-c3"]) await ev(u, write("calendar"));
    assert.deepEqual(sent.map((s) => s.key), ["acc-c1", "acc-c2", "acc-c3"].map((u) => toolOutcomeWriteAlertKey(u, "calendar", now)), "accounts 1-3 → their own alert each");
    await ev("acc-c1", write("calendar"));
    assert.equal(sent.length, 3, "the same account twice in the hour → one");
    await ev("acc-c2", write("orders"));
    assert.equal(sent.length, 4, "an already counted account's other family → its own alert (not a new account)");
    now = H0 + 20 * MIN;
    await ev("acc-c4", write("contacts"));
    assert.equal(sent.length, 5, "account 4 → ONE alert");
    assert.deepEqual(
      [sent[4].key, sent[4].subject, sent[4].severity, sent[4].dedupMs],
      [toolOutcomeWriteCollapseKey(now), "Unconfirmed writes on several accounts: 4", "critical", HOUR],
      "… the collapse alert, not account 4's own",
    );
    assert.equal(toolOutcomeWriteCollapseKey(now), "tool_outcome_write_collapse:2026-12-11T21");
    assert.match(sent[4].body, /acc-c1, acc-c2, acc-c3, acc-c4/);
    assert.equal(states.has(key("acc-c4", "contacts")), false, "a collapsed account gets no per-account state");
    now = H0 + 40 * MIN;
    await ev("acc-c5", write("calendar"));
    await ev("acc-c6", write("orders"));
    await ev("acc-c1", write("contacts"));
    await ev("acc-c4", write("contacts"));
    assert.equal(sent.length, 5, "account 5+ (and any write) after the collapse → nothing until the next hour");
    assert.equal(hours.get(toolOutcomeWriteHourKey(now))!.collapsedAt, H0 + 20 * MIN);
    now = H0 + HOUR + MIN;
    await ev("acc-c5", write("calendar"));
    assert.equal(sent.length, 6, "the next hour → per-account again");
    assert.equal(sent[5].key, toolOutcomeWriteAlertKey("acc-c5", "calendar", now));
    // A collapse send that doesn't go out: the hour row unchanged, the next account retries it.
    reset();
    now = H0 + 3 * HOUR;
    for (const u of ["acc-d1", "acc-d2", "acc-d3"]) await ev(u, write("calendar"));
    deliver = false;
    await ev("acc-d4", write("calendar"));
    assert.equal(hours.get(toolOutcomeWriteHourKey(now))!.collapsedAt, null, "an undelivered collapse leaves the hour row");
    deliver = true;
    await ev("acc-d5", write("calendar"));
    assert.equal(sent.at(-1)!.subject, "Unconfirmed writes on several accounts: 4", "the next account sends the collapse, the count at send time");
    // The pure function, at a fixed instant.
    const hr = { alerted: ["a:calendar", "b:calendar", "c:orders"], collapsedAt: null };
    const d4 = decideWriteAlert(hr, { userId: "d", fields: write("calendar") }, H0);
    assert.equal(d4.perAccount, false);
    assert.equal(d4.alert!.subject, "Unconfirmed writes on several accounts: 4");
    assert.deepEqual(d4.next, { alerted: [...hr.alerted, "d:calendar"], collapsedAt: H0 });
    assert.deepEqual(decideWriteAlert(d4.next!, { userId: "e", fields: write("calendar") }, H0), { perAccount: false });
    assert.equal(decideWriteAlert(hr, { userId: "a", fields: write("orders") }, H0).perAccount, true);
    assert.deepEqual(decideWriteAlert(hr, { userId: "a", fields: write("calendar") }, H0), { perAccount: false });
    console.log("ok: 13. collapse: accounts 1-3 alert, the 4th → ONE « several accounts: 4 », the 5th → nothing, the next hour → per-account; same account twice → one");

    // ── 12b. No caller data in any alert ────────────────────────────────
    for (const s of sent) {
      for (const bad of [CALLER, CALLER_NAME, "secret", "1555"]) assert.ok(!s.subject.includes(bad) && !s.body.includes(bad), `no caller data in an alert (${bad})`);
    }
  } finally {
    console.warn = warn;
    resetToolOutcomeOkMemo();
  }

  // ── 11. The intake ─────────────────────────────────────────────────────
  {
    const { POST } = await import("../../app/api/events/route");
    const { NextRequest } = await import("next/server");
    const post = (body: unknown) =>
      POST(
        new NextRequest("http://localhost/api/events", {
          method: "POST",
          headers: { "content-type": "application/json", "x-internal-secret": "test-internal-secret" },
          body: JSON.stringify(body),
        }),
      );
    // The stored copy is mirrored to stdout by logEvent (no DB here): capture it.
    const mirrored: Array<{ tag: string; message: string; metadata: Record<string, unknown> }> = [];
    const saved = { log: console.log, warn: console.warn, error: console.error };
    const capture = (...a: unknown[]) => {
      if (typeof a[0] === "string" && a[0].startsWith("[agent:")) mirrored.push({ tag: a[0], message: String(a[1]), metadata: a[2] as Record<string, unknown> });
    };
    const savedDeps = { ...toolOutcomeDeps };
    const handled: string[] = [];
    console.log = capture;
    console.warn = capture;
    console.error = capture;
    try {
      toolOutcomeDeps.now = () => T0;
      toolOutcomeDeps.alert = async () => true;
      toolOutcomeDeps.state = {
        read: async (u: string, f: Fam) => {
          handled.push(`${u}:${f}`);
          return null;
        },
        write: async () => {},
        clear: async () => {},
      };
      toolOutcomeDeps.writeHour = { read: async () => null, write: async () => {} };
      resetToolOutcomeOkMemo();
      const posted = {
        source: "agent",
        event: "tool_outcome",
        message: `calendar read failed for ${CALLER} (${CALLER_NAME}) at 2026-12-10 09:30`,
        level: "warn",
        userId: "acc-route",
        metadata: {
          family: "calendar",
          access: "read",
          outcome: "not_known",
          kind: "timeout",
          callerNumber: CALLER,
          callerName: CALLER_NAME,
          appointmentTime: "2026-12-10T09:30:00Z",
          body: { phone: CALLER },
          toNumber: "+15550002222",
        },
      };
      const base = await post({ source: "agent", event: "call_started", message: "x", userId: "acc-route" });
      const baseline = { status: base.status, body: await base.json() };
      assert.deepEqual(baseline, { status: 200, body: { ok: true } });

      const res = await post(posted);
      assert.deepEqual({ status: res.status, body: await res.json() }, baseline, "the worker gets the same answer");
      await toolOutcomeAlertsSettled();
      assert.deepEqual(handled, ["acc-route:calendar"], "probe: the state handler is reached with the account × family");
      const row = mirrored.find((r) => r.tag === "[agent:tool_outcome]");
      assert.ok(row, "the event is stored under its own name");
      assert.deepEqual(Object.keys(row.metadata).sort(), ["access", "family", "kind", "outcome"], "EXACTLY family / access / outcome / kind: every extra key dropped");
      assert.deepEqual(row.metadata, { family: "calendar", access: "read", outcome: "not_known", kind: "timeout" });
      assert.equal(row.message, "tool outcome: calendar read not_known (timeout)", "a fixed message, never the posted one");
      for (const bad of [CALLER, "0001111", CALLER_NAME, "09:30"]) assert.ok(!JSON.stringify(row).includes(bad), `no caller data stored (${bad})`);

      mirrored.length = 0;
      await post({ source: "agent", event: "tool_outcome", message: "m", level: "info", userId: "acc-route", metadata: { family: "contacts", access: "read", outcome: "done", note: "x" } });
      assert.deepEqual(mirrored.find((r) => r.tag === "[agent:tool_outcome]")!.metadata, { family: "contacts", access: "read", outcome: "done" });

      mirrored.length = 0;
      handled.length = 0;
      for (const md of [
        { family: "payments", access: "write", outcome: "not_known", kind: "5xx" },
        { family: "calendar", access: "write", outcome: "exploded", kind: "5xx" },
      ]) {
        const r = await post({ ...posted, metadata: md });
        assert.deepEqual({ status: r.status, body: await r.json() }, baseline);
      }
      await toolOutcomeAlertsSettled();
      assert.deepEqual(
        mirrored.filter((r) => r.tag === "[agent:tool_outcome]").map((r) => r.metadata),
        [
          { family: "other", access: "write", outcome: "not_known", kind: "5xx" },
          { family: "calendar", access: "write", outcome: "other", kind: "5xx" },
        ],
        "unknown values are stored as « other », never as a new name",
      );
      assert.deepEqual(handled, [], "… and never reach the state store");

      handled.length = 0;
      await post({ ...posted, userId: undefined, metadata: { ...posted.metadata, origin: { userId: "acc-origin" } } });
      await toolOutcomeAlertsSettled();
      assert.deepEqual(handled, ["acc-origin:calendar"], "the account resolved from metadata.origin.userId");

      const boom = async () => {
        throw new Error("mock failure");
      };
      toolOutcomeDeps.state = { read: boom, write: boom, clear: boom };
      toolOutcomeDeps.writeHour = { read: boom, write: boom };
      toolOutcomeDeps.alert = boom;
      const thr = await post({ ...posted, metadata: { family: "orders", access: "write", outcome: "not_known", kind: "thrown" } });
      assert.deepEqual({ status: thr.status, body: await thr.json() }, baseline, "a throwing handler → the same answer");
      await toolOutcomeAlertsSettled();
      toolOutcomeDeps.state = {
        read: () => {
          throw new Error("mock SYNC state read failure");
        },
        write: async () => {},
        clear: async () => {},
      };
      const syncThr = await post(posted);
      assert.deepEqual({ status: syncThr.status, body: await syncThr.json() }, baseline, "a synchronously throwing handler → the same answer");
      await toolOutcomeAlertsSettled();

      const HANG = () => new Promise<never>(() => {});
      assert.equal(await within(HANG(), 50), "timeout", "probe: the timing sensor reports a hang");
      let hung = 0;
      const hang = () => {
        hung++;
        return HANG();
      };
      toolOutcomeDeps.state = { read: hang, write: HANG, clear: HANG };
      toolOutcomeDeps.writeHour = { read: hang, write: HANG };
      toolOutcomeDeps.alert = HANG;
      const started = Date.now();
      for (const md of [posted.metadata, { family: "orders", access: "write", outcome: "not_known" }, { family: "contacts", access: "read", outcome: "done" }]) {
        const r = await within(post({ ...posted, metadata: md }), 200);
        assert.notEqual(r, "timeout", "a hanging handler never delays the answer (< 200 ms)");
        assert.deepEqual({ status: (r as Response).status, body: await (r as Response).json() }, baseline);
      }
      assert.ok(hung >= 2, "the hanging reads were really reached");
      forgetToolOutcomeAlertsInFlight();
      saved.log(`ok: 11. intake: same answer; stored EXACTLY { family, access, outcome[, kind] } + a fixed message; unknown → « other »; throw / hang never change nor delay the answer (${Date.now() - started} ms)`);
    } finally {
      Object.assign(console, saved);
      Object.assign(toolOutcomeDeps, savedDeps);
      resetToolOutcomeOkMemo();
    }
  }

  // ── 12. Classification: admin-only ─────────────────────────────────────
  {
    const { EVENT_CLASSES, eventClass, intakeEventName, WORKER_EVENT_UNCLASSIFIED } = await import("../../lib/event-classes");
    const { eventsForViewer, isAdminOnlyEvent } = await import("../../lib/engine-visibility");
    assert.equal(EVENT_CLASSES["tool_outcome"], "admin");
    assert.equal(eventClass("tool_outcome"), "admin");
    assert.equal(isAdminOnlyEvent("tool_outcome"), true);
    const stored = intakeEventName({ event: "tool_outcome", metadata: { family: "calendar" } });
    assert.equal(stored.event, "tool_outcome", "kept under its own name (worker_event_unclassified would not fire)");
    assert.notEqual(stored.event, WORKER_EVENT_UNCLASSIFIED);
    const row = { id: "r1", level: "warn", event: "tool_outcome", message: "tool outcome: calendar read not_known (timeout)", metadata: { family: "calendar", access: "read", outcome: "not_known", kind: "timeout" }, userId: "acc-route" };
    assert.deepEqual(eventsForViewer([row], false), [], "a tenant's read is DENIED");
    assert.equal(eventsForViewer([row], true).length, 1, "the admin sees it");
    console.log("ok: 12. tool_outcome is ADMIN-ONLY (tenant read denied), kept under its own name at intake; no caller data in alerts");
  }

  finished = true;
  console.log("tool-outcome-alert: all passed");
}

/** Resolves to "timeout" when `p` hasn't settled within `ms`. */
async function within<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<"timeout">((r) => (timer = setTimeout(() => r("timeout"), ms)));
  try {
    return await Promise.race([p, t]);
  } finally {
    clearTimeout(timer);
  }
}

// A pending await on a never-settling promise lets node exit 0 silently: refuse it.
process.on("exit", (code) => {
  if (code === 0 && !finished) {
    console.error("tool-outcome-alert: exited before the end (a hung await)");
    process.exitCode = 1;
  }
});

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

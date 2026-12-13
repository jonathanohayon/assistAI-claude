// The admin alert of a failing voice-agent tool (lib/agent/tool-outcome-alert.ts),
// fed by the worker's `tool_outcome` events through /api/events. Two
// SEPARATE states per account × family:
//   READS: 3 not_known strictly within 30 min → ONE warning; then a daily
//   reminder (DUE on the next read 24 h later, SENT in the daily combined
//   message); « OK again » on the first done.
//   WRITES: the TRANSITION alerts at once, critical; while announced, no
//   alert per write (count + lastNotKnownAt); a daily line with the count
//   and the since (the daily combined message); « OK again » only on a WRITE
//   done; 3 days without a write not_known → ONE closing line, state cleared;
//   the collapse (per account, lib/agent/alert-grouping.ts) on transitions
//   and recoveries; hour rows pruned after 7 days. The grouping across kinds
//   and accounts: scripts/tests/alert-grouping.test.ts.
// Sections:
//   0. PROBE: a failing write IS captured by the test's alert sink;
//   1. reads: 2 within 30 min → nothing; the 3rd → ONE alert; spread → nothing;
//   2. writes: transition only; a read incident never mutes a write;
//   3. read reminder (due, then the daily message); 3w. write reminders day 1 / 2, the 3-day close, nothing
//      after, a new transition after the close;
//   4. « OK again »: a READ done never clears a write incident; a WRITE done
//      does (count + since); none without an announced failure;
//   5. 'repeat' ignored; 6. families and accounts independent;
//   7. an undelivered send leaves the state; 8. fail-open;
//   9. the done path's state reads (≤ 1 per hour);
//  10. unknown values → « other », ignored;
//  13. collapse on transitions; 14. prune of hour rows older than 7 days;
//  11. the intake (same answer, exact stored keys, throw / hang);
//  12. admin-only classification; no caller data in alerts.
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
const DAY = 24 * HOUR;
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
    decideWriteState,
    onToolOutcome,
    sanitizeToolOutcome,
    collectToolOutcomeDue,
    toolOutcomeDeps,
    toolOutcomeFailedAlertKey,
    toolOutcomeWriteAlertKey,
    toolOutcomeWriteCollapseKey,
    toolOutcomeWriteHourKey,
    toolOutcomeWriteStateKey,
    toolOutcomeStateKey,
    resetToolOutcomeOkMemo,
    toolOutcomeAlertsSettled,
    forgetToolOutcomeAlertsInFlight,
  } = m;
  type State = import("../../lib/agent/tool-outcome-alert").ToolOutcomeState;
  type WState = import("../../lib/agent/tool-outcome-alert").WriteState;
  type HourState = import("../../lib/agent/alert-grouping").CollapseHour;
  const { decideCollapse } = await import("../../lib/agent/alert-grouping");
  const { sendDailyReminders } = await import("../../lib/agent/daily-reminders");
  type Fields = import("../../lib/agent/tool-outcome-alert").ToolOutcomeFields;
  type Fam = import("../../lib/agent/tool-outcome-alert").ToolFamily;

  assert.equal(TOOL_OUTCOME_EVENT, "tool_outcome");

  const sent: AlertArgs[] = [];
  const states = new Map<string, State>();
  const wstates = new Map<string, WState>();
  const hours = new Map<string, HourState>();
  // A mock ledger with alertAdmins' semantics: one send per key per dedupMs,
  // recorded only when it goes out.
  const ledger = new Map<string, number>();
  let deliver = true;
  let reads = 0;
  let wreads = 0;
  let now = T0;
  const key = (u: string, f: string) => toolOutcomeStateKey(u, f as Fam);
  const wkey = (u: string, f: string) => toolOutcomeWriteStateKey(u, f as Fam);
  const store = {
    read: async (u: string, f: Fam) => {
      reads++;
      return structuredClone(states.get(key(u, f)) ?? null);
    },
    write: async (u: string, f: Fam, st: State) => void states.set(key(u, f), structuredClone(st)),
    clear: async (u: string, f: Fam) => void states.delete(key(u, f)),
    list: async () =>
      [...states.entries()].map(([k, st]) => {
        const rest = k.slice("tool_outcome_state:".length);
        const i = rest.lastIndexOf(":");
        return { userId: rest.slice(0, i), family: rest.slice(i + 1) as Fam, state: structuredClone(st) };
      }),
  };
  const wstore = {
    read: async (u: string, f: Fam) => {
      wreads++;
      return structuredClone(wstates.get(wkey(u, f)) ?? null);
    },
    write: async (u: string, f: Fam, st: WState) => void wstates.set(wkey(u, f), structuredClone(st)),
    clear: async (u: string, f: Fam) => void wstates.delete(wkey(u, f)),
    list: async () =>
      [...wstates.entries()].map(([k, st]) => {
        const rest = k.slice("tool_outcome_write_state:".length);
        const i = rest.lastIndexOf(":");
        return { userId: rest.slice(0, i), family: rest.slice(i + 1) as Fam, state: structuredClone(st) };
      }),
  };
  const prunes: string[] = [];
  const hourStore = {
    read: async (k: string) => structuredClone(hours.get(k) ?? null),
    write: async (k: string, st: HourState) => void hours.set(k, structuredClone(st)),
    prune: async (before: string) => {
      prunes.push(before);
      for (const k of [...hours.keys()]) if (k < before) hours.delete(k);
    },
  };
  const alert = async (a: AlertArgs) => {
    if (!deliver) return false;
    const last = ledger.get(a.key);
    if (last !== undefined && now - last < a.dedupMs) return false;
    ledger.set(a.key, now);
    sent.push({ ...a });
    return true;
  };
  const deps = { alert, state: store, writeState: wstore, hour: hourStore, now: () => now };
  // The daily combined message with this module's parts only (the monitor tick adds call-end).
  const sweep = () => sendDailyReminders({ sources: [(n) => collectToolOutcomeDue(deps, n)], send: alert }, now);
  const reset = () => {
    sent.length = 0;
    states.clear();
    wstates.clear();
    hours.clear();
    ledger.clear();
    prunes.length = 0;
    resetToolOutcomeOkMemo();
  };
  const fields = (f: Partial<Fields> & Pick<Fields, "family" | "access" | "outcome">): Fields => ({ ...f });
  const ev = (userId: string, f: Fields) => onToolOutcome({ userId, fields: f }, deps);
  const calRead = fields({ family: "calendar", access: "read", outcome: "not_known", kind: "timeout" });
  const calWrite = fields({ family: "calendar", access: "write", outcome: "not_known", kind: "5xx" });
  const calDone = fields({ family: "calendar", access: "read", outcome: "done" });
  const calWriteDone = fields({ family: "calendar", access: "write", outcome: "done" });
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
      { key: "tool_outcome_write_failed:acc-a:calendar", subject: "Agent calendar tool failing (write)", severity: "critical", dedupMs: HOUR },
    );
    assert.equal(toolOutcomeWriteAlertKey("acc-a", "calendar"), sent[0].key);
    assert.match(sent[0].body, /account acc-a/);
    assert.match(sent[0].body, /5xx/);
    assert.equal(wkey("acc-a", "calendar"), "tool_outcome_write_state:acc-a:calendar");
    assert.deepEqual(wstates.get(wkey("acc-a", "calendar")), { failingSince: T0, lastAlertAt: T0, count: 1, lastNotKnownAt: T0 });
    assert.equal(states.size, 0, "a write never touches the read state");
    assert.deepEqual(hours.get(toolOutcomeWriteHourKey(T0)), { alerted: ["acc-a"], details: { "acc-a": ["calendar"] }, collapsedAt: null });
    console.log("ok: 0. probe: a failing write → ONE critical transition alert; the write state + the hour row stored; the read state untouched");

    // ── 1. Reads: the 3-in-30-min threshold (unchanged) ─────────────────
    reset();
    now = T0;
    await ev("acc-r", calRead);
    now = T0 + 10 * MIN;
    await ev("acc-r", fields({ family: "calendar", access: "read", outcome: "not_known", kind: "5xx" }));
    assert.equal(sent.length, 0, "2 reads within 30 min → nothing");
    now = T0 + 29 * MIN;
    await ev("acc-r", calRead);
    assert.equal(sent.length, 1, "the 3rd read within 30 min → ONE alert");
    assert.deepEqual([sent[0].key, sent[0].subject, sent[0].severity], [toolOutcomeFailedAlertKey("acc-r", "calendar"), "Agent calendar tool failing (read)", "warning"]);
    assert.match(sent[0].body, /3 times within 30 minutes/);
    assert.equal(states.get(key("acc-r", "calendar"))!.failingSince, T0, "failing since the first of the 3");
    now = T0 + 31 * MIN;
    for (let i = 0; i < 10; i++) await ev("acc-r", calRead);
    assert.equal(sent.length, 1, "more reads while announced → nothing");
    sent.length = 0;
    for (const t of [0, 20, 40, 60, 80]) {
      now = T0 + 2 * HOUR + t * MIN;
      await ev("acc-s", calRead);
    }
    now = T0 + 5 * HOUR;
    await ev("acc-t", calRead);
    now += 15 * MIN;
    await ev("acc-t", calRead);
    now += 15 * MIN;
    await ev("acc-t", calRead);
    assert.equal(sent.length, 0, "reads 20 min apart, or 3 spanning exactly 30 min → nothing");
    console.log("ok: 1. reads: 2 in 30 min → nothing; the 3rd → ONE warning alert; spread ≥ 30 min → nothing");

    // ── 2. Writes: the transition only ───────────────────────────────────
    reset();
    now = T0;
    await ev("acc-w", calWrite);
    assert.equal(sent.length, 1, "the first write → ONE alert at once");
    for (const t of [5 * MIN, 59 * MIN, 2 * HOUR, 10 * HOUR, 23 * HOUR]) {
      now = T0 + t;
      await ev("acc-w", calWrite);
    }
    assert.equal(sent.length, 1, "further writes while announced → no alert, any hour");
    assert.deepEqual(wstates.get(wkey("acc-w", "calendar")), { failingSince: T0, lastAlertAt: T0, count: 6, lastNotKnownAt: T0 + 23 * HOUR }, "count + lastNotKnownAt kept");
    // An announced READ incident never mutes a write transition.
    reset();
    now = T0;
    for (let i = 0; i < 3; i++) await ev("acc-ra", calRead);
    assert.equal(sent.length, 1, "probe: the read failure is announced");
    now = T0 + 2 * MIN;
    await ev("acc-ra", calWrite);
    assert.equal(sent.length, 2, "a write while a read failure is announced → its own transition alert");
    assert.equal(sent[1].severity, "critical");
    assert.equal(states.get(key("acc-ra", "calendar"))!.access, "read", "the read state is kept as it was");
    console.log("ok: 2. writes: the transition alerts (critical), then no alert per write (count kept); never muted by a read incident");

    // ── 3. The read reminder: decided per account, sent by the daily message ──
    reset();
    now = T0;
    for (let i = 0; i < 3; i++) await ev("acc-d", calRead);
    sent.length = 0;
    now = T0 + 2 * HOUR;
    await ev("acc-d", fields({ family: "calendar", access: "read", outcome: "not_known", kind: "5xx" }));
    assert.equal(sent.length, 0, "the event path never sends a reminder");
    assert.deepEqual(
      [states.get(key("acc-d", "calendar"))!.failedAgainAt, states.get(key("acc-d", "calendar"))!.lastAlertAt],
      [T0 + 2 * HOUR, T0],
      "the first read failure after the alert is recorded; nothing else moves",
    );
    now = T0 + 24 * HOUR - 5 * MIN;
    assert.equal(await sweep(), 0, "5 min before +24 h → not due");
    now = T0 + 24 * HOUR;
    assert.equal(await sweep(), 1, "+24 h after the last alert → the daily message carries it (the same boundary as before)");
    assert.deepEqual([sent[0].key, sent[0].severity], ["daily_reminders:2026-12-10", "warning"]);
    assert.match(sent[0].body, /Agent tool reads still failing \(1 account\):\n- acc-d: calendar \(read\) failing since 2026-12-09 12:00 UTC \(timeout, 5xx\)/);
    assert.deepEqual(
      [states.get(key("acc-d", "calendar"))!.lastAlertAt, states.get(key("acc-d", "calendar"))!.failedAgainAt],
      [T0 + 24 * HOUR, null],
      "sent → lastAlertAt moved, the evidence cleared",
    );
    // No read failure since the last alert → no reminder; the next failure makes it due at once.
    now = T0 + 48 * HOUR;
    assert.equal(await sweep(), 0, "no failure since the last alert → no reminder");
    now = T0 + 50 * HOUR;
    await ev("acc-d", calRead);
    assert.equal(await sweep(), 1, "a read failure 26 h after the last alert → the next tick sends it");
    console.log("ok: 3. read: the reminder is decided per account (a failure since the last alert, 24 h after it) and sent by the daily message");

    // ── 3w. Write reminders, the 3-day close ────────────────────────────
    reset();
    now = T0;
    await ev("acc-q3", calWrite);
    await ev("acc-q3", calWrite); // count 2, the last at T0
    sent.length = 0;
    for (const t of [2 * HOUR, 12 * HOUR, 23 * HOUR + 55 * MIN]) {
      now = T0 + t;
      assert.equal(await sweep(), 0);
    }
    assert.equal(sent.length, 0, "sweeps before +24 h → nothing");
    now = T0 + 24 * HOUR;
    assert.equal(await sweep(), 1);
    assert.equal(sent.length, 1, "day 1 → ONE reminder");
    assert.deepEqual(
      [sent[0].key, sent[0].subject, sent[0].severity, sent[0].dedupMs],
      ["daily_reminders:2026-12-10", "Daily reminder: 1 open incident on 1 account", "warning", DAY],
    );
    assert.match(sent[0].body, /- acc-q3: calendar: 2 unconfirmed writes since 2026-12-09T12:00:00\.000Z/);
    for (let t = 24 * HOUR + 5 * MIN; t < 48 * HOUR; t += 5 * MIN) {
      now = T0 + t;
      await sweep();
    }
    assert.equal(sent.length, 1, "every 5 min until +48 h → nothing more");
    now = T0 + 48 * HOUR;
    await sweep();
    assert.equal(sent.length, 2, "day 2 → the second reminder");
    assert.match(sent[1].body, /calendar: 2 unconfirmed/);
    now = T0 + 72 * HOUR - MIN;
    await sweep();
    assert.equal(sent.length, 2, "1 min before 72 h after the last write → nothing");
    now = T0 + 72 * HOUR;
    await sweep();
    assert.equal(sent.length, 3, "72 h after the last write not_known → ONE closing line");
    assert.equal(sent[2].severity, "info", "a close alone → info");
    assert.match(sent[2].body, /Closed after 3 quiet days \(1 account\):\n- acc-q3: calendar writes: no unconfirmed write for 3 days, closed; 2 in total since 2026-12-09T12:00:00\.000Z/);
    assert.equal(wstates.has(wkey("acc-q3", "calendar")), false, "the write state is cleared");
    for (let t = 74 * HOUR; t < 8 * DAY; t += HOUR) {
      now = T0 + t;
      await sweep();
    }
    assert.equal(sent.length, 3, "no reminder after the close");
    now = T0 + 8 * DAY;
    await ev("acc-q3", calWrite);
    assert.equal(sent.length, 4, "a not_known after the close → a NEW transition");
    assert.equal(sent[3].subject, "Agent calendar tool failing (write)");
    assert.equal(wstates.get(wkey("acc-q3", "calendar"))!.count, 1);
    // A write in between pushes the close back; an undelivered reminder retries.
    reset();
    now = T0;
    await ev("acc-q4", calWrite);
    now = T0 + 60 * HOUR;
    await ev("acc-q4", calWrite);
    sent.length = 0;
    deliver = false;
    now = T0 + 24 * HOUR;
    await sweep();
    assert.equal(wstates.get(wkey("acc-q4", "calendar"))!.lastAlertAt, T0, "an undelivered reminder (quiet hours) leaves the state");
    deliver = true;
    now += 5 * MIN;
    await sweep();
    assert.equal(sent.length, 1, "the next sweep sends it");
    now = T0 + 73 * HOUR;
    await sweep();
    assert.ok(wstates.has(wkey("acc-q4", "calendar")), "a write at +60 h → no close at +73 h");
    now = T0 + 132 * HOUR;
    await sweep();
    assert.equal(wstates.has(wkey("acc-q4", "calendar")), false, "closed 72 h after that write");
    assert.match(sent.at(-1)!.body, /2 in total/);
    // The pure function at fixed instants.
    const ws = { failingSince: T0, lastAlertAt: T0, count: 5, lastNotKnownAt: T0 + HOUR };
    const ctx = { userId: "u", family: "orders" as Fam };
    assert.deepEqual(decideWriteState(ws, { type: "tick" }, ctx, T0 + 23 * HOUR - MIN), {});
    assert.equal(decideWriteState(ws, { type: "tick" }, ctx, T0 + 23 * HOUR).due!.early, true, "within the last hour → early (rides a message, never triggers one)");
    assert.equal(decideWriteState(ws, { type: "tick" }, ctx, T0 + 24 * HOUR).due!.severity, "warning");
    assert.equal(decideWriteState(ws, { type: "tick" }, ctx, T0 + 24 * HOUR).alert, undefined, "a tick never sends on its own");
    assert.equal(decideWriteState(ws, { type: "tick" }, ctx, T0 + 73 * HOUR).next, null);
    assert.deepEqual(decideWriteState(ws, { type: "not_known" }, ctx, T0 + 2 * HOUR), { next: { ...ws, count: 6, lastNotKnownAt: T0 + 2 * HOUR } });
    console.log("ok: 3w. write: reminders day 1 / 2 with the count + since; the close 72 h after the last write; nothing after; a new transition after the close");

    // ── 4. « OK again » ────────────────────────────────────────────────
    reset();
    now = T0;
    await ev("acc-o", calWrite);
    await ev("acc-o", calWrite);
    sent.length = 0;
    await ev("acc-o", calDone);
    assert.equal(sent.length, 0, "a READ done never clears a write incident");
    assert.ok(wstates.has(wkey("acc-o", "calendar")));
    await ev("acc-o", calWriteDone);
    assert.equal(sent.length, 1, "the first WRITE done → ONE « OK again »");
    assert.deepEqual([sent[0].subject, sent[0].severity], ["Agent tool writes OK again (calendar)", "info"]);
    assert.match(sent[0].body, /calendar; 2 unconfirmed writes in total since 2026-12-09T12:00:00\.000Z/);
    assert.equal(wstates.has(wkey("acc-o", "calendar")), false, "the write state is cleared");
    await ev("acc-o", calWriteDone);
    assert.equal(sent.length, 1, "a second write done → nothing");
    // The read incident: a done (any access) still recovers it, as before.
    sent.length = 0;
    for (let i = 0; i < 3; i++) await ev("acc-o2", calRead);
    await ev("acc-o2", calDone);
    assert.deepEqual(sent.map((s) => s.subject), ["Agent calendar tool failing (read)", "Agent tool reads OK again (calendar)"]);
    sent.length = 0;
    resetToolOutcomeOkMemo();
    await ev("acc-n", calDone);
    await ev("acc-n", calWriteDone);
    await ev("acc-p", calRead);
    await ev("acc-p", calRead);
    await ev("acc-p", calDone);
    assert.equal(sent.length, 0, "done without an announced failure → nothing");
    console.log("ok: 4. « OK again »: a read done never clears a write incident; a write done does (count + since); none without one");

    // ── 5. 'repeat' ignored ──────────────────────────────────────────────
    reset();
    const rep = (access: "read" | "write") => fields({ family: "orders", access, outcome: "not_known", kind: "repeat" });
    for (let i = 0; i < 5; i++) await ev("acc-x", rep("read"));
    await ev("acc-x", rep("write"));
    assert.equal(sent.length, 0, "'repeat' reads and writes → nothing");
    assert.equal(states.size + wstates.size + hours.size, 0, "'repeat' never touches a state");
    await ev("acc-x", write("orders"));
    await ev("acc-x", rep("write"));
    assert.equal(wstates.get(wkey("acc-x", "orders"))!.count, 1, "a repeat write is not counted");
    console.log("ok: 5. 'repeat' kinds count for nothing (reads and writes)");

    // ── 6. Independent families and accounts ────────────────────────────
    reset();
    await ev("acc-1", write("orders"));
    await ev("acc-1", write("calendar"));
    await ev("acc-2", write("orders"));
    assert.equal(sent.length, 2, "another account → its own transition; another family of an account alerted this hour → folded");
    assert.equal(wstates.get(wkey("acc-1", "calendar"))!.count, 1, "… its incident still tracked");
    now += HOUR;
    await ev("acc-1", write("contacts"));
    assert.equal(sent.length, 2, "another family in a later hour while the account is announced → joins its incident, no alert");
    assert.equal(wstates.get(wkey("acc-1", "contacts"))!.count, 1, "… its state announced (in the account's incident)");
    sent.length = 0;
    await ev("acc-1", fields({ family: "calendar", access: "write", outcome: "done" }));
    assert.ok(wstates.has(wkey("acc-1", "orders")) && wstates.get(wkey("acc-1", "orders"))!.recoveredAt === undefined, "a calendar write done never recovers the orders family");
    assert.equal(wstates.get(wkey("acc-1", "calendar"))!.recoveredAt, now, "the calendar family leaves the account's incident…");
    assert.equal(sent.length, 0, "… without a message (others still fail)");
    console.log("ok: 6. families and accounts are independent; a family recovering alone leaves the account's incident silently");

    // ── 7. A send that doesn't go out keeps the state ───────────────────
    reset();
    deliver = false;
    await ev("acc-q", calWrite);
    assert.equal(wstates.size + hours.size, 0, "an undelivered transition → nothing announced, no hour row");
    deliver = true;
    await ev("acc-q", calWrite);
    assert.equal(sent.length, 1, "the next failure sends it");
    deliver = false;
    await ev("acc-q", calWriteDone);
    assert.ok(wstates.has(wkey("acc-q", "calendar")), "« OK again » not delivered → the state stays");
    deliver = true;
    await ev("acc-q", calWriteDone);
    assert.equal(sent.length, 2, "the next write done sends « OK again »");
    console.log("ok: 7. an undelivered send keeps the state: the next event retries");

    // ── 8. Fail-open ─────────────────────────────────────────────────────
    reset();
    const SECRET = `${CALLER} secret-detail`;
    const boom = async () => {
      throw new Error(SECRET);
    };
    const brokenW = { read: boom, write: boom, clear: boom, list: boom };
    await onToolOutcome({ userId: "acc-f", fields: calWrite }, { ...deps, writeState: brokenW });
    assert.deepEqual([sent[0]?.key, sent[0]?.dedupMs, sent[0]?.severity], [toolOutcomeWriteAlertKey("acc-f", "calendar"), DAY, "critical"], "write state unreadable → the transition alert on a 24 h window");
    await onToolOutcome({ userId: "acc-f", fields: calWrite }, { ...deps, writeState: brokenW });
    await onToolOutcome({ userId: "acc-f", fields: calWriteDone }, { ...deps, writeState: brokenW });
    assert.equal(sent.length, 1, "… once a day; a write done with an unreadable state → nothing");
    assert.equal(await sendDailyReminders({ sources: [(n) => collectToolOutcomeDue({ ...deps, writeState: brokenW }, n)], send: alert }, now), 0, "an unreadable list → the daily pass sends nothing, no throw");
    for (let i = 0; i < 4; i++) await onToolOutcome({ userId: "acc-f", fields: calRead }, { ...deps, state: { read: boom, write: boom, clear: boom, list: boom } });
    assert.equal(sent.length, 1, "read state unreadable on reads → nothing");
    // The hour row unreadable: the per-account transition, the state announced.
    sent.length = 0;
    const noHour = { ...deps, hour: { read: boom, write: boom, prune: boom } };
    await onToolOutcome({ userId: "acc-h", fields: calWrite }, noHour);
    await onToolOutcome({ userId: "acc-h", fields: calWrite }, noHour);
    assert.deepEqual(sent.map((s) => s.key), [toolOutcomeWriteAlertKey("acc-h", "calendar")], "hour row unreadable → the per-account transition, once");
    assert.equal(wstates.get(wkey("acc-h", "calendar"))!.count, 2);
    // A failing prune never stops the transition nor the hour row.
    reset();
    await onToolOutcome({ userId: "acc-pr", fields: calWrite }, { ...deps, hour: { ...hourStore, prune: boom } });
    assert.equal(sent.length, 1);
    assert.ok(hours.has(toolOutcomeWriteHourKey(now)), "the hour row is written despite a failing prune");
    await onToolOutcome({ userId: "acc-f2", fields: calWrite }, { ...deps, alert: boom });
    await onToolOutcome({ userId: "acc-f3", fields: write("contacts") }, { ...deps, writeState: { ...wstore, read: () => { throw new Error(SECRET); } } });
    await onToolOutcome({ userId: "acc-f4", fields: write("orders") }, { ...deps, writeState: { ...wstore, write: boom } });
    for (const l of logs) assert.ok(!l.includes("secret") && !l.includes(CALLER), `logs carry the class only: ${l}`);
    console.log("ok: 8. fail-open: unreadable write state → the transition (24 h window); unreadable hour row → per-account; prune / write / alert / sync throws swallowed");

    // ── 9. The done path's state reads ──────────────────────────────────
    reset();
    reads = 0;
    wreads = 0;
    now = T0 + 10 * DAY;
    for (let i = 0; i < 12; i++) {
      now += 5 * MIN;
      await ev("acc-m", calDone);
      await ev("acc-m", calWriteDone);
    }
    assert.deepEqual([reads, wreads], [1, 1], "12 read + 12 write dones in an hour → ONE read of each state");
    now += HOUR;
    await ev("acc-m", calWriteDone);
    assert.equal(wreads, 2, "an hour later → one more write state read");
    await ev("acc-m", calWrite);
    wreads = 0;
    await ev("acc-m", calWriteDone);
    assert.equal(wreads, 3, "after a write failure in this process the next write done reads the state (+ its 2 sibling families: the account incident)");
    console.log("ok: 9. done path: ≤ 1 state read per account × family per hour per state; a local failure drops the memo");

    // ── 10. Unknown values ──────────────────────────────────────────────
    reset();
    now = T0 + 20 * DAY;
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
    assert.deepEqual([...states.keys(), ...wstates.keys(), ...hours.keys()], [], "… and no state key at all");
    assert.deepEqual(decideToolOutcomeAlert(null, { userId: "acc-u", fields: unknownFamily }, T0), {});
    await ev("acc-u", sanitizeToolOutcome({ family: "calendar", access: "write", outcome: "not_known", kind: "weird" }));
    assert.equal(sent.length, 1, "probe: a known family / access / outcome with an unknown kind → the transition, kind « other »");
    assert.match(sent[0].body, /\(other\)/);
    console.log("ok: 10. unknown family / access / outcome → « other », ignored; unknown kind → « other », counted");

    // ── 13. The collapse, on transitions only ───────────────────────────
    reset();
    const H0 = Date.parse("2026-12-11T21:00:00Z"); // 23:00 in Jerusalem: quiet hours, critical still goes
    now = H0 + 5 * MIN;
    for (const u of ["acc-c1", "acc-c2", "acc-c3"]) await ev(u, write("calendar"));
    assert.deepEqual(sent.map((s) => s.key), ["acc-c1", "acc-c2", "acc-c3"].map((u) => toolOutcomeWriteAlertKey(u, "calendar")), "accounts 1-3 → their own transition each");
    for (let i = 0; i < 5; i++) await ev("acc-c1", write("calendar"));
    assert.equal(sent.length, 3, "the same account's further writes → no alert, never counted");
    await ev("acc-c2", write("orders"));
    assert.equal(sent.length, 3, "an already counted account's other family → folded into its alert (counted per account)");
    assert.equal(wstates.get(wkey("acc-c2", "orders"))?.count, 1, "… its incident tracked");
    now = H0 + 20 * MIN;
    await ev("acc-c4", write("contacts"));
    assert.equal(sent.length, 4, "account 4 → ONE alert");
    assert.deepEqual(
      [sent[3].key, sent[3].subject, sent[3].severity, sent[3].dedupMs],
      [toolOutcomeWriteCollapseKey(now), "Unconfirmed writes on several accounts: 4", "critical", HOUR],
    );
    assert.equal(toolOutcomeWriteCollapseKey(now), "tool_outcome_write_collapse:2026-12-11T21");
    assert.match(sent[3].body, /- acc-c1 \(calendar\)\n- acc-c2 \(calendar, orders\)\n- acc-c3 \(calendar\)\n- acc-c4 \(contacts\)/);
    now = H0 + 40 * MIN;
    await ev("acc-c5", write("calendar"));
    await ev("acc-c6", write("orders"));
    assert.equal(sent.length, 4, "accounts 5+ → muted this hour");
    for (const [u, f] of [["acc-c4", "contacts"], ["acc-c5", "calendar"], ["acc-c6", "orders"]]) {
      assert.deepEqual(wstates.get(wkey(u, f))?.count, 1, `a collapsed / muted transition still announces its state (${u})`);
    }
    now = H0 + HOUR + MIN;
    await ev("acc-c7", write("calendar"));
    assert.equal(sent.length, 5, "the next hour → per-account again");
    await ev("acc-c5", write("calendar"));
    assert.equal(sent.length, 5, "a muted account's next write is not a transition");
    sent.length = 0;
    await ev("acc-c5", fields({ family: "calendar", access: "write", outcome: "done" }));
    assert.match(sent[0]?.subject ?? "", /OK again/, "a muted account still gets « OK again »");
    now = H0 + 41 * MIN + DAY;
    await sweep();
    assert.ok(sent.some((s) => s.key === "daily_reminders:2026-12-12" && /- acc-c6: orders: 1 unconfirmed writes/.test(s.body)), "… and its reminder line");
    // An undelivered collapse leaves the hour row: the next account retries it, the count at send time.
    reset();
    now = H0 + 3 * HOUR;
    for (const u of ["acc-d1", "acc-d2", "acc-d3"]) await ev(u, write("calendar"));
    deliver = false;
    await ev("acc-d4", write("calendar"));
    assert.equal(hours.get(toolOutcomeWriteHourKey(now))!.collapsedAt, null);
    assert.equal(wstates.has(wkey("acc-d4", "calendar")), false, "an undelivered collapse announces nothing");
    deliver = true;
    await ev("acc-d5", write("calendar"));
    assert.equal(sent.at(-1)!.subject, "Unconfirmed writes on several accounts: 4");
    const hr = { alerted: ["a", "b", "c"], details: { a: ["calendar"], b: ["calendar"], c: ["orders"] }, collapsedAt: null };
    const build = { single: () => ({ key: "single", subject: "s", body: "b", dedupMs: HOUR }), collapse: (lines: string[], n: number) => ({ key: "c", subject: `n=${n}`, body: lines.join("|"), dedupMs: HOUR }) };
    const d4 = decideCollapse(hr, { account: "d", detail: "calendar" }, build, H0);
    assert.deepEqual([d4.outcome, d4.alert!.subject, d4.alert!.body], ["collapse", "n=4", "a (calendar)|b (calendar)|c (orders)|d (calendar)"]);
    assert.deepEqual(d4.next, { alerted: ["a", "b", "c", "d"], details: { ...hr.details, d: ["calendar"] }, collapsedAt: H0 });
    assert.deepEqual(decideCollapse(d4.next!, { account: "e", detail: "calendar" }, build, H0), { outcome: "muted" });
    console.log("ok: 13. collapse on transitions: 1-3 alert, the 4th → ONE « several accounts: 4 », 5+ muted (state still announced), the next hour → per-account");

    // ── 14. Prune of hour rows older than 7 days ────────────────────────
    reset();
    now = Date.parse("2026-12-20T10:30:00Z");
    hours.set("tool_outcome_write_hour:2026-12-12T09", { alerted: ["x"], details: { x: ["calendar"] }, collapsedAt: null });
    hours.set("tool_outcome_write_hour:2026-12-13T10", { alerted: ["x"], details: { x: ["calendar"] }, collapsedAt: null });
    hours.set("tool_outcome_write_hour:2026-12-13T11", { alerted: ["x"], details: { x: ["calendar"] }, collapsedAt: null });
    await ev("acc-z1", calWrite);
    assert.deepEqual(prunes, ["tool_outcome_write_hour:2026-12-13T10"], "a NEW hour row prunes the rows older than 7 days");
    assert.deepEqual([...hours.keys()].sort(), ["tool_outcome_write_hour:2026-12-13T10", "tool_outcome_write_hour:2026-12-13T11", "tool_outcome_write_hour:2026-12-20T10"]);
    await ev("acc-z2", calWrite);
    assert.equal(prunes.length, 1, "an existing hour row → no second prune");
    console.log("ok: 14. a new hour row prunes the rows older than 7 days (fail-open, see 8)");

    // ── 15. The monitor tick runs the sweep ─────────────────────────────
    {
      const { runMonitorTick } = await import("../../lib/monitoring");
      const calls: number[] = [];
      const hb = async () => ({ at: T0 - 60_000, agentName: "a", version: "1" });
      const r = await runMonitorTick(T0, {
        readHeartbeat: hb,
        alert: async () => true,
        deliverRecoveries: async () => 0,
        dailyReminders: async (n) => {
          calls.push(n);
          return 2;
        },
      });
      assert.deepEqual(calls, [T0], "the tick runs the daily pass with its clock");
      assert.equal(r.dailyReminders, 2);
      const failed = await runMonitorTick(T0, {
        readHeartbeat: hb,
        alert: async () => true,
        deliverRecoveries: async () => 0,
        dailyReminders: async () => {
          throw new Error("mock sweep failure");
        },
      });
      assert.equal(failed.dailyReminders, 0, "a throwing daily pass never stops the tick");
      assert.equal(failed.problem, null);
      console.log("ok: 15. the monitor tick runs the daily pass (its clock); a throwing pass never stops the tick");
    }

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
        list: async () => [],
      };
      toolOutcomeDeps.hour = { read: async () => null, write: async () => {}, prune: async () => {} };
      toolOutcomeDeps.writeState = {
        read: async (u: string, f: Fam) => {
          handled.push(`write:${u}:${f}`);
          return null;
        },
        write: async () => {},
        clear: async () => {},
        list: async () => [],
      };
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
      toolOutcomeDeps.state = { read: boom, write: boom, clear: boom, list: boom };
      toolOutcomeDeps.hour = { read: boom, write: boom, prune: boom };
      toolOutcomeDeps.writeState = { read: boom, write: boom, clear: boom, list: boom };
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
        list: async () => [],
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
      toolOutcomeDeps.state = { read: hang, write: HANG, clear: HANG, list: HANG };
      toolOutcomeDeps.hour = { read: hang, write: HANG, prune: HANG };
      toolOutcomeDeps.writeState = { read: hang, write: HANG, clear: HANG, list: HANG };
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

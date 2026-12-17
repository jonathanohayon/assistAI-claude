// The admin alert of call records that never reached the web
// (lib/agent/call-end-alert.ts), fed by the worker's `call_end_not_delivered`
// events through /api/events and recovered by a successful /api/calls/end.
// One state per ACCOUNT: the TRANSITION alerts at once (critical when the lost
// record held unconfirmed writes, else warning); while announced, no alert per
// event (count + writes summed) except ONE escalation on the first writes
// after a warning; a daily reminder line (the daily combined message);
// « delivered again » on the next successful call-end; 3 quiet days → ONE
// closing line (same message); the collapse across accounts (per account,
// lib/agent/alert-grouping.ts) on transitions, escalations and recoveries;
// hour rows pruned after 7 days.
// Sections:
//   0. PROBE: a lost record IS captured by the test's alert sink;
//   1. the sanitizer: the exact key set, unknown → « other », clamped numbers;
//   2. transition: critical vs warning by writes;
//   3. no alert while announced; 4. the escalation on the first writes;
//   5. the daily reminder; 6. the recovery on a delivered call-end (+ memo);
//   7. the 3-day close; 8. quiet hours; 9. an undelivered send keeps the state;
//  10. collapse; 11. prune; 12. fail-open; 13. the monitor tick;
//  14. the intake (same answer, exact stored keys, throw / hang);
//  15. the calls/end hook (synchronous under throw / hang);
//  16. admin-only classification (tenant read DENIED); no caller data.
// The calls/end ROUTE itself (its answer unchanged and not delayed under a
// hanging handler) needs a database: scripts/tests/call-end-delivered-db.test.ts.
// Mock data only: in-memory stores, a mock ledger, a simulated clock, no DB,
// no network.
// Run with:  TZ=UTC npx tsx scripts/tests/call-end-alert.test.ts
//            TZ=Asia/Jerusalem npx tsx scripts/tests/call-end-alert.test.ts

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
// 01:00 in Jerusalem (December = UTC+2): inside the 23:00-07:00 quiet hours.
const NIGHT = Date.parse("2026-12-09T23:00:00Z");
const CALLER = "+15550001111";
const CALLER_NAME = "Mock Caller Name";

type AlertArgs = Parameters<typeof import("../../lib/alerts").alertAdmins>[0];

let finished = false;

async function main() {
  const m = await import("../../lib/agent/call-end-alert");
  const { shouldDeliver } = await import("../../lib/monitoring-rules");
  const {
    CALL_END_NOT_DELIVERED_EVENT,
    callEndAlertKey,
    callEndCollapseKey,
    callEndHourKey,
    callEndStateKey,
    callEndDeps,
    callEndAlertsSettled,
    fireCallEndDelivered,
    forgetCallEndAlertsInFlight,
    onCallEndDelivered,
    onCallEndNotDelivered,
    resetCallEndOkMemo,
    sanitizeCallEndNotDelivered,
    collectCallEndDue,
  } = m;
  const { decideCollapse } = await import("../../lib/agent/alert-grouping");
  const { sendDailyReminders } = await import("../../lib/agent/daily-reminders");
  type State = import("../../lib/agent/call-end-alert").CallEndState;
  type HourState = import("../../lib/agent/alert-grouping").CollapseHour;
  type Fields = import("../../lib/agent/call-end-alert").CallEndNotDeliveredFields;

  assert.equal(CALL_END_NOT_DELIVERED_EVENT, "call_end_not_delivered");

  const sent: AlertArgs[] = [];
  const states = new Map<string, State>();
  const hours = new Map<string, HourState>();
  // A mock ledger with alertAdmins' semantics: quiet hours for warning / info,
  // one send per key per dedupMs, recorded only when it goes out.
  const ledger = new Map<string, number>();
  let deliver = true;
  let reads = 0;
  let now = T0;
  const store = {
    read: async (u: string) => {
      reads++;
      return structuredClone(states.get(callEndStateKey(u)) ?? null);
    },
    write: async (u: string, st: State) => void states.set(callEndStateKey(u), structuredClone(st)),
    clear: async (u: string) => void states.delete(callEndStateKey(u)),
    list: async () =>
      [...states.entries()].map(([k, st]) => ({ userId: k.slice("call_end_state:".length), state: structuredClone(st) })),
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
    if (!shouldDeliver(a.severity ?? "critical", new Date(now))) return false;
    const last = ledger.get(a.key);
    if (last !== undefined && now - last < a.dedupMs) return false;
    ledger.set(a.key, now);
    sent.push({ ...a });
    return true;
  };
  const deps = { alert, state: store, hour: hourStore, now: () => now };
  // The daily combined message with this module's parts only (the monitor tick adds the tool outcomes).
  const sweepWith = (dd: typeof deps) => sendDailyReminders({ sources: [(n) => collectCallEndDue(dd, n)], send: alert }, now);
  const sweep = () => sweepWith(deps);
  const reset = () => {
    sent.length = 0;
    states.clear();
    hours.clear();
    ledger.clear();
    prunes.length = 0;
    deliver = true;
    reads = 0;
    resetCallEndOkMemo();
  };
  const f = (lastFailure: Fields["lastFailure"], unconfirmedWrites: number, attempts = 3): Fields => ({ lastFailure, attempts, unconfirmedWrites });
  const lost = (userId: string, fields: Fields) => onCallEndNotDelivered({ userId, fields }, deps);
  const delivered = (userId: string) => onCallEndDelivered(userId, deps);
  const st = (u: string) => states.get(callEndStateKey(u));

  const warn = console.warn;
  const logs: string[] = [];
  console.warn = (...a: unknown[]) => void logs.push(a.map(String).join(" "));
  try {
    reset();

    // ── 0. Probe ─────────────────────────────────────────────────────────
    await lost("acc-a", f("5xx", 2));
    assert.equal(sent.length, 1, "probe: the sink captures a lost record");
    assert.deepEqual(
      { key: sent[0].key, subject: sent[0].subject, severity: sent[0].severity, dedupMs: sent[0].dedupMs },
      { key: "call_end_not_delivered_writes:acc-a", subject: "Call-end not delivered; 2 unconfirmed writes in it", severity: "critical", dedupMs: HOUR },
    );
    assert.match(sent[0].body, /account acc-a/i);
    assert.match(sent[0].body, /3 attempts, the last 5xx/);
    assert.equal(callEndStateKey("acc-a"), "call_end_state:acc-a");
    assert.deepEqual(st("acc-a"), { failingSince: T0, lastAlertAt: T0, count: 1, unconfirmedWrites: 2, lastAt: T0 });
    assert.deepEqual(hours.get(callEndHourKey(T0)), { alerted: ["acc-a"], details: {}, collapsedAt: null });
    assert.equal(callEndHourKey(T0), "call_end_hour:2026-12-09T12");
    console.log("ok: 0. probe: a lost record with writes → ONE critical transition alert; the state + the hour row stored");

    // ── 1. The sanitizer ─────────────────────────────────────────────────
    {
      const full = sanitizeCallEndNotDelivered({
        lastFailure: "thrown",
        attempts: 3,
        unconfirmedWrites: 4,
        callerNumber: CALLER,
        callerName: CALLER_NAME,
        transcript: [{ role: "user", text: "hello" }],
        body: { phone: CALLER },
      });
      assert.deepEqual(Object.keys(full).sort(), ["attempts", "lastFailure", "unconfirmedWrites"], "EXACTLY the three contract keys");
      assert.deepEqual(full, { lastFailure: "thrown", attempts: 3, unconfirmedWrites: 4 });
      for (const v of ["5xx", "4xx", "thrown"] as const) assert.equal(sanitizeCallEndNotDelivered({ lastFailure: v }).lastFailure, v);
      for (const v of ["timeout", "500", "", 5, null, undefined, { x: 1 }, "5XX"]) {
        assert.equal(sanitizeCallEndNotDelivered({ lastFailure: v }).lastFailure, "other", `unknown lastFailure ${JSON.stringify(v)} → « other »`);
      }
      assert.deepEqual(sanitizeCallEndNotDelivered({ attempts: 5000, unconfirmedWrites: -3 }), { lastFailure: "other", attempts: 1000, unconfirmedWrites: 0 }, "clamped 0..1000");
      assert.deepEqual(sanitizeCallEndNotDelivered({ attempts: "3", unconfirmedWrites: Number.NaN }), { lastFailure: "other", attempts: 0, unconfirmedWrites: 0 }, "a non-number → 0");
      assert.deepEqual(sanitizeCallEndNotDelivered({ attempts: 2.9, unconfirmedWrites: Infinity }), { lastFailure: "other", attempts: 2, unconfirmedWrites: 0 });
      assert.deepEqual(sanitizeCallEndNotDelivered(null), { lastFailure: "other", attempts: 0, unconfirmedWrites: 0 });
      assert.deepEqual(sanitizeCallEndNotDelivered(undefined), { lastFailure: "other", attempts: 0, unconfirmedWrites: 0 });
      console.log("ok: 1. sanitizer: EXACTLY { lastFailure, attempts, unconfirmedWrites }; unknown → « other »; numbers clamped 0..1000, non-numbers → 0");
    }

    // ── 2. Transition: critical vs warning by writes ─────────────────────
    reset();
    await lost("acc-w", f("4xx", 0));
    assert.equal(sent.length, 1);
    assert.deepEqual(
      [sent[0].key, sent[0].severity, sent[0].subject],
      [callEndAlertKey("acc-w", "warning"), "warning", "Call-end not delivered; 0 unconfirmed writes in it"],
    );
    assert.equal(callEndAlertKey("acc-w", "warning"), "call_end_not_delivered:acc-w");
    await lost("acc-c", f("thrown", 1));
    assert.deepEqual([sent[1].key, sent[1].severity], ["call_end_not_delivered_writes:acc-c", "critical"]);
    console.log("ok: 2. transition: 0 writes → warning, writes > 0 → critical");

    // ── 3. No alert while announced ──────────────────────────────────────
    reset();
    await lost("acc-n", f("5xx", 1));
    for (let i = 1; i <= 5; i++) {
      now = T0 + i * 10 * MIN;
      await lost("acc-n", f("5xx", 2));
    }
    assert.equal(sent.length, 1, "announced: no alert per event");
    assert.deepEqual(st("acc-n"), { failingSince: T0, lastAlertAt: T0, count: 6, unconfirmedWrites: 11, lastAt: T0 + 50 * MIN });
    console.log("ok: 3. announced: no alert per event; count + 1, unconfirmedWrites summed, lastAt moved");

    // ── 4. Escalation on the first writes after a warning ───────────────
    reset();
    now = T0;
    await lost("acc-e", f("5xx", 0));
    now = T0 + 5 * MIN;
    await lost("acc-e", f("5xx", 0));
    assert.equal(sent.length, 1, "0 writes while announced → nothing");
    now = T0 + 20 * MIN;
    await lost("acc-e", f("thrown", 3));
    assert.equal(sent.length, 2, "the first writes after a warning → ONE escalation");
    assert.equal(sent[1].severity, "critical");
    assert.equal(sent[1].subject, "Call-end not delivered: now 3 unconfirmed writes");
    assert.equal(sent[1].key, `call_end_not_delivered_escalated:acc-e:${T0}`);
    assert.deepEqual(st("acc-e"), { failingSince: T0, lastAlertAt: T0 + 20 * MIN, count: 3, unconfirmedWrites: 3, lastAt: T0 + 20 * MIN });
    now = T0 + 30 * MIN;
    await lost("acc-e", f("thrown", 5));
    assert.equal(sent.length, 2, "further writes → no second escalation");
    assert.equal(st("acc-e")!.unconfirmedWrites, 8);
    // Announced as critical already: never an escalation.
    sent.length = 0;
    now = T0;
    await lost("acc-e2", f("5xx", 1));
    now = T0 + MIN;
    await lost("acc-e2", f("5xx", 4));
    assert.deepEqual(sent.map((s) => s.severity), ["critical"], "a critical transition is never escalated");
    console.log("ok: 4. escalation: ONE critical « now N unconfirmed writes » on the first writes after a warning; never twice, never after a critical");

    // ── 5. The daily reminder ────────────────────────────────────────────
    reset();
    now = T0;
    await lost("acc-r", f("5xx", 0));
    now = T0 + 2 * HOUR;
    await lost("acc-r", f("5xx", 2));
    assert.equal(sent.length, 2, "transition + escalation");
    now = T0 + 2 * HOUR + DAY - MIN;
    assert.equal(await sweep(), 0, "under 24 h after the last alert → nothing");
    now = T0 + 2 * HOUR + DAY;
    assert.equal(await sweep(), 1);
    const rem = sent[2];
    assert.equal(rem.severity, "warning");
    assert.equal(rem.key, "daily_reminders:2026-12-10");
    assert.match(rem.body, /Call records still not delivered \(1 account\):\n- acc-r: 2 call records lost since 2026-12-09T12:00:00\.000Z/);
    assert.match(rem.body, /2 unconfirmed writes in them/);
    assert.equal(st("acc-r")!.lastAlertAt, now);
    now += 5 * MIN;
    assert.equal(await sweep(), 0, "one reminder a day");
    now = T0 + 2 * HOUR + 2 * DAY;
    // Still failing on day 2 (an event keeps the incident from closing).
    await lost("acc-r", f("5xx", 0));
    assert.equal(await sweep(), 1, "the next day's reminder");
    assert.equal(sent.length, 4);
    console.log("ok: 5. the daily reminder (warning): since + count + total writes, 24 h after the last alert, once a day");

    // ── 6. Recovery on a delivered call-end ──────────────────────────────
    reset();
    now = T0;
    await delivered("acc-v");
    assert.equal(sent.length, 0, "a success without an announced incident → nothing");
    assert.equal(reads, 1);
    now = T0 + 10 * MIN;
    await delivered("acc-v");
    assert.equal(reads, 1, "memo: a second success within the hour does not read the state");
    await lost("acc-v", f("5xx", 1));
    assert.equal(sent.length, 1);
    now = T0 + 20 * MIN;
    await lost("acc-v", f("thrown", 1));
    reads = 0;
    now = T0 + 30 * MIN;
    await delivered("acc-v");
    assert.equal(reads, 1, "a not-delivered event clears the memo: the next success reads the state");
    assert.equal(sent.length, 1, "a success 10 min after the last lost record (a flap) → no recovery yet");
    assert.ok(st("acc-v"), "… the incident stays open");
    now = T0 + 45 * MIN;
    await delivered("acc-v");
    assert.equal(reads, 2, "an incident still settling: no memo, the next success reads again");
    assert.equal(sent.length, 1, "25 min after the last lost record → still settling");
    now = T0 + 50 * MIN;
    await delivered("acc-v");
    assert.equal(sent.length, 2, "30 min after the last lost record → ONE recovery");
    assert.equal(sent[1].severity, "info");
    assert.equal(sent[1].subject, "Call-end delivered again");
    assert.match(sent[1].body, /2 lost since 2026-12-09T12:10:00\.000Z, with 2 unconfirmed writes/);
    assert.equal(st("acc-v"), undefined, "the state cleared");
    now = T0 + 55 * MIN;
    await delivered("acc-v");
    assert.equal(sent.length, 2, "one recovery");
    now = T0 + 2 * HOUR;
    await lost("acc-v", f("5xx", 0));
    assert.equal(sent.length, 3, "after the recovery, a new transition");
    // A flapping endpoint: lost / delivered alternating every 5 min for 24 h → ONE transition, no pair per flap.
    reset();
    now = T0;
    for (let i = 0; i < 24 * 12; i++) {
      now = T0 + i * 5 * MIN;
      await (i % 2 === 0 ? lost("acc-flap", f("5xx", 0)) : delivered("acc-flap"));
    }
    assert.deepEqual(sent.map((s) => s.subject), ["Call-end not delivered; 0 unconfirmed writes in it"], "24 h of flapping → the transition only");
    assert.equal(st("acc-flap")!.count, 144);
    now = T0 + DAY;
    assert.equal(await sweep(), 1, "… then the daily reminder");
    now += 30 * MIN;
    await delivered("acc-flap");
    assert.equal(sent.at(-1)!.subject, "Call-end delivered again", "settled → ONE recovery");
    console.log("ok: 6. recovery: « delivered again » (info) on the next successful call-end ≥ 30 min after the last lost record, state cleared; a flap keeps the incident open; success-path reads ≤ 1 per hour when nothing is announced");

    // ── 6b. The settle window at its edges: 0 / 29 / 31 minutes ─────────
    assert.equal(m.CALL_END_RECOVERY_SETTLE_MS, 30 * MIN, "the settle window is the named 30-minute constant");
    reset();
    now = T0;
    await lost("acc-edge", f("5xx", 1));
    assert.equal(sent.length, 1, "the transition");
    await delivered("acc-edge");
    assert.equal(sent.length, 1, "0 min after the last lost record → no recovery");
    now = T0 + 29 * MIN;
    await delivered("acc-edge");
    assert.equal(sent.length, 1, "29 min → still settling, no recovery");
    assert.ok(st("acc-edge"), "… the incident stays open");
    now = T0 + 31 * MIN;
    await delivered("acc-edge");
    assert.equal(sent.length, 2, "31 min → ONE recovery");
    assert.equal(sent[1].subject, "Call-end delivered again");
    assert.equal(st("acc-edge"), undefined, "the state cleared");
    console.log("ok: 6b. the settle window edges: 0 and 29 min → no recovery, 31 min → one");

    // ── 7. The 3-day close ───────────────────────────────────────────────
    reset();
    now = T0;
    await lost("acc-q", f("5xx", 1));
    now = T0 + 3 * DAY - MIN;
    await sweep();
    assert.ok(st("acc-q"), "under 3 days: still open");
    assert.equal(sent.at(-1)!.key, "daily_reminders:2026-12-12", "… and that day's combined message (its reminder) went out");
    now = T0 + 3 * DAY;
    assert.equal(await sweep(), 0, "the close is due, but the day's combined message already went out");
    assert.ok(st("acc-q"), "… so nothing moves");
    now = Date.parse("2026-12-13T04:55:00Z"); // 06:55 in Jerusalem: quiet hours
    assert.equal(await sweep(), 0, "the next day, quiet hours → held");
    now = Date.parse("2026-12-13T05:00:00Z"); // 07:00 in Jerusalem
    assert.equal(await sweep(), 1, "the next day's message carries the close");
    const closes = sent.filter((s) => /Closed after 3 quiet days/.test(s.body));
    assert.equal(closes.length, 1);
    assert.equal(closes[0].severity, "info");
    assert.match(closes[0].body, /- acc-q: call-end: no lost call record for 3 days, closed; 1 lost in total since 2026-12-09T12:00:00\.000Z/);
    assert.equal(st("acc-q"), undefined, "the state cleared");
    const before = sent.length;
    now += HOUR;
    await sweep();
    assert.equal(sent.length, before, "nothing after the close");
    await lost("acc-q", f("5xx", 1));
    assert.equal(sent.length, before + 1, "a later event = a new transition");
    // The sweep missed the close: an event after 3 quiet days is a transition too.
    reset();
    now = T0;
    await lost("acc-q2", f("5xx", 0));
    now = T0 + 4 * DAY;
    await lost("acc-q2", f("5xx", 0));
    assert.equal(sent.length, 2);
    assert.equal(st("acc-q2")!.failingSince, now);
    console.log("ok: 7. 3 quiet days → ONE closing line (info), state cleared, nothing after; a later event is a new transition");

    // ── 8. Quiet hours ───────────────────────────────────────────────────
    reset();
    now = NIGHT;
    await lost("acc-night0", f("5xx", 0));
    assert.equal(sent.length, 0, "a 0-write transition (warning) waits outside quiet hours");
    assert.equal(st("acc-night0"), undefined, "… and leaves no state: the next event retries");
    await lost("acc-night1", f("5xx", 1));
    assert.deepEqual(sent.map((s) => s.severity), ["critical"], "a transition with writes ignores quiet hours");
    now = NIGHT + DAY;
    await lost("acc-night1", f("5xx", 0));
    assert.equal(await sweep(), 0, "the reminder (warning) waits outside quiet hours");
    now = Date.parse("2026-12-11T05:00:00Z"); // 07:00 in Jerusalem
    assert.equal(await sweep(), 1, "… and goes out on the first tick after 07:00");
    console.log("ok: 8. quiet hours: warning transition / reminder wait; critical transition goes out at night");

    // ── 9. An undelivered send keeps the state ──────────────────────────
    reset();
    now = T0;
    deliver = false;
    await lost("acc-u", f("5xx", 1));
    assert.equal(st("acc-u"), undefined, "transition not sent → no state");
    assert.equal(hours.size, 0, "… and no hour row");
    deliver = true;
    await lost("acc-u", f("5xx", 1));
    assert.equal(sent.length, 1, "the next event retries the transition");
    deliver = false;
    now = T0 + 40 * MIN;
    await delivered("acc-u");
    assert.ok(st("acc-u"), "recovery not sent → the state stays");
    deliver = true;
    now = T0 + 45 * MIN;
    await delivered("acc-u");
    assert.equal(sent.length, 2, "the next success retries the recovery");
    console.log("ok: 9. a send that doesn't go out leaves the state; the next event / success retries");

    // ── 10. Collapse across accounts ─────────────────────────────────────
    reset();
    const H0 = Date.parse("2026-12-09T12:05:00Z");
    now = H0;
    for (const u of ["c1", "c2", "c3"]) await lost(u, f("5xx", 0));
    assert.equal(sent.length, 3, "3 accounts → 3 per-account alerts");
    await lost("c4", f("5xx", 0));
    assert.equal(sent.length, 4);
    assert.equal(sent[3].key, callEndCollapseKey(H0));
    assert.equal(sent[3].subject, "Call-end not delivered on several accounts: 4");
    assert.equal(sent[3].severity, "warning");
    assert.match(sent[3].body, /- c1\n- c2\n- c3\n- c4\n/);
    assert.ok(st("c4"), "a collapsed transition still announces its state");
    await lost("c5", f("5xx", 2));
    assert.equal(sent.length, 4, "5th account → muted");
    assert.ok(st("c5"), "a muted transition still announces its state");
    await lost("c1", f("5xx", 0));
    assert.equal(sent.length, 4, "an announced account → nothing");
    now = H0 + HOUR;
    await lost("c6", f("5xx", 0));
    assert.equal(sent.length, 5, "the next UTC hour → per-account again");
    assert.equal(sent[4].key, callEndAlertKey("c6", "warning"));
    // Pure: the collapse is critical when the 4th transition carries writes.
    reset();
    now = H0;
    for (const u of ["w1", "w2", "w3"]) await lost(u, f("5xx", 0));
    await lost("w4", f("5xx", 1));
    assert.deepEqual([sent[3].severity, sent[3].subject], ["critical", "Call-end not delivered on several accounts: 4"], "the collapse is critical when the 4th transition carries writes");
    const hr = { alerted: ["a", "b", "c"], details: {}, collapsedAt: null };
    const build = { single: () => ({ key: "s", subject: "s", body: "s", dedupMs: HOUR }), collapse: (l: string[], n: number) => ({ key: "c", subject: `n=${n}`, body: l.join(","), dedupMs: HOUR }) };
    const d4 = decideCollapse(hr, { account: "d" }, build, H0);
    assert.deepEqual(d4.next, { alerted: ["a", "b", "c", "d"], details: {}, collapsedAt: H0 });
    assert.deepEqual(decideCollapse(d4.next!, { account: "e" }, build, H0), { outcome: "muted" });
    assert.deepEqual(decideCollapse({ alerted: ["a"], details: {}, collapsedAt: null }, { account: "a" }, build, H0), { outcome: "muted" }, "per account: the same account twice in one hour → one alert");
    console.log("ok: 10. collapse: 1-3 per account, the 4th → ONE « several accounts: 4 », 5+ muted (state still announced), the next hour per account");

    // ── 11. Prune of hour rows older than 7 days ────────────────────────
    reset();
    now = Date.parse("2026-12-20T10:30:00Z");
    hours.set("call_end_hour:2026-12-12T09", { alerted: ["x"], details: {}, collapsedAt: null });
    hours.set("call_end_hour:2026-12-13T10", { alerted: ["x"], details: {}, collapsedAt: null });
    hours.set("call_end_hour:2026-12-13T11", { alerted: ["x"], details: {}, collapsedAt: null });
    await lost("acc-p1", f("5xx", 1));
    assert.deepEqual(prunes, ["call_end_hour:2026-12-13T10"], "a NEW hour row prunes the rows older than 7 days");
    assert.deepEqual([...hours.keys()].sort(), ["call_end_hour:2026-12-13T10", "call_end_hour:2026-12-13T11", "call_end_hour:2026-12-20T10"]);
    await lost("acc-p2", f("5xx", 1));
    assert.equal(prunes.length, 1, "an existing hour row → no second prune");
    console.log("ok: 11. a new hour row prunes the rows older than 7 days");

    // ── 12. Fail-open ────────────────────────────────────────────────────
    {
      reset();
      now = T0;
      const boom = async () => {
        throw new Error("mock failure");
      };
      const broken = { ...deps, state: { ...store, read: boom } };
      await onCallEndNotDelivered({ userId: "acc-f", fields: f("5xx", 2) }, broken);
      assert.equal(sent.length, 1, "state unreadable on an event → the transition alert");
      assert.deepEqual([sent[0].key, sent[0].severity, sent[0].dedupMs], ["call_end_not_delivered_writes:acc-f", "critical", DAY], "… on a 24 h ledger window");
      await onCallEndNotDelivered({ userId: "acc-f", fields: f("5xx", 2) }, broken);
      assert.equal(sent.length, 1, "… once a day");
      await onCallEndNotDelivered({ userId: "acc-f", fields: f("4xx", 0) }, broken);
      assert.deepEqual([sent[1].key, sent[1].severity], ["call_end_not_delivered:acc-f", "warning"], "fail-open severity by writes too");
      await onCallEndDelivered("acc-f", broken);
      assert.equal(sent.length, 2, "state unreadable on a success → nothing");
      assert.equal(await sweepWith({ ...deps, state: { ...store, list: boom } }), 0, "list unreadable → the daily pass sends nothing");

      reset();
      await onCallEndNotDelivered({ userId: "acc-h", fields: f("5xx", 0) }, { ...deps, hour: { ...hourStore, read: boom } });
      assert.equal(sent.length, 1, "hour row unreadable → the per-account transition");
      assert.equal(sent[0].key, "call_end_not_delivered:acc-h");
      assert.ok(st("acc-h"), "… and the state announced");

      reset();
      const writeBoom = { ...deps, state: { ...store, write: boom, clear: boom }, hour: { ...hourStore, write: boom, prune: boom } };
      await onCallEndNotDelivered({ userId: "acc-x", fields: f("5xx", 1) }, writeBoom);
      assert.equal(sent.length, 1, "a state write failure never stops the alert");
      assert.ok(logs.some((l) => /\[call-end-alert\] state write failed \(Error\)/.test(l)), "… and is logged (class only)");
      const syncBoom = {
        ...deps,
        now: () => {
          throw new Error("mock SYNC failure");
        },
      };
      await onCallEndNotDelivered({ userId: "acc-x", fields: f("5xx", 1) }, syncBoom);
      await onCallEndDelivered("acc-x", syncBoom);
      assert.equal(await sweepWith(syncBoom), 0);
      assert.ok(!logs.some((l) => l.includes("mock")), "never logs a thrown message");
      console.log("ok: 12. fail-open: state unreadable → transition on a 24 h window; hour unreadable → per account; write failures logged; nothing throws");
    }

    // ── 13. The monitor tick runs the sweep ─────────────────────────────
    {
      const { runMonitorTick } = await import("../../lib/monitoring");
      const ticks: number[] = [];
      const hb = async () => ({ at: T0 - 60_000, agentName: "a", version: "1" });
      const r = await runMonitorTick(T0, {
        readHeartbeat: hb,
        alert: async () => true,
        deliverRecoveries: async () => 0,
        dailyReminders: async (n) => {
          ticks.push(n);
          return 2;
        },
      });
      assert.deepEqual(ticks, [T0], "the tick runs the daily pass with its clock");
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
      console.log("ok: 13. the monitor tick runs the daily pass (its clock); a throwing pass never stops the tick");
    }

    // ── 16b. No caller data in any alert ────────────────────────────────
    for (const s of sent) {
      for (const bad of [CALLER, CALLER_NAME, "1555"]) assert.ok(!s.subject.includes(bad) && !s.body.includes(bad), `no caller data in an alert (${bad})`);
    }
  } finally {
    console.warn = warn;
    resetCallEndOkMemo();
  }

  const HANG = () => new Promise<never>(() => {});

  // ── 14. The intake ─────────────────────────────────────────────────────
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
    const savedDeps = { ...callEndDeps };
    const handled: string[] = [];
    console.log = capture;
    console.warn = capture;
    console.error = capture;
    try {
      callEndDeps.now = () => T0;
      callEndDeps.alert = async () => true;
      callEndDeps.hour = { read: async () => null, write: async () => {}, prune: async () => {} };
      callEndDeps.state = {
        read: async (u: string) => {
          handled.push(u);
          return null;
        },
        write: async () => {},
        clear: async () => {},
        list: async () => [],
      };
      resetCallEndOkMemo();
      const posted = {
        source: "agent",
        event: "call_end_not_delivered",
        message: `call record for ${CALLER} (${CALLER_NAME}) lost: booking 2026-12-10 09:30`,
        level: "error",
        userId: "acc-route",
        metadata: {
          lastFailure: "5xx",
          attempts: 3,
          unconfirmedWrites: 2,
          callerNumber: CALLER,
          callerName: CALLER_NAME,
          transcript: [{ role: "user", text: "book me at 09:30" }],
          toNumber: "+15550002222",
        },
      };
      const base = await post({ source: "agent", event: "call_started", message: "x", userId: "acc-route" });
      const baseline = { status: base.status, body: await base.json() };
      assert.deepEqual(baseline, { status: 200, body: { ok: true } });

      const res = await post(posted);
      assert.deepEqual({ status: res.status, body: await res.json() }, baseline, "the worker gets the same answer");
      await callEndAlertsSettled();
      assert.deepEqual(handled, ["acc-route"], "probe: the state handler is reached with the account");
      const row = mirrored.find((r) => r.tag === "[agent:call_end_not_delivered]");
      assert.ok(row, "the event is stored under its own name");
      assert.deepEqual(Object.keys(row.metadata).sort(), ["attempts", "lastFailure", "unconfirmedWrites"], "EXACTLY lastFailure / attempts / unconfirmedWrites: every extra key dropped");
      assert.deepEqual(row.metadata, { lastFailure: "5xx", attempts: 3, unconfirmedWrites: 2 });
      assert.equal(row.message, "call-end not delivered: 3 attempts, last 5xx, 2 unconfirmed writes", "a fixed message, never the posted one");
      for (const bad of [CALLER, "0001111", CALLER_NAME, "09:30", "book me"]) assert.ok(!JSON.stringify(row).includes(bad), `no caller data stored (${bad})`);

      mirrored.length = 0;
      await post({ ...posted, metadata: { lastFailure: "timeout", attempts: 99999, unconfirmedWrites: "7" } });
      await callEndAlertsSettled();
      assert.deepEqual(mirrored.find((r) => r.tag === "[agent:call_end_not_delivered]")!.metadata, { lastFailure: "other", attempts: 1000, unconfirmedWrites: 0 }, "unknown → « other », clamped");

      handled.length = 0;
      await post({ ...posted, userId: undefined, metadata: { ...posted.metadata, origin: { userId: "acc-origin" } } });
      await callEndAlertsSettled();
      assert.deepEqual(handled, ["acc-origin"], "the account resolved from metadata.origin.userId");

      // Other events are untouched by the reduction (a key the worker sends
      // on call_ended: lib/events/worker-intake.ts keeps only those).
      mirrored.length = 0;
      await post({ source: "agent", event: "call_ended", message: "posted text", userId: "acc-route", metadata: { transcriptEntries: 12 } });
      const other = mirrored.find((r) => r.tag === "[agent:call_ended]");
      assert.equal(other?.message, "posted text");
      assert.equal(other?.metadata["transcriptEntries"], 12);

      const boom = async () => {
        throw new Error("mock failure");
      };
      callEndDeps.state = { read: boom, write: boom, clear: boom, list: boom };
      callEndDeps.hour = { read: boom, write: boom, prune: boom };
      callEndDeps.alert = boom;
      const thr = await post(posted);
      assert.deepEqual({ status: thr.status, body: await thr.json() }, baseline, "a throwing handler → the same answer");
      await callEndAlertsSettled();
      callEndDeps.now = () => {
        throw new Error("mock SYNC failure");
      };
      const syncThr = await post(posted);
      assert.deepEqual({ status: syncThr.status, body: await syncThr.json() }, baseline, "a synchronously throwing handler → the same answer");
      await callEndAlertsSettled();
      callEndDeps.now = () => T0;

      assert.equal(await within(HANG(), 50), "timeout", "probe: the timing sensor reports a hang");
      let hung = 0;
      const hang = () => {
        hung++;
        return HANG();
      };
      callEndDeps.state = { read: hang, write: HANG, clear: HANG, list: HANG };
      callEndDeps.hour = { read: hang, write: HANG, prune: HANG };
      callEndDeps.alert = HANG;
      const started = Date.now();
      for (const md of [posted.metadata, { lastFailure: "thrown", attempts: 3, unconfirmedWrites: 0 }]) {
        const r = await within(post({ ...posted, metadata: md }), 200);
        assert.notEqual(r, "timeout", "a hanging handler never delays the answer (< 200 ms)");
        assert.deepEqual({ status: (r as Response).status, body: await (r as Response).json() }, baseline);
      }
      assert.ok(hung >= 2, "the hanging reads were really reached");
      forgetCallEndAlertsInFlight();
      saved.log(`ok: 14. intake: same answer; stored EXACTLY { lastFailure, attempts, unconfirmedWrites } + a fixed message; unknown → « other »; throw / hang never change nor delay the answer (${Date.now() - started} ms)`);
    } finally {
      Object.assign(console, saved);
      Object.assign(callEndDeps, savedDeps);
      resetCallEndOkMemo();
    }
  }

  // ── 15. The calls/end hook: synchronous under throw / hang ─────────────
  {
    const savedDeps = { ...callEndDeps };
    const savedWarn = console.warn;
    console.warn = () => {};
    try {
      let hung = 0;
      callEndDeps.now = () => T0;
      callEndDeps.state = {
        read: () => {
          hung++;
          return HANG();
        },
        write: HANG,
        clear: HANG,
        list: HANG,
      };
      callEndDeps.alert = HANG;
      resetCallEndOkMemo();
      const t = Date.now();
      const p = fireCallEndDelivered("acc-hook");
      assert.ok(Date.now() - t < 50, "the hook returns at once under a hanging state read");
      assert.equal(await within(p, 50), "timeout", "… while the handler is still hanging (it was reached)");
      assert.equal(hung, 1);
      forgetCallEndAlertsInFlight();
      callEndDeps.now = () => {
        throw new Error("mock SYNC failure");
      };
      assert.doesNotThrow(() => fireCallEndDelivered("acc-hook"), "a synchronous throw never escapes the hook");
      await callEndAlertsSettled();
      console.log("ok: 15. the calls/end hook returns at once under a hanging / throwing handler (the route itself: call-end-delivered-db)");
    } finally {
      console.warn = savedWarn;
      Object.assign(callEndDeps, savedDeps);
      resetCallEndOkMemo();
    }
  }

  // ── 16. Classification: admin-only ─────────────────────────────────────
  {
    const { EVENT_CLASSES, eventClass, intakeEventName, WORKER_EVENT_UNCLASSIFIED } = await import("../../lib/event-classes");
    const { eventsForViewer, isAdminOnlyEvent } = await import("../../lib/engine-visibility");
    assert.equal(EVENT_CLASSES["call_end_not_delivered"], "admin");
    assert.equal(eventClass("call_end_not_delivered"), "admin");
    assert.equal(isAdminOnlyEvent("call_end_not_delivered"), true);
    const stored = intakeEventName({ event: "call_end_not_delivered", metadata: { lastFailure: "5xx" } });
    assert.equal(stored.event, "call_end_not_delivered", "kept under its own name");
    assert.notEqual(stored.event, WORKER_EVENT_UNCLASSIFIED);
    const row = { id: "r1", level: "error", event: "call_end_not_delivered", message: "call-end not delivered: 3 attempts, last 5xx, 2 unconfirmed writes", metadata: { lastFailure: "5xx", attempts: 3, unconfirmedWrites: 2 }, userId: "acc-route" };
    assert.deepEqual(eventsForViewer([row], false), [], "a tenant's read is DENIED");
    assert.equal(eventsForViewer([row], true).length, 1, "the admin sees it");
    console.log("ok: 16. call_end_not_delivered is ADMIN-ONLY (tenant read denied), kept under its own name at intake; no caller data in alerts");
  }

  finished = true;
  console.log("call-end-alert: all passed");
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
    console.error("call-end-alert: exited before the end (a hung await)");
    process.exitCode = 1;
  }
});

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

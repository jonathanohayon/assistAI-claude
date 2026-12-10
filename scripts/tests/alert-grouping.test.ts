// Alert grouping across accounts (lib/agent/alert-grouping.ts,
// lib/agent/daily-reminders.ts): every path that can send a message is
// collapsed across accounts in both directions.
// The probe (the previous commit of this file, on the code before grouping):
// 10 due reminders → 10 messages; 10 read transitions in an hour → 10; 10
// recoveries in an hour → 10. Here the same inputs give the grouped counts.
// Sections:
//   1. the daily combined message: 10 accounts × 3 kinds due → ONE message,
//      sections in order, the highest severity, every state advanced;
//   2. severity = the highest part (pure);
//   3. the send not going out (failure, quiet hours) → no state moves;
//   4. one unreadable row skipped, the others sent; a failing commit isolated;
//   5. more than 20 lines → « …and N more », every state advanced;
//   6. one due reminder → the message with one line; the closes' section;
//      an early part rides, never triggers;
//   7. read transitions: the collapse; the held ones released at 07:00;
//   8. per-account counting (one account, two families, one hour → one alert);
//   9. recoveries: read / write / call-end collapse;
//  10. call-end transitions and escalations: the collapse, per account;
//  11. the monitor tick's real wiring sends the combined message;
//  12. the scenarios of the arithmetic table (A: 10 × 3 overnight;
//      B: one account; C: three days) through the real functions.
// Mock data only: in-memory stores, a mock ledger with quiet hours, a
// simulated clock, no DB, no network.
// Run with:  TZ=UTC npx tsx scripts/tests/alert-grouping.test.ts
//            TZ=Asia/Jerusalem npx tsx scripts/tests/alert-grouping.test.ts

import assert from "node:assert/strict";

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
// 12:00 UTC = 14:00 in Jerusalem (December, UTC+2): outside quiet hours.
const T0 = Date.parse("2026-12-09T12:00:00Z");

type AlertArgs = Parameters<typeof import("../../lib/alerts").alertAdmins>[0];

let finished = false;

async function main() {
  const to = await import("../../lib/agent/tool-outcome-alert");
  const ce = await import("../../lib/agent/call-end-alert");
  const g = await import("../../lib/agent/alert-grouping");
  const { sendDailyReminders, buildDailyReminders } = await import("../../lib/agent/daily-reminders");
  const { shouldDeliver, isQuietHours } = await import("../../lib/monitoring-rules");
  type Fam = import("../../lib/agent/tool-outcome-alert").ToolFamily;
  type RState = import("../../lib/agent/tool-outcome-alert").ToolOutcomeState;
  type WState = import("../../lib/agent/tool-outcome-alert").WriteState;
  type CState = import("../../lib/agent/call-end-alert").CallEndState;
  type Hour = import("../../lib/agent/alert-grouping").CollapseHour;
  type Fields = import("../../lib/agent/tool-outcome-alert").ToolOutcomeFields;

  // ── The mocks ────────────────────────────────────────────────────────────
  let now = T0;
  let deliver = true;
  const sent: Array<AlertArgs & { at: number }> = [];
  // alertAdmins' semantics: quiet hours for warning / info, one send per key per dedupMs.
  const ledger = new Map<string, number>();
  const alert = async (a: AlertArgs) => {
    if (!deliver) return false;
    if (!shouldDeliver(a.severity ?? "critical", new Date(now))) return false;
    const last = ledger.get(a.key);
    if (last !== undefined && now - last < a.dedupMs) return false;
    ledger.set(a.key, now);
    sent.push({ ...a, at: now });
    return true;
  };
  const reads = new Map<string, RState | null>();
  const writes = new Map<string, WState | null>();
  const callEnds = new Map<string, CState | null>();
  const hours = new Map<string, Hour>();
  const famStore = <T,>(map: Map<string, T | null>) => ({
    read: async (u: string, f: Fam) => structuredClone(map.get(`${u}:${f}`) ?? null),
    write: async (u: string, f: Fam, st: T) => void map.set(`${u}:${f}`, structuredClone(st)),
    clear: async (u: string, f: Fam) => void map.delete(`${u}:${f}`),
    list: async () =>
      [...map.entries()].map(([k, st]) => {
        const i = k.lastIndexOf(":");
        return { userId: k.slice(0, i), family: k.slice(i + 1) as Fam, state: structuredClone(st) };
      }),
  });
  const hourStore = {
    read: async (k: string) => structuredClone(hours.get(k) ?? null),
    write: async (k: string, st: Hour) => void hours.set(k, structuredClone(st)),
    prune: async () => {},
  };
  const toDeps = { alert, state: famStore<RState>(reads), writeState: famStore<WState>(writes), hour: hourStore, now: () => now };
  const ceStore = {
    read: async (u: string) => structuredClone(callEnds.get(u) ?? null),
    write: async (u: string, st: CState) => void callEnds.set(u, structuredClone(st)),
    clear: async (u: string) => void callEnds.delete(u),
    list: async () => [...callEnds.entries()].map(([userId, st]) => ({ userId, state: structuredClone(st) })),
  };
  const ceDeps = { alert, state: ceStore, hour: hourStore, now: () => now };
  const daily = () =>
    sendDailyReminders({ sources: [(n) => to.collectToolOutcomeDue(toDeps, n), (n) => ce.collectCallEndDue(ceDeps, n)], send: alert }, now);
  const reset = () => {
    sent.length = 0;
    ledger.clear();
    reads.clear();
    writes.clear();
    callEnds.clear();
    hours.clear();
    deliver = true;
    to.resetToolOutcomeOkMemo();
    ce.resetCallEndOkMemo();
  };
  const ev = (u: string, fields: Fields) => to.onToolOutcome({ userId: u, fields }, toDeps);
  const rd = (family: Fam, outcome: "not_known" | "done" = "not_known"): Fields =>
    outcome === "done" ? { family, access: "read", outcome } : { family, access: "read", outcome, kind: "timeout" };
  const wr = (family: Fam, outcome: "not_known" | "done" = "not_known"): Fields =>
    outcome === "done" ? { family, access: "write", outcome } : { family, access: "write", outcome, kind: "5xx" };
  const lost = (u: string, unconfirmedWrites = 1) => ce.onCallEndNotDelivered({ userId: u, fields: { lastFailure: "5xx", attempts: 3, unconfirmedWrites } }, ceDeps);
  const delivered = (u: string) => ce.onCallEndDelivered(u, ceDeps);
  const ids = (n: number, p = "acc") => Array.from({ length: n }, (_, i) => `${p}-${String(i + 1).padStart(2, "0")}`);
  // Announced incidents, stored as their state machines leave them.
  const readIncident = (u: string, f: Fam, at: number, failedAgainAt: number | null = at + HOUR): void =>
    void reads.set(`${u}:${f}`, { pendingReads: [], failingSince: at, lastAlertAt: at, access: "read", kinds: ["timeout"], failedAgainAt, recoveredAt: null });
  const writeIncident = (u: string, f: Fam, at: number, lastNotKnownAt = at + HOUR): void =>
    void writes.set(`${u}:${f}`, { failingSince: at, lastAlertAt: at, count: 2, lastNotKnownAt });
  const callEndIncident = (u: string, at: number, lastAt = at + HOUR): void =>
    void callEnds.set(u, { failingSince: at, lastAlertAt: at, count: 3, unconfirmedWrites: 1, lastAt });

  const warn = console.warn;
  const logs: string[] = [];
  console.warn = (...a: unknown[]) => void logs.push(a.map(String).join(" "));
  try {
    // ── 1. The daily combined message ─────────────────────────────────────
    reset();
    for (const u of ids(10)) {
      readIncident(u, "calendar", T0);
      writeIncident(u, "orders", T0);
      callEndIncident(u, T0);
    }
    now = T0 + DAY - 5 * MIN;
    assert.equal(await daily(), 0, "5 min before +24 h → nothing due");
    now = T0 + DAY;
    assert.equal(await daily(), 30, "+24 h: 30 parts due");
    assert.equal(sent.length, 1, "probe was 10 per kind: now ONE combined message");
    const msg = sent[0];
    assert.deepEqual([msg.key, msg.severity, msg.dedupMs], ["daily_reminders:2026-12-10", "warning", DAY]);
    assert.equal(msg.subject, "Daily reminder: 30 open incidents on 10 accounts");
    const order = ["Agent tool reads still failing (10 accounts)", "Agent tool writes still unconfirmed (10 accounts)", "Call records still not delivered (10 accounts)"].map((h) => msg.body.indexOf(h));
    assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], "three sections, in order");
    assert.match(msg.body, /- acc-01: calendar \(read\) failing since 2026-12-09 12:00 UTC \(timeout\)/);
    assert.match(msg.body, /- acc-01: orders: 2 unconfirmed writes since 2026-12-09T12:00:00\.000Z/);
    assert.match(msg.body, /- acc-01: 3 call records lost since 2026-12-09T12:00:00\.000Z \(the last at 2026-12-09T13:00:00\.000Z\), 1 unconfirmed writes in them/);
    assert.equal(msg.body.split("\n").filter((l) => l.startsWith("- ")).length, 30, "one line per account per section");
    for (const u of ids(10)) {
      assert.deepEqual([reads.get(`${u}:calendar`)!.lastAlertAt, reads.get(`${u}:calendar`)!.failedAgainAt], [now, null], `read state advanced (${u})`);
      assert.equal(writes.get(`${u}:orders`)!.lastAlertAt, now, `write state advanced (${u})`);
      assert.equal(callEnds.get(u)!.lastAlertAt, now, `call-end state advanced (${u})`);
    }
    now += 5 * MIN;
    assert.equal(await daily(), 0, "the next tick → nothing more");
    assert.equal(sent.length, 1);
    console.log("ok: 1. 10 accounts × 3 kinds due → ONE combined message (3 sections, one line per account), every state advanced");

    // ── 2. Severity = the highest part ────────────────────────────────────
    {
      const item = (severity: "critical" | "warning" | "info") => ({ section: "closed" as const, account: "a", text: "t", severity, commit: async () => {} });
      assert.equal(buildDailyReminders([item("info")], T0).severity, "info");
      assert.equal(buildDailyReminders([item("info"), item("warning")], T0).severity, "warning");
      assert.equal(buildDailyReminders([item("info"), item("critical"), item("warning")], T0).severity, "critical");
      console.log("ok: 2. the combined message's severity is the highest of its parts");
    }

    // ── 3. The send not going out → nothing moves ─────────────────────────
    reset();
    for (const u of ids(10)) {
      readIncident(u, "contacts", T0);
      writeIncident(u, "calendar", T0);
      callEndIncident(u, T0);
    }
    const snapshot = () => JSON.stringify([[...reads], [...writes], [...callEnds]]);
    const before = snapshot();
    now = T0 + DAY;
    deliver = false;
    assert.equal(await daily(), 0);
    assert.equal(snapshot(), before, "the send failing → no state moves");
    deliver = true;
    now = Date.parse("2026-12-10T22:00:00Z"); // 00:00 in Jerusalem: quiet hours
    assert.equal(await daily(), 0);
    assert.equal(snapshot(), before, "quiet hours → no state moves");
    now = Date.parse("2026-12-11T05:00:00Z"); // 07:00 in Jerusalem
    assert.equal(await daily(), 30, "the first tick after 07:00 sends it");
    assert.equal(sent.length, 1);
    console.log("ok: 3. the combined message not going out (failure, quiet hours) → no state moves; the next tick retries");

    // ── 4. One unreadable row skipped; a failing commit isolated ──────────
    reset();
    for (const u of ids(5)) writeIncident(u, "orders", T0);
    writes.set("acc-bad:orders", null);
    now = T0 + DAY;
    logs.length = 0;
    assert.equal(await daily(), 5, "the readable rows are sent");
    assert.doesNotMatch(sent[0].body, /acc-bad/);
    assert.ok(logs.some((l) => /1 unreadable state row\(s\) skipped/.test(l)), "the skip is logged");
    assert.equal(writes.get("acc-bad:orders"), null, "the unreadable row is left alone");
    reset();
    for (const u of ids(3)) writeIncident(u, "orders", T0);
    const failing = { ...toDeps, writeState: { ...toDeps.writeState, read: async (u: string, f: Fam) => { if (u === "acc-02") throw new Error("mock read failure"); return structuredClone(writes.get(`${u}:${f}`) ?? null); } } };
    now = T0 + DAY;
    assert.equal(await sendDailyReminders({ sources: [(n) => to.collectToolOutcomeDue(failing, n)], send: alert }, now), 3);
    assert.deepEqual(["acc-01", "acc-02", "acc-03"].map((u) => writes.get(`${u}:orders`)!.lastAlertAt), [now, T0, now], "one failing state update never stops the others");
    // A source that throws is skipped; the other kinds are sent.
    reset();
    callEndIncident("acc-ce", T0);
    now = T0 + DAY;
    const brokenSource = async () => {
      throw new Error("mock list failure");
    };
    assert.equal(await sendDailyReminders({ sources: [brokenSource, (n) => ce.collectCallEndDue(ceDeps, n)], send: alert }, now), 1);
    assert.equal(sent.length, 1);
    assert.equal(await sendDailyReminders({ sources: [(n) => ce.collectCallEndDue(ceDeps, n)], send: async () => { throw new Error("mock send failure"); } }, now + DAY), 0, "a throwing send → nothing, no throw");
    assert.equal(callEnds.get("acc-ce")!.lastAlertAt, now, "… and no state moved");
    for (const l of logs) assert.ok(!l.includes("mock"), `logs carry the class only: ${l}`);
    console.log("ok: 4. one unreadable row skipped (logged), the others sent; a failing update or source isolated; a throwing send moves nothing");

    // ── 5. More than 20 lines → « …and N more » ───────────────────────────
    reset();
    for (const u of ids(25)) writeIncident(u, "calendar", T0);
    now = T0 + DAY;
    assert.equal(await daily(), 25);
    const lines = sent[0].body.split("\n");
    assert.equal(lines.filter((l) => /^- acc-\d+: /.test(l)).length, 20, "20 account lines");
    assert.ok(lines.includes("- …and 5 more"), "then « …and 5 more », never a silent cut");
    assert.match(sent[0].body, /Agent tool writes still unconfirmed \(25 accounts\)/);
    for (const u of ids(25)) assert.equal(writes.get(`${u}:calendar`)!.lastAlertAt, now, `counted in the message → advanced (${u})`);
    assert.deepEqual(g.truncateLines(["a", "b", "c"], 2), ["a", "b", "…and 1 more"]);
    assert.deepEqual(g.truncateLines(["a", "b"], 2), ["a", "b"]);
    console.log("ok: 5. more than 20 lines in a section → 20 + « …and N more »; every state advanced");

    // ── 6. One due part; closes; an early part rides, never triggers ──────
    reset();
    writeIncident("acc-one", "contacts", T0);
    now = T0 + DAY;
    assert.equal(await daily(), 1);
    assert.equal(sent[0].subject, "Daily reminder: 1 open incident on 1 account");
    assert.match(sent[0].body, /Agent tool writes still unconfirmed \(1 account\):\n- acc-one: contacts: 2 unconfirmed writes/);
    reset();
    writeIncident("acc-wc", "orders", T0 - 3 * DAY, T0 - 3 * DAY); // quiet for 3 days → its close
    callEndIncident("acc-cc", T0 - 3 * DAY, T0 - 3 * DAY);
    now = T0;
    assert.equal(await daily(), 2);
    assert.equal(sent[0].severity, "info", "closes only → info");
    assert.match(sent[0].body, /Closed after 3 quiet days \(2 accounts\):\n- acc-cc: call-end: no lost call record for 3 days, closed; .*\n- acc-wc: orders writes: no unconfirmed write for 3 days, closed; 2 in total/);
    assert.equal(writes.size + callEnds.size, 0, "the closed states are cleared");
    reset();
    writeIncident("acc-early", "orders", T0 - DAY + 30 * MIN); // due in 30 min
    now = T0;
    assert.equal(await daily(), 0, "an early part alone never triggers a message");
    writeIncident("acc-due", "orders", T0 - DAY);
    assert.equal(await daily(), 2, "… it rides one that goes out");
    assert.match(sent[0].body, /- acc-due: orders.*\n- acc-early: orders/);
    assert.equal(writes.get("acc-early:orders")!.lastAlertAt, now, "… and is advanced with it");
    console.log("ok: 6. one due part → one line; the closes' own section (info alone); an early part rides, never triggers");

    // ── 7. Read transitions: the collapse; the 07:00 release ──────────────
    reset();
    now = T0;
    for (const u of ids(10)) for (let i = 0; i < 3; i++) await ev(u, rd("calendar"));
    assert.equal(sent.length, 4, "probe was 10: now 3 per account + ONE collapse");
    assert.deepEqual(sent.slice(0, 3).map((s) => s.key), ids(3).map((u) => to.toolOutcomeFailedAlertKey(u, "calendar")));
    assert.deepEqual([sent[3].key, sent[3].subject, sent[3].severity], ["tool_outcome_read_collapse:2026-12-09T12", "Agent reads failing on 4 accounts", "warning"]);
    assert.match(sent[3].body, /- acc-01 \(calendar\)\n- acc-02 \(calendar\)\n- acc-03 \(calendar\)\n- acc-04 \(calendar\)/);
    for (const u of ids(10)) assert.equal(reads.get(`${u}:calendar`)!.lastAlertAt, T0, `every read state announced, muted ones too (${u})`);
    // Held by quiet hours, released at 07:00 through the same collapse.
    reset();
    const NIGHT = Date.parse("2026-12-09T21:00:00Z"); // 23:00 in Jerusalem
    const SEVEN = Date.parse("2026-12-10T05:00:00Z"); // 07:00 in Jerusalem
    for (let t = NIGHT; t < SEVEN + 40 * MIN; t += 10 * MIN) {
      now = t;
      for (const u of ids(10)) await ev(u, rd("orders"));
    }
    assert.equal(sent.filter((s) => s.at < SEVEN).length, 0, "nothing at night (warning)");
    assert.deepEqual(sent.map((s) => s.subject), ["Agent orders tool failing (read)", "Agent orders tool failing (read)", "Agent orders tool failing (read)", "Agent reads failing on 4 accounts"], "the 07:00 release → 3 + ONE collapse");
    for (const u of ids(10)) assert.ok(reads.get(`${u}:orders`)!.lastAlertAt! >= SEVEN, `announced after 07:00 (${u})`);
    console.log("ok: 7. 10 read transitions in an hour → 3 + ONE « reads failing on 4 accounts »; the ones held by quiet hours too, at 07:00");

    // ── 8. Counting per ACCOUNT ───────────────────────────────────────────
    reset();
    now = T0;
    for (let i = 0; i < 3; i++) await ev("acc-x", rd("calendar"));
    for (let i = 0; i < 3; i++) await ev("acc-x", rd("orders"));
    assert.deepEqual(sent.map((s) => s.subject), ["Agent calendar tool failing (read)"], "one account, two families, one hour → ONE alert");
    assert.ok(reads.get("acc-x:orders")!.failingSince !== null, "… the second family announced (its reminder and recovery work)");
    assert.deepEqual(hours.get(g.collapseHourKey("tool_outcome_read", now))!.details["acc-x"], ["calendar", "orders"], "… and recorded for the hour's list");
    // Writes: the same.
    await ev("acc-x", wr("calendar"));
    await ev("acc-x", wr("contacts"));
    assert.deepEqual(sent.slice(1).map((s) => s.subject), ["Agent calendar tool failing (write)"], "writes: one account, two families → ONE alert");
    // The collapse counts accounts, not account × family.
    reset();
    now = T0;
    for (const u of ids(3)) for (const f of ["calendar", "orders"] as Fam[]) await ev(u, wr(f));
    assert.equal(sent.length, 3, "3 accounts × 2 families → 3 alerts, no collapse yet");
    await ev("acc-04", wr("contacts"));
    assert.deepEqual([sent.length, sent[3].subject], [4, "Unconfirmed writes on several accounts: 4"], "the 4th ACCOUNT → the collapse");
    assert.match(sent[3].body, /- acc-01 \(calendar, orders\)\n- acc-02 \(calendar, orders\)\n- acc-03 \(calendar, orders\)\n- acc-04 \(contacts\)/);
    // The per-ACCOUNT incident: another family failing in a LATER hour joins the account's incident.
    reset();
    now = T0 + HOUR;
    for (let i = 0; i < 3; i++) await ev("acc-y", rd("calendar"));
    await ev("acc-y", wr("calendar"));
    now = T0 + 2 * HOUR;
    for (let i = 0; i < 3; i++) await ev("acc-y", rd("orders"));
    await ev("acc-y", wr("orders"));
    now = T0 + 3 * HOUR;
    for (let i = 0; i < 3; i++) await ev("acc-y", rd("contacts"));
    await ev("acc-y", wr("contacts"));
    assert.deepEqual(sent.map((s) => s.subject), ["Agent calendar tool failing (read)", "Agent calendar tool failing (write)"], "one account's families failing in 3 different hours → ONE alert per access");
    for (const f of ["orders", "contacts"] as Fam[]) {
      assert.ok(reads.get(`acc-y:${f}`)!.failingSince !== null && writes.get(`acc-y:${f}`), `the joined family is announced (${f})`);
    }
    now = T0 + 2 * DAY;
    for (const f of ["calendar", "orders", "contacts"] as Fam[]) await ev("acc-y", rd(f));
    sent.length = 0;
    await daily();
    assert.match(sent[0].body, /- acc-y: calendar \(read\)[^\n]*; orders \(read\)[^\n]*; contacts \(read\)/, "… and shows in the account's reminder line");
    assert.match(sent[0].body, /- acc-y: calendar: [^\n]*; orders: [^\n]*; contacts: /);
    // Once the account recovered, a new family failing is a new transition.
    sent.length = 0;
    now = T0 + 3 * DAY;
    for (const f of ["calendar", "orders", "contacts"] as Fam[]) {
      await ev("acc-y", rd(f, "done"));
      await ev("acc-y", wr(f, "done"));
    }
    assert.equal(reads.size + writes.size, 0, "every family recovered (each its own « OK again », folded per hour)");
    now += 2 * HOUR;
    await ev("acc-y", wr("orders"));
    assert.equal(sent.at(-1)!.subject, "Agent orders tool failing (write)", "after the recovery, a new failure is a new transition");
    console.log("ok: 8. counting per account: one account's families in one hour → one alert; the collapse at the 4th ACCOUNT; a family failing in a later hour joins the account's incident");

    // ── 9. Recoveries ─────────────────────────────────────────────────────
    reset();
    for (const u of ids(10)) {
      readIncident(u, "calendar", T0 - DAY);
      writeIncident(u, "orders", T0 - DAY);
      callEndIncident(u, T0 - DAY);
    }
    now = T0;
    for (const u of ids(10)) await ev(u, rd("calendar", "done"));
    assert.equal(sent.length, 4, "probe was 10: 10 read recoveries in an hour → 3 + ONE");
    assert.deepEqual([sent[3].key, sent[3].subject, sent[3].severity], ["tool_outcome_read_recovered_collapse:2026-12-09T12", "4 accounts recovered: agent reads OK again", "info"]);
    assert.equal(reads.size, 0, "every read state cleared, muted ones too");
    sent.length = 0;
    for (const u of ids(10)) await ev(u, wr("orders", "done"));
    assert.deepEqual(sent.map((s) => s.subject), ["Agent tool writes OK again (orders)", "Agent tool writes OK again (orders)", "Agent tool writes OK again (orders)", "4 accounts recovered: agent writes OK again"]);
    assert.equal(writes.size, 0);
    sent.length = 0;
    for (const u of ids(10)) await delivered(u);
    assert.deepEqual(sent.map((s) => s.subject), ["Call-end delivered again", "Call-end delivered again", "Call-end delivered again", "4 accounts recovered: call-end delivered again"]);
    assert.match(sent[3].body, /- acc-01\n- acc-02\n- acc-03\n- acc-04\n/);
    assert.equal(callEnds.size, 0);
    // One account recovering two families in one hour → one message.
    reset();
    readIncident("acc-z", "calendar", T0 - DAY);
    readIncident("acc-z", "orders", T0 - DAY);
    now = T0;
    await ev("acc-z", rd("calendar", "done"));
    await ev("acc-z", rd("orders", "done"));
    assert.deepEqual([sent.length, reads.size], [1, 0], "one account, two families recovering → ONE « OK again », both cleared");
    // Held by quiet hours: released at 07:00 through the same collapse.
    reset();
    for (const u of ids(10)) readIncident(u, "contacts", T0 - DAY);
    now = Date.parse("2026-12-09T23:00:00Z"); // 01:00 in Jerusalem
    for (const u of ids(10)) await ev(u, rd("contacts", "done"));
    assert.deepEqual([sent.length, reads.size], [0, 10], "info at night: held, nothing cleared");
    now = Date.parse("2026-12-10T05:00:00Z");
    to.resetToolOutcomeOkMemo();
    for (const u of ids(10)) await ev(u, rd("contacts", "done"));
    assert.deepEqual([sent.length, reads.size], [4, 0], "07:00 → 3 + ONE, all cleared");
    console.log("ok: 9. recoveries: 10 in an hour → 3 + ONE « 4 accounts recovered » (reads, writes, call-end); held ones released at 07:00 the same way");

    // ── 10. Call-end transitions and escalations, per account ─────────────
    reset();
    now = T0;
    for (const u of ids(10)) await lost(u, 0);
    assert.deepEqual(sent.map((s) => s.subject).slice(3), ["Call-end not delivered on several accounts: 4"], "3 + ONE");
    assert.equal(sent.length, 4);
    assert.equal(callEnds.size, 10, "every state announced");
    sent.length = 0;
    for (const u of ids(10)) await lost(u, 2);
    assert.deepEqual(sent.map((s) => s.severity), ["critical", "critical", "critical", "critical"], "10 escalations in an hour → 3 + ONE");
    assert.equal(sent[3].subject, "Call-end not delivered: unconfirmed writes now on 4 accounts");
    for (const u of ids(10)) assert.equal(callEnds.get(u)!.unconfirmedWrites, 2, `escalated state recorded (${u})`);
    reset();
    now = T0;
    await lost("acc-again", 1);
    now = T0 + 31 * MIN;
    await delivered("acc-again");
    now = T0 + 40 * MIN;
    await lost("acc-again", 1);
    assert.deepEqual(sent.map((s) => s.subject), ["Call-end not delivered; 1 unconfirmed writes in it", "Call-end delivered again"], "the same account failing twice in one hour → one transition alert");
    assert.ok(callEnds.get("acc-again"), "… its new incident tracked");
    console.log("ok: 10. call-end: transitions and escalations collapse per account (3 + ONE); the same account twice in an hour → one alert");

    // ── 11. The monitor tick's real wiring ────────────────────────────────
    {
      reset();
      writeIncident("acc-tick", "orders", T0);
      callEndIncident("acc-tick", T0);
      const savedTo = { ...to.toolOutcomeDeps };
      const savedCe = { ...ce.callEndDeps };
      Object.assign(to.toolOutcomeDeps, toDeps);
      Object.assign(ce.callEndDeps, ceDeps);
      const quietErr = console.error;
      console.error = () => {};
      try {
        const { runMonitorTick } = await import("../../lib/monitoring");
        now = T0 + DAY;
        const r = await runMonitorTick(now, { readHeartbeat: async () => ({ at: now - MIN, agentName: "a", version: "1" }), alert, deliverRecoveries: async () => 0 });
        assert.equal(r.dailyReminders, 2);
        assert.deepEqual(sent.map((s) => s.key), ["daily_reminders:2026-12-10"], "the tick sends ONE combined message for both modules");
        assert.match(sent[0].body, /Agent tool writes still unconfirmed[\s\S]*Call records still not delivered/);
      } finally {
        console.error = quietErr;
        Object.assign(to.toolOutcomeDeps, savedTo);
        Object.assign(ce.callEndDeps, savedCe);
      }
      console.log("ok: 11. runMonitorTick's default wiring sends the combined message of both modules");
    }

    // ── 13. A recovery held by quiet hours ──────────────────────────────
    // (The previous commit's probe: the 07:00 combined message listed it as still failing.)
    reset();
    {
      const D0 = Date.parse("2026-12-09T20:00:00Z"); // 22:00 in Jerusalem, the day before
      const held = ids(10, "held");
      for (const u of held) {
        writeIncident(u, "orders", D0);
        readIncident(u, "calendar", D0);
        callEndIncident(u, D0);
      }
      writeIncident("acc-still", "orders", D0); // still failing: listed
      now = Date.parse("2026-12-10T21:10:00Z"); // 23:10 in Jerusalem: the tools work again
      for (const u of held) {
        await ev(u, wr("orders", "done"));
        await ev(u, rd("calendar", "done"));
        await delivered(u);
      }
      assert.equal(sent.length, 0, "the « OK again » messages are held (quiet hours)");
      assert.equal(writes.get("held-01:orders")!.recoveredAt, now, "… the recovery evidence recorded");
      assert.equal(reads.get("held-01:calendar")!.recoveredAt, now);
      assert.equal(callEnds.get("held-01")!.recoveredAt, now);
      now = Date.parse("2026-12-10T22:00:00Z"); // 00:00: a quiet-hours tick releases nothing
      assert.equal(await to.releaseHeldToolOutcomeRecoveries(toDeps, now), 0);
      now = Date.parse("2026-12-11T05:00:00Z"); // 07:00 in Jerusalem
      assert.equal(await daily(), 1, "the 07:00 combined message: the still-failing account only");
      assert.doesNotMatch(sent[0].body, /held-/, "a recovered account is NEVER listed as failing");
      assert.match(sent[0].body, /- acc-still: orders/);
      sent.length = 0;
      assert.equal((await to.releaseHeldToolOutcomeRecoveries(toDeps, now)) + (await ce.releaseHeldCallEndRecoveries(ceDeps, now)), 30, "the tick releases the 30 held recoveries");
      assert.deepEqual(
        sent.map((s) => s.subject),
        [
          "Agent tool reads OK again (calendar)", "Agent tool reads OK again (calendar)", "Agent tool reads OK again (calendar)", "4 accounts recovered: agent reads OK again",
          "Agent tool writes OK again (orders)", "Agent tool writes OK again (orders)", "Agent tool writes OK again (orders)", "4 accounts recovered: agent writes OK again",
          "Call-end delivered again", "Call-end delivered again", "Call-end delivered again", "4 accounts recovered: call-end delivered again",
        ],
        "… through the SAME recovery collapse: ≤ 4 messages per kind",
      );
      assert.match(sent[0].body, /OK again at 2026-12-10 21:10 UTC/, "the « OK again » names the recovery instant");
      assert.equal(reads.size + callEnds.size, 0, "… then the states cleared");
      assert.deepEqual([...writes.keys()], ["acc-still:orders"]);
      // A failure after the held recovery → a NEW incident.
      reset();
      writeIncident("acc-new", "orders", D0);
      callEndIncident("acc-new", D0);
      now = Date.parse("2026-12-10T21:10:00Z");
      await ev("acc-new", wr("orders", "done"));
      await delivered("acc-new");
      now = Date.parse("2026-12-11T00:00:00Z"); // 02:00 in Jerusalem
      await ev("acc-new", wr("orders"));
      await lost("acc-new", 2);
      assert.deepEqual(sent.map((s) => s.subject), ["Agent orders tool failing (write)", "Call-end not delivered; 2 unconfirmed writes in it"], "a failure at 02:00 after the recovery → a new transition (critical)");
      assert.deepEqual([writes.get("acc-new:orders")!.failingSince, writes.get("acc-new:orders")!.recoveredAt], [now, undefined], "a new incident, the evidence cleared");
      assert.equal(callEnds.get("acc-new")!.recoveredAt, undefined);
      now = Date.parse("2026-12-11T05:00:00Z");
      assert.equal(await to.releaseHeldToolOutcomeRecoveries(toDeps, now), 0, "the replaced held recovery is never released");
      console.log("ok: 13. a recovery held at 23:10 is never listed as failing at 07:00; released after 07:00 through the recovery collapse, then cleared; a failure at 02:00 starts a new incident");
    }

    // ── 14. ONE « OK again » per ACCOUNT INCIDENT ─────────────────────────
    reset();
    {
      now = T0;
      await ev("acc-i", wr("calendar"));
      await ev("acc-i", wr("calendar"));
      for (let i = 0; i < 3; i++) await ev("acc-i", rd("calendar"));
      now = T0 + HOUR;
      for (let i = 0; i < 3; i++) await ev("acc-i", wr("orders"));
      for (let i = 0; i < 3; i++) await ev("acc-i", rd("contacts"));
      assert.deepEqual(sent.map((s) => s.subject), ["Agent calendar tool failing (write)", "Agent calendar tool failing (read)"], "probe: one transition per access");
      sent.length = 0;
      now = T0 + 2 * HOUR;
      await ev("acc-i", wr("orders", "done"));
      await ev("acc-i", rd("contacts", "done"));
      assert.equal(sent.length, 0, "(c) a family recovering while another still fails → NO message");
      assert.deepEqual([writes.get("acc-i:orders")!.recoveredAt, reads.get("acc-i:contacts")!.recoveredAt], [now, now], "… it leaves the incident");
      now = T0 + 3 * HOUR;
      await ev("acc-i", wr("calendar", "done"));
      await ev("acc-i", rd("calendar", "done"));
      // A write done also proves the reads (any access recovers a read family): the read incident clears first.
      assert.deepEqual(sent.map((s) => s.subject), ["Agent tool reads OK again (calendar, contacts)", "Agent tool writes OK again (calendar, orders)"], "(a) the last family → ONE « OK again » per incident, listing its families");
      assert.equal(sent[1].body, "Writes by the voice agent are confirmed again for account acc-i: calendar, orders; 5 unconfirmed writes in total since 2026-12-09T12:00:00.000Z, OK again at 2026-12-09T15:00:00.000Z.", "(a) since the incident's start, the unconfirmed writes it held");
      assert.equal(sent[0].body, "The voice agent's tool reads work again for account acc-i: calendar, contacts, failing since 2026-12-09 12:00 UTC (timeout), OK again at 2026-12-09 15:00 UTC.", "(a) reads: since + families + kinds (reads track no count)");
      assert.equal(reads.size + writes.size, 0, "the incident's states all cleared");
      // (b) An incident that never fully clears: its reminder line shrinks, no « OK again ».
      reset();
      now = T0;
      for (const f of ["calendar", "orders", "contacts"] as Fam[]) await ev("acc-s", wr(f));
      sent.length = 0;
      now = T0 + DAY;
      await daily();
      assert.match(sent[0].body, /- acc-s: calendar: [^\n]*; orders: [^\n]*; contacts: /, "day 1: the 3 families");
      now = T0 + DAY + 2 * HOUR;
      await ev("acc-s", wr("orders", "done"));
      now = T0 + 2 * DAY;
      await ev("acc-s", wr("calendar"));
      await ev("acc-s", wr("contacts"));
      await daily();
      assert.match(sent[1].body, /- acc-s: calendar: [^\n]*; contacts: [^\n]*$/, "day 2: only the families still failing");
      assert.doesNotMatch(sent[1].body, /orders/);
      assert.equal(sent.filter((s) => /OK again/.test(s.subject)).length, 0, "(b) never fully cleared → no « OK again »");
      // A family that left a still-open incident and fails again CARRIES its count and the incident's start.
      reset();
      now = T0;
      await ev("acc-r", wr("calendar"));
      await ev("acc-r", wr("calendar")); // A: 2 unconfirmed writes
      now = T0 + 10 * MIN;
      await ev("acc-r", wr("orders")); // B joins
      now = T0 + HOUR;
      await ev("acc-r", wr("calendar", "done")); // A leaves (B still fails)
      to.resetToolOutcomeOkMemo();
      now = T0 + 2 * HOUR;
      for (let i = 0; i < 3; i++) await ev("acc-r", wr("calendar")); // A fails again: 3 more
      assert.deepEqual([writes.get("acc-r:calendar")!.count, writes.get("acc-r:calendar")!.failingSince, writes.get("acc-r:calendar")!.recoveredAt], [5, T0, undefined], "the rejoined family carries its count and start");
      sent.length = 0;
      now = T0 + 3 * HOUR;
      to.resetToolOutcomeOkMemo();
      await ev("acc-r", wr("calendar", "done"));
      await ev("acc-r", wr("orders", "done"));
      assert.equal(sent.length, 1);
      assert.match(sent[0].body, /calendar, orders; 6 unconfirmed writes in total since 2026-12-09T12:00:00\.000Z/, "the incident's « OK again »: A's 5 (2 + 3) + B's 1, since the original start");
      // A READ family that left a still-open incident and fails again keeps the incident's ORIGINAL start.
      reset();
      now = T0;
      for (let i = 0; i < 3; i++) await ev("acc-rr", rd("calendar")); // A fails, start T0
      now = T0 + 10 * MIN;
      for (let i = 0; i < 3; i++) await ev("acc-rr", rd("orders")); // B joins
      now = T0 + HOUR;
      await ev("acc-rr", rd("calendar", "done")); // A leaves (B still fails)
      to.resetToolOutcomeOkMemo();
      now = T0 + 2 * HOUR;
      await ev("acc-rr", rd("calendar"));
      await ev("acc-rr", rd("calendar"));
      assert.equal(reads.get("acc-rr:calendar")!.failingSince, null, "2 reads: not failing yet (the usual 3-in-30-min rule)");
      now = T0 + 2 * HOUR + 20 * MIN;
      await ev("acc-rr", rd("calendar"));
      assert.equal(reads.get("acc-rr:calendar")!.failingSince, T0, "the 3rd: rejoins with the incident's ORIGINAL start");
      sent.length = 0;
      now = T0 + 3 * HOUR;
      to.resetToolOutcomeOkMemo();
      await ev("acc-rr", rd("calendar", "done"));
      await ev("acc-rr", rd("orders", "done"));
      assert.equal(sent.length, 1);
      assert.match(sent[0].body, /calendar, orders, failing since 2026-12-09 12:00 UTC/, "the reads « OK again » says since T0");
      console.log("ok: 14. ONE « OK again » per account incident (families, since, count), only when it fully clears; a family recovering alone → no message; the reminder line shrinks");
    }

    // ── 12. The arithmetic table's scenarios, through the real functions ──
    type Tally = Record<string, number>;
    const classify = (s: AlertArgs & { at: number }) => {
      const kind = /^Daily reminder/.test(s.subject)
        ? "daily"
        : /OK again|recovered|delivered again/.test(s.subject)
          ? "recovery"
          : / on \d+ accounts|several accounts/.test(s.subject)
            ? "collapse"
            : "transition";
      return `${isQuietHours(new Date(s.at)) ? "night" : "day"} ${kind} ${s.severity}`;
    };
    const tally = (): Tally => {
      const t: Tally = {};
      for (const s of sent) t[classify(s)] = (t[classify(s)] ?? 0) + 1;
      return t;
    };
    // Every account calls every 10 min (offset by its index in minutes); each call
    // touches each family with one read and one write: failing while
    // failing(account index, family index, t), else done. The monitor tick runs
    // every 5 min: held recoveries released, then the daily combined message.
    const FAMS: Fam[] = ["calendar", "orders", "contacts"];
    const simulate = async (accounts: string[], families: Fam[], start: number, end: number, failing: (i: number, j: number, t: number) => boolean) => {
      for (let t = start; t < end; t += MIN) {
        now = t;
        const minute = Math.round((t - start) / MIN);
        for (const [i, u] of accounts.entries()) {
          if ((minute - i) % 10 !== 0) continue;
          for (const [j, f] of families.entries()) {
            const bad = failing(i, j, t);
            await ev(u, rd(f, bad ? "not_known" : "done"));
            await ev(u, wr(f, bad ? "not_known" : "done"));
          }
        }
        if (minute % 5 === 0) {
          await to.releaseHeldToolOutcomeRecoveries(toDeps, now);
          await daily();
        }
      }
    };
    const A_START = Date.parse("2026-12-14T21:00:00Z"); // 23:00 in Jerusalem
    const A_OK = Date.parse("2026-12-15T07:00:00Z"); // 09:00 in Jerusalem
    // (A) 10 accounts × 3 families failing 23:00 → 09:00, then working for an hour.
    reset();
    await simulate(ids(10), FAMS, A_START, A_OK + HOUR, (_i, _j, t) => t < A_OK);
    const a = tally();
    assert.deepEqual(a, { "night transition critical": 3, "night collapse critical": 1, "day transition warning": 3, "day collapse warning": 1, "day recovery info": 8 }, `scenario A: ${JSON.stringify(a)}`);
    assert.equal(sent.length, 16, "scenario A: 16 messages (100 before grouping)");
    // (B) one account, one family, the same night.
    reset();
    await simulate(["acc-solo"], ["calendar"], A_START, A_OK + HOUR, (_i, _j, t) => t < A_OK);
    const b = tally();
    assert.deepEqual(b, { "night transition critical": 1, "day transition warning": 1, "day recovery info": 2 }, `scenario B: ${JSON.stringify(b)}`);
    // (C) 10 × 3 failing for three days (23:00 day 0 → 23:00 day 3), then working until 09:00 day 4.
    reset();
    const C_OK = A_START + 3 * DAY;
    await simulate(ids(10), FAMS, A_START, Date.parse("2026-12-18T07:00:00Z"), (_i, _j, t) => t < C_OK);
    const c = tally();
    const dailies = sent.filter((s) => /^Daily reminder/.test(s.subject));
    assert.deepEqual(
      dailies.map((s) => [new Date(s.at).toISOString(), s.subject]),
      [
        ["2026-12-16T05:00:00.000Z", "Daily reminder: 60 open incidents on 10 accounts"],
        ["2026-12-17T05:00:00.000Z", "Daily reminder: 60 open incidents on 10 accounts"],
      ],
      "scenario C: ONE combined message a day while failing; none listing the accounts recovered at 23:00",
    );
    assert.deepEqual(c, { "night transition critical": 3, "night collapse critical": 1, "day transition warning": 3, "day collapse warning": 1, "day daily warning": 2, "day recovery info": 8 }, `scenario C: ${JSON.stringify(c)}`);
    assert.equal(reads.size + writes.size, 0, "scenario C: every held recovery released and cleared");
    // (D) the staggered worst case: 10 × 3, the 30 account × family failures
    // start one after another, 3 per UTC hour (pair p = account p % 10, family
    // ⌊p / 10⌋, from the hour ⌊p / 3⌋ after 23:00): no hour has more than 3 new
    // accounts, each account's 3 families start in 3 DIFFERENT hours (3-4 hours
    // apart); all fail until 09:00, then work for an hour.
    reset();
    const dStart = (i: number, j: number) => A_START + Math.floor((j * 10 + i) / 3) * HOUR + ((j * 10 + i) % 3) * 15 * MIN;
    await simulate(ids(10), FAMS, A_START, A_OK + HOUR, (i, j, t) => t >= dStart(i, j) && t < A_OK);
    const dd = tally();
    assert.deepEqual(dd, { "night transition critical": 10, "day transition warning": 3, "day collapse warning": 1, "day recovery info": 8 }, `scenario D: ${JSON.stringify(dd)}`);
    assert.equal(sent.filter((s) => s.severity === "critical").length, 10, "scenario D: ONE critical transition per ACCOUNT (30 per account × family before the per-account incident rule)");
    console.log(`ok: 12. scenarios through the real functions: A ${JSON.stringify(a)}; B ${JSON.stringify(b)}; C ${JSON.stringify(c)}; D ${JSON.stringify(dd)}`);
  } finally {
    console.warn = warn;
  }
  finished = true;
  console.log("alert-grouping: all passed");
}

process.on("exit", (code) => {
  if (code === 0 && !finished) {
    console.error("alert-grouping: exited before the end (a hung await)");
    process.exitCode = 1;
  }
});

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

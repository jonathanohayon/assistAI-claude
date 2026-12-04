// The minutes admin alert (lib/minutes-admin-alerts.ts) with every effect
// INJECTED (an in-memory claim table, a recording alert): the thresholds
// (99 / 100 / 199 / 200 %), crossing 100 then 200 = exactly 2 alerts, a
// re-run = none, a new period = alerts again, both at once = ONE alert (200)
// whose text names both, at 03:00 Israel a 200 % (critical) goes at once
// while a 100 % (info) waits for the morning, the severities, one
// account throwing never stops the others, and no address / number / name in
// the alert or the event. Mock data only.
// Run with:  npx tsx scripts/tests/minutes-admin-alerts.test.ts

import assert from "node:assert/strict";

import {
  adminThresholdsCrossed,
  minutesOverAlert,
  minutesOverKey,
  minutesOverSeverity,
  runMinutesAdminAlerts,
  type MinutesAdminAlertDeps,
  type MinutesEntryUsage,
} from "../../lib/minutes-admin-alerts";

// ── Thresholds ──────────────────────────────────────────────────────────
assert.deepEqual(adminThresholdsCrossed(99 * 60 + 59, 100), []);
assert.deepEqual(adminThresholdsCrossed(100 * 60, 100), [100]);
assert.deepEqual(adminThresholdsCrossed(199 * 60 + 59, 100), [100]);
assert.deepEqual(adminThresholdsCrossed(200 * 60, 100), [100, 200]);
assert.deepEqual(adminThresholdsCrossed(10_000, 0), [], "0 included = never");
assert.equal(minutesOverSeverity(100), "info");
assert.equal(minutesOverSeverity(200), "critical");
assert.equal(
  minutesOverKey("u1", "connect", new Date("2026-12-01T00:00:00.000Z"), 200),
  "minutes_over:u1:connect:2026-12-01T00:00:00.000Z:200",
);
console.log("ok: thresholds 100 / 200 on the exact seconds, severities info / critical, the key");

async function main() {
  // ── Runner ──────────────────────────────────────────────────────────────
  const NOON = new Date("2026-12-03T10:00:00.000Z"); // 12:00 Israel
  const NIGHT = new Date("2026-12-03T01:00:00.000Z"); // 03:00 Israel
  const P1 = new Date("2026-11-20T00:00:00.000Z");
  const P2 = new Date("2026-12-20T00:00:00.000Z");

  const claims = new Set<string>();
  type Sent = Parameters<MinutesAdminAlertDeps["alert"]>[0];
  let sent: Sent[] = [];
  let events: unknown[] = [];
  const state: { now: Date; period: Date; used: Record<string, number>; throwFor?: string; send?: "false" | "throw" } = { now: NOON, period: P1, used: {} };
  const usage = (id: string): MinutesEntryUsage[] => [
    { entry: "connect", usedSeconds: state.used[id] ?? 0, usedMinutes: Math.round((state.used[id] ?? 0) / 60), includedMinutes: 100 },
  ];
  const deps: MinutesAdminAlertDeps = {
    now: () => state.now,
    listAccounts: async () => [
      { id: "acct-a", kind: "paid" },
      { id: "acct-b", kind: "trial" },
    ],
    usageFor: async (a) => {
      if (a.id === state.throwFor) throw new TypeError("mock failure");
      return { periodStart: state.period, entries: usage(a.id) };
    },
    claim: async (key) => {
      if (claims.has(key)) return false;
      claims.add(key);
      return true;
    },
    release: async (keys) => {
      for (const k of keys) claims.delete(k);
    },
    alert: async (args) => {
      if (state.send === "throw") throw new Error("mock send failure");
      if (state.send === "false") return false;
      sent.push(args);
      return true;
    },
    logEvent: async (e) => {
      events.push(e);
    },
  };
  const run = () => runMinutesAdminAlerts(deps);

  state.used = { "acct-a": 99 * 60 };
  await run();
  assert.equal(sent.length, 0, "99 % = nothing");

  state.used = { "acct-a": 100 * 60 };
  await run();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].severity, "info");
  assert.match(sent[0].subject, /100%/);
  assert.equal(sent[0].key, minutesOverKey("acct-a", "connect", P1, 100));
  await run();
  assert.equal(sent.length, 1, "re-run at 100 % = none");

  state.used = { "acct-a": 200 * 60 };
  await run();
  assert.equal(sent.length, 2, "crossing 100 then 200 = exactly 2 alerts");
  assert.equal(sent[1].severity, "critical");
  assert.match(sent[1].subject, /over 200%/);
  assert.doesNotMatch(sent[1].subject + sent[1].body, /100%/, "200 alone: it names 200 only");
  await run();
  await run();
  assert.equal(sent.length, 2, "re-runs in the same period = none");

  state.period = P2;
  await run();
  assert.equal(sent.length, 3, "a new period alerts again (one alert for both thresholds)");
  assert.equal(sent[2].key, minutesOverKey("acct-a", "connect", P2, 200), "both crossed in one run: ONE alert, for 200");
  assert.ok(claims.has(minutesOverKey("acct-a", "connect", P2, 100)), "...and 100 is claimed too");
  assert.equal(sent[2].severity, "critical");
  assert.match(sent[2].subject, /crossed 100% and 200% of its included minutes/, "its text says both were crossed");
  assert.match(sent[2].body, /crossed 100% and 200% since the last check/);
  await run();
  assert.equal(sent.length, 3);
  console.log("ok: 100 then 200 = 2 alerts; re-run none; new period alerts again; both at once = ONE (200)");

  // 03:00 Israel: a 100 % (info) waits for the morning, nothing claimed.
  state.now = NIGHT;
  state.used = { "acct-a": 200 * 60, "acct-b": 150 * 60 };
  const night = await run();
  assert.equal(sent.length, 3, "the 100 % waits at night");
  assert.ok(![...claims].some((k) => k.startsWith("minutes_over:acct-b:")), "nothing claimed at night");
  assert.equal(night.deferred, 1, "acct-b's 100 waits");
  // ...while a 200 % crossing at 03:00 is sent at once (critical).
  state.used = { "acct-a": 200 * 60, "acct-b": 200 * 60 };
  await run();
  assert.equal(sent.length, 4, "200 % at 03:00 is sent at once");
  assert.equal(sent[3].severity, "critical");
  assert.match(sent[3].subject, /trial account crossed 100% and 200%/, "it reports both");
  assert.ok(claims.has(minutesOverKey("acct-b", "connect", P2, 100)), "the 200 % at night claims 100 too");
  state.now = NOON;
  await run();
  assert.equal(sent.length, 4, "the morning sends no stale 100 % alert");
  // A fresh 100 % at night then the morning.
  state.period = new Date("2027-02-20T00:00:00.000Z");
  state.used = { "acct-b": 120 * 60 };
  state.now = NIGHT;
  await run();
  assert.equal(sent.length, 4, "100 % at 03:00 waits");
  state.now = NOON;
  await run();
  assert.equal(sent.length, 5, "the morning tick sends it");
  assert.equal(sent[4].severity, "info");
  assert.match(sent[4].body, /acct-b/);
  console.log("ok: 03:00 Israel: 200 % (critical) sent at once with both named; 100 % (info) waits for the morning; no stale 100 after a 200");

  // At-least-once: a failed send releases every claim of that run; the next
  // run alerts exactly once; a delivered alert is never repeated.
  for (const mode of ["false", "throw"] as const) {
    sent = [];
    events = [];
    state.period = new Date(mode === "false" ? "2027-03-20T00:00:00.000Z" : "2027-04-20T00:00:00.000Z");
    state.used = { "acct-a": 200 * 60 };
    state.send = mode;
    const failed = await run();
    assert.equal(sent.length, 0);
    assert.equal(failed.failed, 1, `send ${mode}: one failure`);
    assert.equal(failed.released, 2, `send ${mode}: both claims (100 + 200) released`);
    assert.ok(![...claims].some((k) => k.includes(state.period.toISOString())), `send ${mode}: no claim left for the period`);
    assert.equal((events as { event: string }[]).filter((e) => e.event === "minutes_over_alert_failed").length, 1, "the failed event stays");
    state.send = undefined;
    const retry = await run();
    assert.equal(retry.alerted, 1);
    assert.equal(sent.length, 1, `send ${mode}: the next run alerts exactly once`);
    assert.match(sent[0].subject, /crossed 100% and 200%/);
    await run();
    await run();
    assert.equal(sent.length, 1, "a delivered alert is never repeated");
  }
  // A deferred night alert is not a failure: nothing claimed, nothing released, no failed event.
  sent = [];
  events = [];
  state.period = new Date("2027-05-20T00:00:00.000Z");
  state.used = { "acct-a": 120 * 60 };
  state.now = NIGHT;
  const deferred = await run();
  assert.deepEqual([deferred.deferred, deferred.failed, deferred.released, sent.length, events.length], [1, 0, 0, 0, 0]);
  state.now = NOON;
  await run();
  assert.equal(sent.length, 1, "the morning sends it");
  console.log("ok: at-least-once: a failed send (false / throw) releases both claims, the next run alerts once; delivered = no repeat; a night deferral is not a failure");

  // One account throwing never stops the others.
  sent = [];
  events = [];
  state.period = new Date("2027-01-20T00:00:00.000Z");
  state.used = { "acct-a": 200 * 60, "acct-b": 200 * 60 };
  state.throwFor = "acct-a";
  const r = await run();
  assert.equal(r.failed, 1);
  assert.equal(sent.length, 1, "acct-b still alerted");
  assert.match(sent[0].body, /acct-b/);
  state.throwFor = undefined;
  console.log("ok: one account throwing never stops the others");

  // No address, number or name in the alert or the event.
  const msg = minutesOverAlert({ userId: "acct-a", kind: "paid", entry: "connect", threshold: 200, usedMinutes: 201, includedMinutes: 100, periodStart: P1 });
  assert.match(msg.body, /acct-a/);
  assert.match(msg.body, /201 of its 100 included minutes/);
  for (const text of [msg.subject, msg.body, ...sent.map((s) => s.subject + s.body), JSON.stringify(events)]) {
    assert.doesNotMatch(text, /@/, "no address");
    assert.doesNotMatch(text, /\+\d{6,}/, "no phone number");
  }
  assert.deepEqual(Object.keys(msg), ["subject", "body"]);
  console.log("ok: the alert names the account id, the entry, used / included; no address, no number");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

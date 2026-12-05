// logEvent's swallowed events-insert failures (lib/log-failures.ts): counted
// by event name only, reset on take, the distinct-name cap (then "_other"),
// never throws; and the monitor's report (lib/log-failure-monitor.ts) with the
// alert injected: one warning per event name, a key per UTC day, the body
// names the event and the count only, counts kept during quiet hours, a
// throwing alert never escapes. No DB, nothing sent. Fixed instants.

import assert from "node:assert/strict";

import {
  MAX_DISTINCT_EVENTS,
  OTHER_BUCKET,
  hasLogFailures,
  recordLogFailure,
  takeLogFailures,
} from "../../lib/log-failures";

// 12:00 Israel (outside quiet hours) and 02:00 Israel (inside).
const DAYTIME = Date.parse("2026-12-04T10:00:00.000Z");
const NIGHT = Date.parse("2026-12-04T00:00:00.000Z");

async function main() {
  // Counting + reset.
  assert.deepEqual(takeLogFailures(), {});
  assert.equal(hasLogFailures(), false);
  recordLogFailure("call_started");
  recordLogFailure("call_started");
  recordLogFailure("tool_invoked");
  assert.equal(hasLogFailures(), true);
  assert.deepEqual(takeLogFailures(), { call_started: 2, tool_invoked: 1 });
  assert.deepEqual(takeLogFailures(), {}, "a take resets the counts");
  assert.equal(hasLogFailures(), false);
  console.log("ok: counts per event name, reset after a take");

  // The distinct-name cap.
  for (let i = 0; i < MAX_DISTINCT_EVENTS + 10; i++) recordLogFailure(`mock_event_${i}`);
  recordLogFailure("mock_event_0"); // an already-known name keeps its own bucket
  const capped = takeLogFailures();
  assert.equal(Object.keys(capped).length, MAX_DISTINCT_EVENTS + 1);
  assert.equal(capped[OTHER_BUCKET], 10);
  assert.equal(capped["mock_event_0"], 2);
  assert.equal(capped[`mock_event_${MAX_DISTINCT_EVENTS}`], undefined);
  console.log("ok: at most", MAX_DISTINCT_EVENTS, "names, the rest in", OTHER_BUCKET);

  // Never throws, whatever it is given; a long name is truncated.
  assert.doesNotThrow(() => recordLogFailure(undefined));
  assert.doesNotThrow(() => recordLogFailure(null));
  assert.doesNotThrow(() => recordLogFailure(42));
  assert.doesNotThrow(() => recordLogFailure(""));
  assert.doesNotThrow(() => recordLogFailure("x".repeat(10_000)));
  const odd = takeLogFailures();
  assert.equal(odd[OTHER_BUCKET], 4);
  assert.equal(odd["x".repeat(100)], 1);
  console.log("ok: never throws on a non-string / empty / huge name");

  // The report, alert injected.
  const { reportLogFailures, setLogFailureMonitorDepsForTests, logFailureAlertKey } = await import(
    "../../lib/log-failure-monitor"
  );
  type AlertArgs = { key: string; subject: string; body: string; dedupMs: number; severity?: string };
  const alerts: AlertArgs[] = [];
  let clock = DAYTIME;
  setLogFailureMonitorDepsForTests({
    now: () => clock,
    alert: async (a) => {
      alerts.push(a);
      return true;
    },
  });

  assert.deepEqual(await reportLogFailures(), {});
  assert.equal(alerts.length, 0);
  console.log("ok: nothing counted → no alert");

  recordLogFailure("call_started");
  recordLogFailure("call_started");
  recordLogFailure("call_started");
  recordLogFailure("summary_failed");
  assert.deepEqual(await reportLogFailures(), { call_started: 3, summary_failed: 1 });
  assert.equal(alerts.length, 2);
  const a = alerts.find((x) => x.key.includes("call_started"))!;
  assert.equal(a.key, "log_insert_failed:call_started:2026-12-04");
  assert.equal(a.key, logFailureAlertKey("call_started", DAYTIME));
  assert.equal(a.severity, "warning");
  assert.equal(a.dedupMs, 24 * 3600_000);
  assert.match(a.body, /^3 events "call_started" could not be stored in the last period\./);
  assert.match(a.body, /\[logger\] failed/);
  assert.equal(hasLogFailures(), false, "reset after a report");
  console.log("ok: one warning per event name, keyed per UTC day, count in the body");

  // Quiet hours: nothing taken, the counts wait for the morning.
  alerts.length = 0;
  clock = NIGHT;
  recordLogFailure("call_started");
  assert.deepEqual(await reportLogFailures(), {});
  assert.equal(alerts.length, 0);
  assert.equal(hasLogFailures(), true);
  clock = DAYTIME;
  assert.deepEqual(await reportLogFailures(), { call_started: 1 });
  assert.equal(alerts.length, 1);
  console.log("ok: quiet hours keep the counts for the first daytime tick");

  // A throwing alert never escapes.
  setLogFailureMonitorDepsForTests({
    now: () => clock,
    alert: async () => {
      throw new Error("mock alert failure");
    },
  });
  recordLogFailure("call_started");
  const origErr = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await reportLogFailures(), { call_started: 1 });
  } finally {
    console.error = origErr;
  }
  setLogFailureMonitorDepsForTests(null);
  console.log("ok: a throwing alert is swallowed");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

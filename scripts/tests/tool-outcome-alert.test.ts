// The STATE-BASED admin alert of a failing voice-agent tool, per account ×
// family (lib/agent/tool-outcome-alert.ts), fed by the worker's `tool_outcome`
// events through /api/events:
//   0. PROBE: a failing write IS captured by the test's alert sink (the
//      sensor sees a presence before any "no alert" is asserted);
//   1. reads: 2 within 30 min → nothing; the 3rd → ONE alert; 3 spread over
//      more than 30 min → nothing;
//   2. writes: the first → ONE alert at once; a 2nd while failing → nothing;
//   3. ONE daily reminder at +24 h, nothing before;
//   4. « OK again » on the first done after an announced failure, NOT on a
//      done without one (pending reads included);
//   5. 'repeat' kinds are ignored (reads and writes);
//   6. families and accounts are independent;
//   7. a send that doesn't go out leaves the state as it was;
//   8. fail-open: state read / write / alert throws → never thrown, the write
//      failure still alerted (24 h ledger window), no read alert;
//   9. the done path reads the state at most once an hour per account × family;
//  10. unknown family / access / outcome / kind → stored as "other", ignored
//      by the state machine (no state key, no alert);
//  11. the intake (POST /api/events): the same answer as before, the stored
//      row carries EXACTLY { family, access, outcome[, kind] } and a fixed
//      message (no caller data), and a throwing / hanging handler neither
//      changes nor delays the answer;
//  12. the event is ADMIN-ONLY (a tenant's read is denied) and kept under its
//      own name at intake; the alerts carry no caller data.
// Mock data only: an in-memory state store, a simulated clock, no DB, no network.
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
    onToolOutcome,
    sanitizeToolOutcome,
    toolOutcomeDeps,
    toolOutcomeFailedAlertKey,
    toolOutcomeStateKey,
    resetToolOutcomeOkMemo,
    toolOutcomeAlertsSettled,
    forgetToolOutcomeAlertsInFlight,
  } = m;
  type State = import("../../lib/agent/tool-outcome-alert").ToolOutcomeState;
  type Fields = import("../../lib/agent/tool-outcome-alert").ToolOutcomeFields;
  type Fam = import("../../lib/agent/tool-outcome-alert").ToolFamily;

  assert.equal(TOOL_OUTCOME_EVENT, "tool_outcome");

  const sent: AlertArgs[] = [];
  const states = new Map<string, State>();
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
  const deps = {
    alert: async (a: AlertArgs) => {
      if (!deliver) return false;
      sent.push({ ...a });
      return true;
    },
    state: store,
    now: () => now,
  };
  const fields = (f: Partial<Fields> & Pick<Fields, "family" | "access" | "outcome">): Fields => ({ ...f });
  const ev = (userId: string, f: Fields) => onToolOutcome({ userId, fields: f }, deps);
  const calRead = fields({ family: "calendar", access: "read", outcome: "not_known", kind: "timeout" });
  const calWrite = fields({ family: "calendar", access: "write", outcome: "not_known", kind: "5xx" });
  const calDone = fields({ family: "calendar", access: "read", outcome: "done" });

  const warn = console.warn;
  const logs: string[] = [];
  console.warn = (...a: unknown[]) => void logs.push(a.map(String).join(" "));
  try {
    resetToolOutcomeOkMemo();

    // ── 0. Probe ─────────────────────────────────────────────────────────
    await ev("acc-a", calWrite);
    assert.equal(sent.length, 1, "probe: the sink captures a failing write");
    assert.deepEqual(
      { key: sent[0].key, subject: sent[0].subject, severity: sent[0].severity, dedupMs: sent[0].dedupMs },
      { key: toolOutcomeFailedAlertKey("acc-a", "calendar"), subject: "Agent calendar tool failing (write)", severity: "warning", dedupMs: HOUR },
    );
    assert.match(sent[0].body, /account acc-a/);
    assert.match(sent[0].body, /5xx/);
    assert.deepEqual(states.get(key("acc-a", "calendar")), { pendingReads: [], failingSince: T0, lastAlertAt: T0, access: "write", kinds: ["5xx"] });
    console.log("ok: 0. probe: a failing write → ONE « failing (write) » alert in the sink, the state stored");

    // ── 1. Reads: the 3-in-30-min threshold ─────────────────────────────
    sent.length = 0;
    states.clear();
    resetToolOutcomeOkMemo();
    now = T0;
    await ev("acc-r", calRead);
    now = T0 + 10 * MIN;
    await ev("acc-r", fields({ family: "calendar", access: "read", outcome: "not_known", kind: "5xx" }));
    assert.equal(sent.length, 0, "2 reads within 30 min → nothing");
    assert.equal(states.get(key("acc-r", "calendar"))?.pendingReads.length, 2, "the 2 pending reads are kept");
    now = T0 + 29 * MIN;
    await ev("acc-r", calRead);
    assert.equal(sent.length, 1, "the 3rd read within 30 min → ONE alert");
    assert.equal(sent[0].subject, "Agent calendar tool failing (read)");
    assert.match(sent[0].body, /3 times within 30 minutes/);
    assert.match(sent[0].body, /timeout, 5xx/);
    assert.equal(states.get(key("acc-r", "calendar"))!.failingSince, T0, "failing since the first of the 3");
    now = T0 + 31 * MIN;
    for (let i = 0; i < 10; i++) await ev("acc-r", calRead);
    assert.equal(sent.length, 1, "more reads while announced → nothing");
    // Spread over more than 30 min.
    sent.length = 0;
    for (const t of [0, 20, 40, 60, 80]) {
      now = T0 + 2 * HOUR + t * MIN;
      await ev("acc-s", calRead);
    }
    assert.equal(sent.length, 0, "reads 20 min apart (never 3 within 30 min) → nothing");
    assert.ok(states.get(key("acc-s", "calendar"))!.pendingReads.length <= 2, "the window drops the old reads");
    // Exactly 30 min after the first: outside the window.
    now = T0 + 5 * HOUR;
    await ev("acc-t", calRead);
    now += 15 * MIN;
    await ev("acc-t", calRead);
    now += 15 * MIN;
    await ev("acc-t", calRead);
    assert.equal(sent.length, 0, "3 reads spanning exactly 30 min → nothing (strictly within)");
    console.log("ok: 1. reads: 2 in 30 min → nothing; the 3rd → ONE alert; spread > 30 min → nothing");

    // ── 2. Writes ────────────────────────────────────────────────────────
    sent.length = 0;
    states.clear();
    now = T0;
    await ev("acc-w", calWrite);
    assert.equal(sent.length, 1, "the first write → ONE alert at once");
    now = T0 + 5 * MIN;
    await ev("acc-w", calWrite);
    await ev("acc-w", calRead);
    assert.equal(sent.length, 1, "a 2nd write (or a read) while failing → nothing");
    console.log("ok: 2. writes: the first → ONE alert at once; a 2nd while failing → nothing");

    // ── 3. The daily reminder ───────────────────────────────────────────
    sent.length = 0;
    now = T0 + 23 * HOUR + 59 * MIN;
    await ev("acc-w", calRead);
    assert.equal(sent.length, 0, "before +24 h → nothing");
    now = T0 + 24 * HOUR;
    await ev("acc-w", calRead);
    assert.equal(sent.length, 1, "+24 h → ONE reminder");
    assert.equal(sent[0].key, "tool_outcome_failed_reminder:acc-w:calendar:2026-12-10");
    assert.equal(sent[0].subject, "Agent calendar tool still failing since 2026-12-09 12:00 UTC");
    assert.match(sent[0].body, /5xx, timeout/, "the reminder names the kinds seen");
    for (let t = 24 * HOUR + 5 * MIN; t < 48 * HOUR; t += 30 * MIN) {
      now = T0 + t;
      await ev("acc-w", calWrite);
    }
    assert.equal(sent.length, 1, "a day of failures after the reminder → nothing more");
    now = T0 + 48 * HOUR;
    await ev("acc-w", calWrite);
    assert.equal(sent.length, 2, "the next day → the next reminder");
    console.log("ok: 3. ONE daily reminder at +24 h, nothing in between");

    // ── 4. « OK again » ────────────────────────────────────────────────
    sent.length = 0;
    now = T0 + 49 * HOUR;
    await ev("acc-w", calDone);
    assert.equal(sent.length, 1, "the first done after an announced failure → ONE « OK again »");
    assert.equal(sent[0].subject, "Agent calendar tool OK again");
    assert.equal(sent[0].severity, "info");
    assert.equal(states.has(key("acc-w", "calendar")), false, "the state is cleared");
    await ev("acc-w", calDone);
    assert.equal(sent.length, 1, "a second done → nothing");
    // A done with no announced failure (only pending reads, or nothing).
    sent.length = 0;
    resetToolOutcomeOkMemo();
    await ev("acc-n", calDone);
    await ev("acc-p", calRead);
    await ev("acc-p", calRead);
    await ev("acc-p", calDone);
    assert.equal(sent.length, 0, "done without an announced failure → nothing");
    console.log("ok: 4. « OK again » on the first done after an alert; NOT on a done without one");

    // ── 5. 'repeat' ignored ──────────────────────────────────────────────
    sent.length = 0;
    states.clear();
    resetToolOutcomeOkMemo();
    const rep = (access: "read" | "write") => fields({ family: "orders", access, outcome: "not_known", kind: "repeat" });
    for (let i = 0; i < 5; i++) await ev("acc-x", rep("read"));
    await ev("acc-x", rep("write"));
    assert.equal(sent.length, 0, "'repeat' reads and writes → nothing");
    assert.equal(states.has(key("acc-x", "orders")), false, "'repeat' never touches the state");
    await ev("acc-x", fields({ family: "orders", access: "read", outcome: "not_known", kind: "4xx" }));
    await ev("acc-x", rep("read"));
    await ev("acc-x", fields({ family: "orders", access: "read", outcome: "not_known", kind: "4xx" }));
    assert.equal(sent.length, 0, "2 real reads + a repeat → still below the threshold");
    console.log("ok: 5. 'repeat' kinds count for nothing (reads and writes)");

    // ── 6. Independent families and accounts ────────────────────────────
    sent.length = 0;
    states.clear();
    for (let i = 0; i < 2; i++) {
      await ev("acc-1", fields({ family: "calendar", access: "read", outcome: "not_known", kind: "timeout" }));
      await ev("acc-1", fields({ family: "contacts", access: "read", outcome: "not_known", kind: "timeout" }));
      await ev("acc-2", fields({ family: "calendar", access: "read", outcome: "not_known", kind: "timeout" }));
    }
    assert.equal(sent.length, 0, "2 + 2 + 2 reads over two families and two accounts → nothing");
    await ev("acc-1", fields({ family: "orders", access: "write", outcome: "not_known", kind: "thrown" }));
    assert.deepEqual(sent.map((s) => s.key), [toolOutcomeFailedAlertKey("acc-1", "orders")]);
    await ev("acc-2", fields({ family: "orders", access: "write", outcome: "not_known", kind: "thrown" }));
    assert.equal(sent.length, 2, "the other account's write alerts on its own");
    await ev("acc-1", fields({ family: "calendar", access: "read", outcome: "done" }));
    assert.equal(sent.length, 2, "a calendar done never recovers the orders failure");
    assert.ok(states.has(key("acc-1", "orders")));
    console.log("ok: 6. families and accounts are independent");

    // ── 7. A send that doesn't go out keeps the state ───────────────────
    sent.length = 0;
    states.clear();
    resetToolOutcomeOkMemo();
    deliver = false;
    await ev("acc-q", calWrite);
    assert.equal(states.has(key("acc-q", "calendar")), false, "« failing » not delivered → nothing announced");
    deliver = true;
    await ev("acc-q", calWrite);
    assert.equal(sent.length, 1, "the next failure sends it");
    deliver = false;
    await ev("acc-q", calDone);
    assert.ok(states.has(key("acc-q", "calendar")), "« OK again » not delivered → the state stays");
    deliver = true;
    await ev("acc-q", calDone);
    assert.equal(sent.length, 2, "the next done sends « OK again »");
    // The read threshold: an undelivered 3rd read leaves the 2 pending reads.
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
    sent.length = 0;
    states.clear();
    const SECRET = `${CALLER} secret-detail`;
    const broken = {
      read: async () => {
        throw new Error(SECRET);
      },
      write: async () => {
        throw new Error(SECRET);
      },
      clear: async () => {
        throw new Error(SECRET);
      },
    };
    const brokenDeps = { ...deps, state: broken };
    await onToolOutcome({ userId: "acc-f", fields: calWrite }, brokenDeps);
    assert.equal(sent.length, 1, "state unreadable on a write → the alert anyway");
    assert.deepEqual([sent[0].key, sent[0].dedupMs], [toolOutcomeFailedAlertKey("acc-f", "calendar"), 24 * HOUR], "… on the 24 h ledger window");
    for (let i = 0; i < 4; i++) await onToolOutcome({ userId: "acc-f", fields: calRead }, brokenDeps);
    await onToolOutcome({ userId: "acc-f", fields: calDone }, brokenDeps);
    assert.equal(sent.length, 1, "state unreadable on reads / done → nothing (cannot count)");
    await onToolOutcome({ userId: "acc-f", fields: calWrite }, { ...deps, state: { ...store, write: broken.write } });
    assert.equal(sent.length, 2, "a state write failure after a sent alert is swallowed");
    await onToolOutcome({ userId: "acc-f2", fields: calWrite }, { ...deps, alert: async () => { throw new Error(SECRET); } });
    // A synchronous throw from the store.
    await onToolOutcome({ userId: "acc-f3", fields: calWrite }, { ...deps, state: { ...store, read: () => { throw new Error(SECRET); } } });
    for (const l of logs) assert.ok(!l.includes("secret") && !l.includes(CALLER), `logs carry the class only: ${l}`);
    console.log("ok: 8. fail-open: unreadable state → the write alert (24 h window), nothing for reads; write / alert / sync throws swallowed");

    // ── 9. The done path's reads ────────────────────────────────────────
    resetToolOutcomeOkMemo();
    states.clear();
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
    // Another process announced a failure: recovered within the hour.
    states.set(key("acc-m", "calendar"), { pendingReads: [], failingSince: now, lastAlertAt: now, access: "read", kinds: [] });
    sent.length = 0;
    now += HOUR;
    await ev("acc-m", calDone);
    assert.equal(sent.length, 1, "another process's failure → « OK again » within the hour");
    // A failure seen in this process drops the memo at once.
    await ev("acc-m", calWrite);
    reads = 0;
    await ev("acc-m", calDone);
    assert.equal(reads, 1, "after a failure in this process the next done reads the state");
    console.log("ok: 9. done path: ≤ 1 state read per account × family per hour; a local failure drops the memo");

    // ── 10. Unknown values ──────────────────────────────────────────────
    sent.length = 0;
    states.clear();
    resetToolOutcomeOkMemo();
    // PROBE: the same shape with known values does alert.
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
    assert.deepEqual([...states.keys()], [], "… and no state key at all (no « other » key)");
    // The pure function agrees.
    assert.deepEqual(decideToolOutcomeAlert(null, { userId: "acc-u", fields: unknownFamily }, T0), {});
    assert.deepEqual(decideToolOutcomeAlert(null, { userId: "acc-u", fields: unknownOutcome }, T0), {});
    // Probe: an unknown KIND still counts (it is only a class label).
    await ev("acc-u", sanitizeToolOutcome({ family: "calendar", access: "write", outcome: "not_known", kind: "weird" }));
    assert.equal(sent.length, 1, "probe: a known family / access / outcome with an unknown kind → the alert, kind « other »");
    assert.match(sent[0].body, /\(other\)/);
    console.log("ok: 10. unknown family / access / outcome → « other », ignored (no state, no alert); unknown kind → « other », counted");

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
      // A non-tool event first: the baseline answer.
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

      // A done without kind: three keys.
      mirrored.length = 0;
      await post({ source: "agent", event: "tool_outcome", message: "m", level: "info", userId: "acc-route", metadata: { family: "contacts", access: "read", outcome: "done", note: "x" } });
      assert.deepEqual(mirrored.find((r) => r.tag === "[agent:tool_outcome]")!.metadata, { family: "contacts", access: "read", outcome: "done" });

      // Unknown family / outcome: stored as « other », no state touched.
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

      // The account from metadata.origin.userId (the route's usual resolution).
      handled.length = 0;
      await post({ ...posted, userId: undefined, metadata: { ...posted.metadata, origin: { userId: "acc-origin" } } });
      await toolOutcomeAlertsSettled();
      assert.deepEqual(handled, ["acc-origin:calendar"], "the account resolved from metadata.origin.userId");

      // Throwing handler (async and sync): the same answer.
      toolOutcomeDeps.state = {
        read: async () => {
          throw new Error("mock state read failure");
        },
        write: async () => {
          throw new Error("mock state write failure");
        },
        clear: async () => {
          throw new Error("mock state clear failure");
        },
      };
      toolOutcomeDeps.alert = async () => {
        throw new Error("mock alert failure");
      };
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

      // Hanging handler: the answer still comes, promptly.
      const HANG = () => new Promise<never>(() => {});
      assert.equal(await within(HANG(), 50), "timeout", "probe: the timing sensor reports a hang");
      let hung = 0;
      toolOutcomeDeps.state = {
        read: () => {
          hung++;
          return HANG();
        },
        write: HANG,
        clear: HANG,
      };
      toolOutcomeDeps.alert = HANG;
      const started = Date.now();
      for (const md of [posted.metadata, { family: "orders", access: "write", outcome: "not_known" }, { family: "contacts", access: "read", outcome: "done" }]) {
        const r = await within(post({ ...posted, metadata: md }), 200);
        assert.notEqual(r, "timeout", "a hanging handler never delays the answer (< 200 ms)");
        assert.deepEqual({ status: (r as Response).status, body: await (r as Response).json() }, baseline);
      }
      assert.ok(hung >= 2, "the hanging state read was really reached");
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

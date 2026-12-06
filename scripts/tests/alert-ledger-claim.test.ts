// Concurrency tests for the admin alert ledger claim (lib/alert-ledger.ts,
// lib/alerts.ts). They need a THROWAWAY Postgres, so in a plain `npm test`
// they skip. Run them with:
//   bash scripts/alert-ledger-claim-db.sh
// which starts a local Postgres on 127.0.0.1:<free port>, migrates it, and sets
// ALERT_LEDGER_TEST_DATABASE_URL. Only a 127.0.0.1/localhost URL is accepted,
// and DATABASE_URL is never read: this can't touch a real database.
// Email/WhatsApp senders are injected mocks — nothing is ever sent.

import assert from "node:assert/strict";

const url = process.env.ALERT_LEDGER_TEST_DATABASE_URL;
if (!url) {
  console.log("skip: alert-ledger-claim (no ALERT_LEDGER_TEST_DATABASE_URL — see scripts/alert-ledger-claim-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") {
  throw new Error(`refusing to run against non-local database host ${host}`);
}
process.env.DATABASE_URL = url;
// Belt and braces: no real provider credentials in this process.
for (const k of Object.keys(process.env)) {
  if (/^(RESEND|TWILIO|WHATSAPP|ADMIN_ALERT)/.test(k)) delete process.env[k];
}

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { alertAdmins } = await import("../../lib/alerts");
  const { LEDGER_SETTING } = await import("../../lib/alert-ledger");
  const { getSetting, setSetting } = await import("../../lib/settings");
  const { recordAlert, shouldSendAlert } = await import("../../lib/alert-dedup");

  const H = 3_600_000;
  const KEEP = 7 * 24 * H;
  const T0 = 1_800_000_000_000;

  let sends = 0;
  const mockDeps = (now: number) => ({
    emailRecipients: async () => ["admin@example.test"],
    whatsappRecipients: async () => [],
    sendEmail: async () => {
      sends++;
      return { ok: true };
    },
    sendWhatsApp: async () => false,
    now: () => now,
  });
  const fire = (key: string, now: number) =>
    alertAdmins({ key, subject: "mock alert", body: "mock body", dedupMs: H }, mockDeps(now));

  const resetLedger = () => db.execute(sql`DELETE FROM app_settings WHERE key = ${LEDGER_SETTING}`);
  const ledger = async () => JSON.parse((await getSetting(LEDGER_SETTING)) ?? "{}") as Record<string, number>;

  /** The pre-fix logic (origin/main lib/alerts.ts): read → check → write. */
  async function legacyAlert(key: string, now: number): Promise<boolean> {
    const raw = await getSetting(LEDGER_SETTING);
    const l = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    if (!shouldSendAlert(l, key, now, H)) return false;
    await setSetting(LEDGER_SETTING, JSON.stringify(recordAlert(l, key, now, KEEP)));
    sends++;
    return true;
  }

  async function test(name: string, fn: () => Promise<void>) {
    await resetLedger();
    sends = 0;
    await fn();
    console.log(`ok   ${name}`);
  }

  let legacySameKey = -1;
  let legacyLostKeys = -1;

  await test("baseline: the pre-fix logic sends more than once under 20 parallel calls", async () => {
    await Promise.all(Array.from({ length: 20 }, () => legacyAlert("same", T0)));
    legacySameKey = sends;
    // Record the count rather than assert it strictly: the race is timing-based.
    console.log(`     pre-fix logic: ${sends} sends for 20 parallel calls, same key`);
  });

  await test("baseline: the pre-fix logic can lose a key under parallel calls", async () => {
    const keys = Array.from({ length: 10 }, (_, i) => `k${i}`);
    await Promise.all(keys.map((k) => legacyAlert(k, T0)));
    legacyLostKeys = keys.length - Object.keys(await ledger()).length;
    console.log(`     pre-fix logic: ${legacyLostKeys} of 10 keys lost from the ledger`);
  });

  await test("20 parallel calls with the same key send exactly once", async () => {
    const r = await Promise.all(Array.from({ length: 20 }, () => fire("same", T0)));
    assert.equal(sends, 1);
    assert.equal(r.filter(Boolean).length, 1);
    assert.deepEqual(await ledger(), { same: T0 });
  });

  await test("20 parallel calls with the same key on an empty table (no row yet) send once", async () => {
    // resetLedger removed the row: the first claim is the INSERT path.
    await Promise.all(Array.from({ length: 20 }, () => fire("fresh", T0)));
    assert.equal(sends, 1);
  });

  await test("2 parallel calls with different keys both send and both keys stay", async () => {
    await fire("seed", T0); // the row exists, so both go through ON CONFLICT
    sends = 0;
    await Promise.all([fire("a", T0 + 1), fire("b", T0 + 1)]);
    assert.equal(sends, 2);
    const l = await ledger();
    assert.equal(l.a, T0 + 1);
    assert.equal(l.b, T0 + 1);
    assert.equal(l.seed, T0);
  });

  await test("10 parallel calls with 10 different keys: 10 sends, none lost", async () => {
    const keys = Array.from({ length: 10 }, (_, i) => `k${i}`);
    await Promise.all(keys.map((k) => fire(k, T0)));
    assert.equal(sends, 10);
    assert.deepEqual(Object.keys(await ledger()).sort(), keys.sort());
  });

  await test("a call within dedupMs is dropped, a call after dedupMs sends again", async () => {
    assert.equal(await fire("x", T0), true);
    assert.equal(await fire("x", T0 + H - 1), false);
    assert.equal(await fire("x", T0 + H), true);
    assert.equal(sends, 2);
    assert.equal((await ledger()).x, T0 + H);
  });

  await test("after dedupMs, 20 parallel calls again send exactly once", async () => {
    await fire("y", T0);
    await Promise.all(Array.from({ length: 20 }, () => fire("y", T0 + 2 * H)));
    assert.equal(sends, 2);
  });

  await test("entries older than LEDGER_KEEP_MS and non-numeric ones are pruned on a claim", async () => {
    await setSetting(LEDGER_SETTING, JSON.stringify({ old: T0 - KEEP, recent: T0 - H, junk: "x" }));
    await fire("new", T0);
    assert.deepEqual(await ledger(), { recent: T0 - H, new: T0 });
  });

  await test("a non-numeric entry for the key itself counts as never sent", async () => {
    await setSetting(LEDGER_SETTING, JSON.stringify({ z: "not a number" }));
    assert.equal(await fire("z", T0), true);
  });

  await test("a corrupt (non-JSON) ledger is reset and the alert sends once", async () => {
    await setSetting(LEDGER_SETTING, "{not json");
    const r = await Promise.all(Array.from({ length: 5 }, () => fire("c", T0)));
    assert.equal(r.filter(Boolean).length, 1);
    assert.deepEqual(await ledger(), { c: T0 });
  });

  await test("a JSON non-object ledger is treated as empty", async () => {
    await setSetting(LEDGER_SETTING, "[1,2]");
    assert.equal(await fire("arr", T0), true);
    assert.deepEqual(await ledger(), { arr: T0 });
  });

  // realtime_provider_refused (xAI incident 04/12, then the ~30 h xAI block:
  // 28 identical hourly alerts): STATE-BASED, the state in app_settings, on the
  // REAL ledger and the REAL state store; mock senders and fixed instants only.
  {
    const mod = await import("../../lib/provider-refused-alert");
    const { providerStateKey } = mod;
    type Mod = typeof mod;
    const subjects: string[] = [];
    const recDeps = (now: number) => ({
      ...mockDeps(now),
      sendEmail: async (_to: string, m: { subject: string }) => {
        sends++;
        subjects.push(m.subject);
        return { ok: true };
      },
    });
    const xaiMeta = { provider: "xai", status: 403, code: "permission-denied", reason: "team_blocked" };
    const probeMeta = { ...xaiMeta, via: "heartbeat_probe" };
    const refuseWith = (m: Mod, metadata: Record<string, unknown>, now: number) =>
      m.alertProviderRefused(
        { metadata, accountId: "acct-1" },
        { alert: (args) => alertAdmins(args, recDeps(now)), now: () => now },
      );
    const refuse = (provider: string, now: number) => refuseWith(mod, { ...xaiMeta, provider }, now);
    const probe = (now: number, m: Mod = mod) => refuseWith(m, probeMeta, now);
    const call = (now: number) => refuseWith(mod, xaiMeta, now);
    const recover = (now: number, m: Mod = mod) =>
      m.alertProviderRecovered({ metadata: { provider: "xai" } }, { alert: (args) => alertAdmins(args, recDeps(now)), now: () => now });
    const resetStates = () =>
      db.execute(
        sql`DELETE FROM app_settings WHERE key LIKE 'provider_refused_state:%' OR key LIKE 'provider_recovered_pending:%'`,
      );
    const state = async (p = "xai") => {
      const raw = await getSetting(providerStateKey(p));
      return raw ? (JSON.parse(raw) as { refusedSince: number; lastAlertAt: number; lastReminderDay: string | null }) : null;
    };
    const ptest = (name: string, fn: () => Promise<void>) =>
      test(name, async () => {
        await resetStates();
        subjects.length = 0;
        await fn();
      });
    const T = Date.UTC(2026, 11, 4, 9, 31);
    const MIN = 60_000;
    const NEXT_DAY = Date.UTC(2026, 11, 5, 0, 2);

    await ptest("provider refused: OK → refused = one alert, the state stored; concurrent events still one", async () => {
      const first = await Promise.all(Array.from({ length: 10 }, () => refuse("xai", T)));
      assert.equal(first.filter(Boolean).length, 1);
      assert.equal(sends, 1);
      assert.deepEqual(subjects, ["provider refused: xai permission-denied"]);
      const st = await state();
      assert.equal(st?.refusedSince, T);
      assert.equal(st?.lastAlertAt, T);
      assert.equal(st?.lastReminderDay, null);
      // another provider has its own state → its own alert
      assert.equal(await refuse("openai", T + 21 * MIN), true);
      assert.equal(sends, 2);
      assert.equal((await ledger())["provider_refused:xai:2026-12-04T09"], T);
    });

    await ptest("provider refused: refused → refused by the probe, same UTC day = nothing (hours later too)", async () => {
      assert.equal(await probe(T), true);
      for (const dt of [5 * MIN, 61 * MIN, 5 * H, 14 * H]) assert.equal(await probe(T + dt), false);
      assert.equal(sends, 1);
    });

    await ptest("provider refused: the probe on the next UTC day = ONE reminder, once that day", async () => {
      await probe(T);
      assert.equal(await probe(NEXT_DAY), true);
      assert.equal(await probe(NEXT_DAY + 5 * MIN), false);
      assert.equal(await probe(NEXT_DAY + 10 * H), false);
      assert.equal(sends, 2);
      assert.equal(subjects[1], "provider still refused: xai since 2026-12-04 09:31 UTC");
      const st = await state();
      assert.equal(st?.refusedSince, T);
      assert.equal(st?.lastReminderDay, "2026-12-05");
      assert.ok((await ledger())["provider_refused_reminder:xai:2026-12-05"] === NEXT_DAY);
    });

    await ptest("provider refused: refused → OK clears the state and sends ONE « OK again » info", async () => {
      await probe(T);
      const at = Date.UTC(2026, 11, 4, 12, 0);
      assert.equal(await recover(at), true);
      assert.equal(await state(), null);
      assert.equal(subjects.at(-1), "provider xai OK again");
      // a second recovered event: no state → nothing
      assert.equal(await recover(at + MIN), false);
      assert.equal(sends, 2);
      // the next refusal is a NEW outage → its alert (another hour)
      assert.equal(await probe(at + 2 * H), true);
      assert.equal(subjects.at(-1), "provider refused: xai permission-denied");
    });

    // Quiet hours (23:00–07:00 Israel; December = UTC+2): the state clears at
    // once, the « OK again » waits for the first monitor tick outside them.
    const { runMonitorTick } = await import("../../lib/monitoring");
    const { pendingRecoveryKey } = mod;
    const tick = (now: number) =>
      runMonitorTick(now, {
        readHeartbeat: async () => ({ at: now - 60_000, agentName: "a", version: "1" }),
        alert: (args) => alertAdmins(args, recDeps(now)),
      });
    const pendingRow = async () => getSetting(pendingRecoveryKey("xai"));
    const ISR_0200 = Date.UTC(2026, 11, 4, 0, 0); // 02:00 Israel
    const ISR_0300 = Date.UTC(2026, 11, 4, 1, 0); // 03:00 Israel
    const ISR_0655 = Date.UTC(2026, 11, 4, 4, 55); // 06:55 Israel
    const ISR_0700 = Date.UTC(2026, 11, 4, 5, 0); // 07:00 Israel
    const ISR_2200_EVE = Date.UTC(2026, 11, 3, 20, 0); // 22:00 Israel the evening before

    await ptest("provider refused: recovered at 02:00 Israel, refused again at 03:00 → one refused, no « OK again » at 07:00", async () => {
      assert.equal(await probe(ISR_2200_EVE), true);
      assert.equal(await recover(ISR_0200), false, "nothing sent in quiet hours");
      assert.equal(await state(), null, "the refused state clears at once");
      assert.ok(await pendingRow(), "the « OK again » is pending");
      assert.equal(sends, 1);
      assert.equal(await probe(ISR_0300), true, "a FIRST refusal again");
      assert.equal(sends, 2);
      assert.equal(subjects[1], "provider refused: xai permission-denied");
      assert.equal(await pendingRow(), null, "the pending « OK again » is dropped");
      const r = await tick(ISR_0700);
      assert.equal(r.recoveriesSent, 0);
      await tick(ISR_0700 + 5 * MIN);
      assert.equal(sends, 2);
      assert.ok(!subjects.includes("provider xai OK again"));
    });

    await ptest("provider refused: recovered at 02:00 Israel → ONE « OK again » on the first tick after 07:00 (after a restart)", async () => {
      assert.equal(await probe(ISR_2200_EVE), true);
      assert.equal(await recover(ISR_0200), false);
      assert.equal((await tick(ISR_0200 + 5 * MIN)).recoveriesSent, 0, "a quiet-hours tick holds it");
      assert.equal((await tick(ISR_0655)).recoveriesSent, 0);
      assert.equal(sends, 1);
      // A new web process: the pending row is in the DB, not in memory.
      for (const k of Object.keys(require.cache)) if (/provider-refused-alert|lib[\\/]monitoring\./.test(k)) delete require.cache[k];
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh module instance (a restart) needs the CJS cache
      const freshMonitoring = require("../../lib/monitoring") as typeof import("../../lib/monitoring");
      assert.notEqual(freshMonitoring.runMonitorTick, runMonitorTick, "a new module instance");
      const freshTick = (now: number) =>
        freshMonitoring.runMonitorTick(now, {
          readHeartbeat: async () => ({ at: now - 60_000, agentName: "a", version: "1" }),
          alert: (args) => alertAdmins(args, recDeps(now)),
        });
      assert.equal((await freshTick(ISR_0700)).recoveriesSent, 1);
      assert.equal(sends, 2);
      assert.equal(subjects[1], "provider xai OK again");
      assert.equal(await pendingRow(), null, "the pending row is cleared");
      assert.equal((await freshTick(ISR_0700 + 5 * MIN)).recoveriesSent, 0, "the next tick sends nothing");
      assert.equal(sends, 2);
    });

    await ptest("provider refused: recovered at 15:00 Israel → « OK again » at once, nothing pending", async () => {
      await probe(Date.UTC(2026, 11, 4, 9, 0));
      assert.equal(await recover(Date.UTC(2026, 11, 4, 13, 0)), true);
      assert.equal(subjects.at(-1), "provider xai OK again");
      assert.equal(await pendingRow(), null);
      assert.equal((await tick(Date.UTC(2026, 11, 4, 13, 5))).recoveriesSent, 0);
      assert.equal(sends, 2);
    });

    await ptest("provider refused: a CALL refusal inside the hour = nothing, outside = one alert", async () => {
      await probe(T);
      assert.equal(await call(T + 59 * MIN), false);
      assert.equal(sends, 1);
      assert.equal(await call(T + 61 * MIN), true);
      assert.equal(sends, 2);
      assert.equal(subjects[1], "provider refused: xai permission-denied");
      assert.equal((await state())?.lastAlertAt, T + 61 * MIN);
      // the call alert counts as the last alert: another call within its hour → nothing
      assert.equal(await call(T + 90 * MIN), false);
      // a call with no state stored → alerts and sets refusedSince
      await resetStates();
      await resetLedger();
      assert.equal(await call(T + 3 * H), true);
      assert.equal((await state())?.refusedSince, T + 3 * H);
    });

    await ptest("provider refused: a RESTART between refusals → no new alert, only the next day's reminder", async () => {
      assert.equal(await probe(T), true);
      // A fresh module instance = a new web process: nothing lives in memory.
      // (tsx runs this file as CJS: dropping the cache entry re-evaluates the module.)
      for (const k of Object.keys(require.cache)) if (k.includes("provider-refused-alert")) delete require.cache[k];
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh module instance (a restart) needs the CJS cache
      const fresh = require("../../lib/provider-refused-alert") as Mod;
      assert.notEqual(fresh.alertProviderRefused, mod.alertProviderRefused, "a new module instance");
      assert.equal(await probe(T + 2 * H, fresh), false);
      assert.equal(await probe(T + 14 * H, fresh), false);
      assert.equal(sends, 1);
      assert.equal(await probe(NEXT_DAY, fresh), true);
      assert.equal(subjects.at(-1), "provider still refused: xai since 2026-12-04 09:31 UTC");
      assert.equal(sends, 2);
    });

    await ptest("provider refused: no state stored + a probe refusal → one alert", async () => {
      assert.equal(await state(), null);
      assert.equal(await probe(T), true);
      assert.equal(subjects[0], "provider refused: xai permission-denied");
    });

    await ptest("provider refused: the state read failing → today's per-hour behaviour, never a throw", async () => {
      const quiet = console.error;
      console.error = () => {};
      try {
        const broken = {
          read: async () => {
            throw new Error("state read failed");
          },
          write: async () => undefined,
          clear: async () => undefined,
        };
        const hourly = (now: number) =>
          mod.alertProviderRefused(
            { metadata: probeMeta, accountId: "acct-1" },
            { alert: (args) => alertAdmins(args, recDeps(now)), now: () => now, store: broken },
          );
        for (let i = 0; i < 12; i++) await hourly(T + i * 5 * MIN); // 09:31 → 10:26
        assert.equal(sends, 2, "one per UTC hour (09 and 10), as before the state");
        const l = await ledger();
        assert.ok(l["provider_refused:xai:2026-12-04T09"] && l["provider_refused:xai:2026-12-04T10"]);
      } finally {
        console.error = quiet;
      }
    });

    await ptest("provider refused: 288 probes over 24 h → 1 alert + 0 reminders that day, 1 reminder the next", async () => {
      const D0 = Date.UTC(2026, 11, 4, 0, 0);
      let sent = 0;
      for (let i = 0; i < 288; i++) if (await probe(D0 + i * 5 * MIN)) sent++;
      assert.equal(sent, 1);
      assert.equal(sends, 1);
      assert.deepEqual(subjects, ["provider refused: xai permission-denied"]);
      const D1 = Date.UTC(2026, 11, 5, 0, 0);
      for (let i = 0; i < 288; i++) if (await probe(D1 + i * 5 * MIN)) sent++;
      assert.equal(sent, 2);
      assert.equal(subjects[1], "provider still refused: xai since 2026-12-04 00:00 UTC");
    });

    await ptest("provider refused: the route stores the event, alerts, keeps the state; recovered clears it", async () => {
      const { POST } = await import("../../app/api/events/route");
      const { NextRequest } = await import("next/server");
      process.env.INTERNAL_SECRET = "test-internal-secret";
      const post = (body: unknown) =>
        POST(
          new NextRequest("http://localhost/api/events", {
            method: "POST",
            headers: { "content-type": "application/json", "x-internal-secret": "test-internal-secret" },
            body: JSON.stringify(body),
          }),
        );
      const before = Date.now();
      const res = await post({
        source: "agent",
        event: "realtime_provider_refused",
        message: "Realtime provider xai refused: status 403, code permission-denied, reason team_blocked",
        level: "error",
        metadata: xaiMeta,
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true });
      const rows = (await db.execute(
        sql`SELECT level FROM events WHERE event = 'realtime_provider_refused'`,
      )) as unknown as Array<{ level: string }> | { rows: Array<{ level: string }> };
      const list = Array.isArray(rows) ? rows : rows.rows;
      assert.equal(list.length, 1);
      assert.equal(list[0]!.level, "error");
      const key = `provider_refused:xai:${new Date(before).toISOString().slice(0, 13)}`;
      const at = (await ledger())[key];
      assert.ok(typeof at === "number" && at >= before, "the hour slot is claimed");
      const st = await state();
      assert.ok(st && st.refusedSince >= before, "the state is stored");
      const rec = await post({
        source: "agent",
        event: "provider_probe_recovered",
        message: "Provider xai OK again (heartbeat key probe).",
        level: "info",
        metadata: { provider: "xai" },
      });
      assert.equal(rec.status, 200);
      assert.equal(await state(), null, "recovered clears the state");
    });
  }

  await resetLedger();
  console.log(`summary: pre-fix ${legacySameKey} sends / 20 same-key calls, ${legacyLostKeys}/10 keys lost; fixed: 1 send, 0 lost`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

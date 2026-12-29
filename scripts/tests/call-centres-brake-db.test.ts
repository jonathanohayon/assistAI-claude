// The campaigns of the call-centres app outside the app, on a THROWAWAY
// Postgres: the dashboard's real routes (shown, paused, held by an admin,
// nothing else) and the shared dialler, which never takes them.
// The dashboard's own campaigns: scripts/tests/campaign-shared-routes-db.test.ts.
// Plain `npm test` skips it. Run it with:  bash scripts/call-centres-brake-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";

import { ADMIN, campaignsKit, id, mockEnv, ONE, RECEPTION, TWO, type Planted, type Row } from "./lib/call-centres-campaigns-kit";

const url = process.env.CALL_CENTRES_BRAKE_DB_URL;
if (!url) {
  console.log("skip: call-centres brake DB part (no CALL_CENTRES_BRAKE_DB_URL — see scripts/call-centres-brake-db.sh)");
  process.exit(0);
}
const ambient = mockEnv(url);

const mock = (n: number, state: Planted["state"], waiting = 0): Planted => ({
  id: id(n), state, name: `Mock ${n}`, callingHours: { timeZone: "Europe/Paris", days: [1, 2], windows: [{ startMinute: 600, endMinute: 780 }] }, tries: 2, captureFields: [],
  progress: { callableTotal: waiting, called: 0, done: 0, remaining: waiting, held: 0, inCall: 0 },
});
const MANAGED = { status: 409, json: { error: "managed_in_app" } };

async function main() {
  const { NextRequest } = await import("next/server");
  const { PgDialect } = await import("drizzle-orm/pg-core");
  const kit = await campaignsKit();
  const { db, sql, call } = kit;
  const { claimCampaignJobs } = await import("../../lib/campaigns/claim");
  const { inCallHoursSql } = await import("../../lib/campaigns/call-hours");
  type Handler = (req: InstanceType<typeof NextRequest>, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  type Route = Record<string, Handler>;
  const list = (await import("../../app/api/dashboard/campaigns/route")) as unknown as Route;
  const one = (await import("../../app/api/dashboard/campaigns/[id]/route")) as unknown as Route;
  const status = (await import("../../app/api/dashboard/campaigns/[id]/status/route")) as unknown as Route;
  const live = (await import("../../app/api/dashboard/campaigns/[id]/live/route")) as unknown as Route;
  const contacts = (await import("../../app/api/dashboard/campaigns/[id]/contacts/route")) as unknown as Route;
  const importing = (await import("../../app/api/dashboard/campaigns/[id]/import/route")) as unknown as Route;
  const testCall = (await import("../../app/api/dashboard/campaigns/[id]/test-call/route")) as unknown as Route;

  // What lets an account of the app use the dashboard's campaigns.
  for (const uid of [ONE, TWO]) await db.execute(sql`INSERT INTO account_product_trials (user_id, product, started_at, ends_at, minutes_included) VALUES (${uid}, 'sales', now() - interval '1 day', now() + interval '5 days', 30)`);

  const ask = async (route: Route, method: string, cid: string, viewer: string, body?: unknown, account = ONE) => {
    ambient.session = { user: { id: viewer } };
    const target = new URL("https://app.example.com/x");
    if (viewer !== account) target.searchParams.set("asUserId", account);
    const res = await route[method](new NextRequest(target, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), { params: Promise.resolve({ id: cid }) });
    const text = await res.text();
    if (viewer !== ADMIN || method !== "GET") assert.ok(!text.includes(ADMIN), "pausedByAdmin says it all");
    assert.ok(!text.includes('"brake"'));
    return { status: res.status, json: JSON.parse(text) as Row };
  };
  const act = (cid: string, viewer: string, action: string, account = ONE) => ask(status, "POST", cid, viewer, { action }, account);
  const stored = async (n: number) => (await db.execute(sql`SELECT status, call_window FROM campaigns WHERE id = ${id(n)}`))[0] as { status: string; call_window: Row };
  const inApp = async (n: number, account = ONE) => {
    const c = (await call("GET", `campaigns/${id(n)}`, account)).json.campaign as Row;
    return [c.state, c.pausedBecause];
  };
  const everything = async () => JSON.stringify([await db.execute(sql`SELECT * FROM campaigns ORDER BY id`), await db.execute(sql`SELECT * FROM campaign_contacts ORDER BY id`)]);
  await kit.setAgent(ONE, {});
  await kit.setAgent(TWO, {});

  // ── 1. Shown, and refused ──────────────────────────────────────────────
  for (const state of ["draft", "running", "paused", "finished"] as const) {
    await kit.wipe();
    await kit.plant(ONE, mock(1, state, 2), { window: { brake: { by: ADMIN, at: "2026-11-03T09:00:00.000Z" } } });
    for (const viewer of [ONE, ADMIN]) {
      const before = await everything();
      const [shown] = (await ask(list, "GET", "", viewer)).json.campaigns as Row[];
      const alone = (await ask(one, "GET", id(1), viewer)).json.campaign as Row;
      for (const c of [shown, alone]) {
        assert.deepEqual([c.managedInApp, c.pausedByAdmin, (c.callWindow as Row).app], [true, true, "call-centres"]);
      }
      if (viewer === ADMIN) assert.equal((await ask(live, "GET", id(1), viewer)).status, 200);
      for (const action of ["start", "complete", "archive"]) assert.deepEqual(await act(id(1), viewer, action), MANAGED, `${action}, ${state}`);
      assert.deepEqual(await act(id(1), viewer, "resume"), { status: 400, json: { error: "invalid_action" } });
      for (const body of [{ name: "Autre" }, { callWindow: { timezone: "Europe/Paris", days: [1], startHour: 9, endHour: 18 } }, {}]) assert.deepEqual(await ask(one, "PATCH", id(1), viewer, body), MANAGED);
      for (const route of [contacts, importing]) assert.deepEqual(await ask(route, "POST", id(1), viewer, { contacts: [{ phoneNumber: "+33199000009" }] }), MANAGED);
      assert.deepEqual(await ask(testCall, "POST", id(1), viewer, { phoneNumber: "+33199000009" }), MANAGED);
      assert.deepEqual(await ask(one, "DELETE", id(1), viewer), MANAGED);
      assert.equal(await everything(), before, "nothing changed");
    }
    // Without its agent too: the campaign is the app's, whoever calls for it.
    await db.execute(sql`UPDATE campaigns SET agent_id = NULL`);
    assert.deepEqual(await act(id(1), ONE, "start"), MANAGED);
    assert.deepEqual(await ask(testCall, "POST", id(1), ONE, { phoneNumber: "+33199000009" }), MANAGED);
  }
  console.log("ok: the dashboard shows the app's campaigns, and changes none");

  // ── 2. The owner's pause ───────────────────────────────────────────────
  {
    await kit.wipe();
    await kit.plant(ONE, mock(1, "running"));
    await kit.plant(ONE, mock(2, "running"));
    const paused = await act(id(1), ONE, "pause");
    assert.deepEqual([paused.status, (paused.json.campaign as Row).status, (paused.json.campaign as Row).pausedByAdmin], [200, "paused", false]);
    assert.deepEqual([await inApp(1), await inApp(2)], [["paused", null], ["running", null]]);
    assert.deepEqual(await act(id(1), ONE, "pause"), { status: 409, json: { error: "invalid_transition", from: "paused", action: "pause" } });
    // Its agent gone, and hours that can't be read: a pause needs neither.
    await kit.setAgent(ONE, null);
    await db.execute(sql`UPDATE campaigns SET call_window = call_window - 'hours' WHERE id = ${id(2)}`);
    assert.equal((await act(id(2), ONE, "pause")).status, 200);
    assert.deepEqual(await inApp(1), ["paused", "agent_missing"]);
    await kit.setAgent(ONE, {});
    console.log("ok: its owner pauses a campaign, with or without an agent");
  }

  // ── 3. An admin's pause holds, until an admin lifts it ─────────────────
  {
    await kit.wipe();
    await db.execute(sql`DELETE FROM events`);
    for (const [n, state] of [[1, "running"], [2, "running"], [3, "paused"], [4, "draft"], [5, "finished"]] as const) await kit.plant(ONE, mock(n, state));
    await kit.plant(TWO, mock(6, "running"));
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status) VALUES (${id(7)}, ${ONE}, 'Unmarked', 'running'), (${id(8)}, ${RECEPTION}, 'Unmarked', 'running')`);
    const apart = async () => JSON.stringify(await db.execute(sql`SELECT * FROM campaigns WHERE id IN (${id(4)}, ${id(5)}, ${id(6)}, ${id(7)}, ${id(8)}) ORDER BY id`));
    const others = await apart();

    for (const n of [4, 5]) assert.equal((await act(id(n), ADMIN, "pause")).json.error, "invalid_transition");
    const held = await act(id(1), ADMIN, "pause");
    assert.deepEqual([held.status, (held.json.campaign as Row).status, (held.json.campaign as Row).pausedByAdmin], [200, "paused", true]);
    const first = (await stored(1)).call_window.brake as Row;
    assert.equal(first.by, ADMIN);
    assert.ok(Math.abs(Date.now() - Date.parse(String(first.at))) < 60_000);
    assert.deepEqual([await inApp(1), await inApp(2), await inApp(3)], [["paused", "paused_by_tamara"], ["paused", "another_paused_by_tamara"], ["paused", "another_paused_by_tamara"]]);
    assert.equal((await stored(2)).call_window.brake, undefined);
    assert.equal(await apart(), others, "a draft, a finished one, another account's and those not of the app are left alone");
    // Again, by the same or another: it stays as it was put.
    await act(id(1), ADMIN, "pause");
    assert.deepEqual((await stored(1)).call_window.brake, first);
    // On one already paused.
    assert.equal((await act(id(3), ADMIN, "pause")).status, 200);
    assert.deepEqual(await inApp(3), ["paused", "paused_by_tamara"]);
    // A change made in the app keeps it.
    const { name, callingHours, tries, captureFields } = mock(1, "paused");
    assert.equal((await call("POST", `campaigns/${id(1)}`, ONE, { campaign: { name, tries, captureFields, callingHours: { ...callingHours, days: [4] } } })).status, 200);
    assert.deepEqual((await stored(1)).call_window.brake, first);

    // Only an admin lifts it, one campaign at a time, and nothing is resumed.
    assert.deepEqual(await act(id(1), ONE, "lift"), { status: 403, json: { error: "Forbidden" } });
    assert.deepEqual(await act(id(6), ADMIN, "lift"), { status: 400, json: { error: "invalid_action" } }, "another account's");
    assert.deepEqual((await stored(1)).call_window.brake, first);
    const lifted = await act(id(1), ADMIN, "lift");
    assert.deepEqual([lifted.status, (lifted.json.campaign as Row).status, (lifted.json.campaign as Row).pausedByAdmin], [200, "paused", false]);
    assert.deepEqual(await inApp(1), ["paused", "another_paused_by_tamara"], "3 is still held");
    await act(id(3), ADMIN, "lift");
    for (const n of [1, 2, 3]) assert.deepEqual(await inApp(n), ["paused", null]);
    assert.equal(await apart(), others);

    const events = (await db.execute(sql`SELECT event, user_id, metadata FROM events WHERE event LIKE 'campaign_%' ORDER BY created_at`)) as unknown as { event: string; user_id: string; metadata: Row }[];
    assert.deepEqual(events.map((e) => [e.event, e.metadata.campaignId]), [["campaign_pause", id(1)], ["campaign_pause", id(2)], ["campaign_brake_lifted", id(1)], ["campaign_brake_lifted", id(3)]]);
    assert.ok(!JSON.stringify(events).includes(ADMIN));
    console.log("ok: an admin's pause holds the account's campaigns until an admin lifts it");
  }

  // ── 4. One change at a time for an account ─────────────────────────────
  {
    const settings = { name: "Mock", callingHours: mock(1, "draft").callingHours, tries: 2, captureFields: [] };
    const waiting = async () => (await db.execute(sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'`)).length > 0;
    const until = async (what: string, test: () => Promise<boolean>) => {
      for (let i = 0; i < 200; i++) {
        if (await test()) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.fail(what);
    };
    for (const [what, run, code] of [
      ["a launch", () => call("POST", `campaigns/${id(1)}/state`, ONE, { action: "start" }), 409],
      ["a resumption", () => call("POST", `campaigns/${id(3)}/state`, ONE, { action: "resume" }), 409],
      ["a creation", () => call("POST", "campaigns", ONE, { campaign: settings, requestId: id(9) }), 200],
      ["a change", () => call("POST", `campaigns/${id(1)}`, ONE, { campaign: settings }), 200],
      ["a pause", () => act(id(2), ONE, "pause"), 200],
      ["an admin's pause", () => act(id(2), ADMIN, "pause"), 200],
      ["its lift", () => act(id(3), ADMIN, "lift"), 200],
    ] as const) {
      await kit.wipe();
      for (const [n, state] of [[1, "draft"], [2, "running"], [3, "paused"]] as const) await kit.plant(ONE, mock(n, state));
      let ended = false;
      let done: Promise<{ status: number }> | null = null;
      await db.transaction(async (tx) => {
        // Each waits for the account's row.
        await tx.execute(sql`SELECT id FROM users WHERE id = ${ONE} FOR NO KEY UPDATE`);
        done = run().finally(() => (ended = true));
        await until(`${what} waits`, waiting);
        assert.equal(ended, false, what);
        await tx.execute(sql`SELECT id FROM campaigns WHERE user_id = ${ONE} FOR UPDATE NOWAIT`);
      });
      assert.equal((await done!).status, code, what);
    }
    console.log("ok: a pause, its lift, a launch and a change wait for each other");
  }

  // ── 5. The shared dialler ──────────────────────────────────────────────
  {
    await kit.wipe();
    // Forced to run, and wide open by the app's own hours.
    const always = { days: [0, 1, 2, 3, 4, 5, 6], windows: [{ startMinute: 0, endMinute: 1440 }] };
    await kit.plant(ONE, { ...mock(1, "running", 3), callingHours: { timeZone: "Europe/Paris", ...always } });
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, call_window) VALUES
      (${id(2)}, ${RECEPTION}, 'Beside', 'running', '{"timezone":"Asia/Jerusalem","days":[0,1,2,3,4,5,6],"startHour":0,"endHour":24,"respectDnc":true}')`);
    await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number) VALUES (${id(2)}, ${RECEPTION}, '+33199000001'), (${id(2)}, ${RECEPTION}, '+33199000002')`);
    assert.deepEqual(await claimCampaignJobs(50, { campaignId: id(1) }), []);
    assert.deepEqual((await claimCampaignJobs(50)).map((job) => job.campaignId), [id(2), id(2)]);
    const [{ n: left }] = await db.execute(sql`SELECT count(*)::int AS n FROM campaign_contacts WHERE campaign_id = ${id(1)} AND status = 'queued' AND attempts = 0`);
    assert.equal(left, 3);

    // The dialler's own condition, at every hour of a week.
    const { sql: condition, params } = new PgDialect().sqlToQuery(inCallHoursSql());
    assert.deepEqual(params, []);
    assert.ok(condition.includes("now()"));
    const open = async (cid: string) => {
      const [{ n }] = await db.execute(sql`SELECT count(*)::int AS n FROM campaigns c, generate_series('2026-11-02T00:30:00Z'::timestamptz, '2026-11-08T23:30:00Z'::timestamptz, interval '1 hour') AS t(at)
        WHERE c.id = ${cid} AND ${sql.raw(condition.replaceAll("now()", "t.at"))}`);
      return n;
    };
    assert.deepEqual([await open(id(1)), await open(id(2))], [0, 168]);
    console.log("ok: the shared dialler takes none of the app's contacts at any hour, and serves the campaign beside");
  }
  console.log("ALL CALL-CENTRES BRAKE DB TESTS PASSED");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

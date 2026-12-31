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
/** All a browser gets of a campaign's window. */
const FOUR = ["days", "endHour", "startHour", "timezone"];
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
  const eventsRoute = (await import("../../app/api/dashboard/events/route")) as unknown as Route;
  const testCall = (await import("../../app/api/dashboard/campaigns/[id]/test-call/route")) as unknown as Route;

  // What lets an account of the app use the dashboard's campaigns.
  for (const uid of [ONE, TWO]) await db.execute(sql`INSERT INTO account_product_trials (user_id, product, started_at, ends_at, minutes_included) VALUES (${uid}, 'sales', now() - interval '1 day', now() + interval '5 days', 30)`);

  const ask = async (route: Route, method: string, cid: string, viewer: string, body?: unknown, account = ONE) => {
    ambient.session = { user: { id: viewer } };
    const target = new URL("https://app.example.com/x");
    if (viewer !== account) target.searchParams.set("asUserId", account);
    const res = await kit.watch(() => route[method](new NextRequest(target, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), { params: Promise.resolve({ id: cid }) }));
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
        assert.deepEqual([c.managedInApp, c.pausedByAdmin], [true, true]);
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
    // Ended by its owner, 3 still holds the others, until an admin lifts it.
    assert.equal((await call("POST", `campaigns/${id(3)}/state`, ONE, { action: "finish" })).status, 200);
    assert.deepEqual([await inApp(1), await inApp(3)], [["paused", "another_paused_by_tamara"], ["finished", null]]);
    assert.deepEqual(await act(id(3), ONE, "lift"), { status: 403, json: { error: "Forbidden" } });
    const free = await act(id(3), ADMIN, "lift");
    assert.deepEqual([free.status, (free.json.campaign as Row).status, (free.json.campaign as Row).pausedByAdmin], [200, "completed", false]);
    assert.deepEqual([await inApp(1), await inApp(2), await inApp(3)], [["paused", null], ["paused", null], ["finished", null]]);
    assert.equal(await apart(), others);

    const events = (await db.execute(sql`SELECT event, user_id, metadata FROM events WHERE event LIKE 'campaign_%' ORDER BY created_at`)) as unknown as { event: string; user_id: string; metadata: Row }[];
    assert.deepEqual(events.map((e) => [e.event, e.metadata.campaignId]), [["campaign_pause", id(1)], ["campaign_pause", id(2)], ["campaign_brake_lifted", id(1)], ["campaign_complete", id(3)], ["campaign_brake_lifted", id(3)]]);
    // Who lifted it: for the admins only (`ask` refuses an admin's id in an owner's answer).
    assert.deepEqual(events.map((e) => e.metadata.adminId), [undefined, undefined, ADMIN, undefined, ADMIN]);
    const shown = async (viewer: string) => ((await ask(eventsRoute, "GET", "", viewer)).json.events as Row[]).map((e) => e.event as string);
    assert.deepEqual((await shown(ONE)).sort(), ["campaign_complete", "campaign_pause", "campaign_pause"]);
    assert.equal((await shown(ADMIN)).filter((event) => event === "campaign_brake_lifted").length, 2);
    console.log("ok: an admin's pause holds the account's campaigns until an admin lifts it");
  }

  // ── However many run ───────────────────────────────────────────────────
  {
    await kit.wipe();
    await kit.plant(ONE, mock(1, "running"));
    await db.execute(sql`INSERT INTO campaigns (user_id, name, status, call_window) SELECT ${ONE}, 'Mock', 'running', call_window FROM campaigns, generate_series(1, 300)`);
    kit.values.most = 0;
    assert.equal((await act(id(1), ADMIN, "pause")).status, 200);
    assert.deepEqual([...(await db.execute(sql`SELECT status, count(*)::int AS n FROM campaigns GROUP BY status`))], [{ status: "paused", n: 301 }]);
    assert.ok(kit.values.most > 0 && kit.values.most < 30, `${kit.values.most} values`);
    console.log(`ok: 301 campaigns paused at once, ${kit.values.most} values at most in a query`);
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
    const CHANGES = [
      ["a launch", () => call("POST", `campaigns/${id(1)}/state`, ONE, { action: "start" }), 409],
      ["a resumption", () => call("POST", `campaigns/${id(3)}/state`, ONE, { action: "resume" }), 409],
      ["an end", () => call("POST", `campaigns/${id(3)}/state`, ONE, { action: "finish" }), 200],
      ["a creation", () => call("POST", "campaigns", ONE, { campaign: settings, requestId: id(9) }), 200],
      ["a change", () => call("POST", `campaigns/${id(1)}`, ONE, { campaign: settings }), 200],
      ["a pause", () => act(id(2), ONE, "pause"), 200],
      ["an admin's pause", () => act(id(2), ADMIN, "pause"), 200],
      ["its lift", () => act(id(3), ADMIN, "lift"), 200],
    ] as const;
    for (const [what, run, code] of CHANGES) {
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

    // For longer than the limit: each says so, and nothing is changed.
    await kit.wipe();
    for (const [n, state] of [[1, "draft"], [2, "running"], [3, "paused"]] as const) await kit.plant(ONE, mock(n, state));
    const before = await everything();
    const spoken = console.error;
    console.error = () => {};
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM users WHERE id = ${ONE} FOR NO KEY UPDATE`);
      const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("one of them still waits")), 10_000).unref());
      const answers = await Promise.race([Promise.all(CHANGES.map(([, run]) => run())), late]);
      for (const [i, answer] of answers.entries()) assert.deepEqual(answer, { status: 503, json: { error: "unavailable" } }, CHANGES[i][0]);
    }).finally(() => (console.error = spoken));
    assert.equal(await everything(), before);
    console.log("ok: each of them waits a limited time");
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
  // ── 6. The count of wrong texts ────────────────────────────────────────
  {
    const { setAside } = await import("../../lib/call-centres-api/dial-check");
    const { callingHours, name, tries, captureFields } = mock(1, "running");
    const change = (day: number) => call("POST", `campaigns/${id(1)}`, ONE, { campaign: { name, tries, captureFields, callingHours: { ...callingHours, days: [day] } } });
    const set = (to: string) => db.execute(sql`UPDATE campaigns SET status = ${to} WHERE id = ${id(1)}`);
    const made = async () => {
      await kit.wipe();
      await kit.plant(ONE, mock(1, "running", 5));
      const ids = ((await db.execute(sql`SELECT id FROM campaign_contacts ORDER BY phone_number`)) as unknown as { id: string }[]).map((c) => c.id);
      await db.execute(sql`UPDATE campaign_contacts SET status = 'claimed', attempts = 1, claimed_at = now() WHERE id IN (${ids[0]}, ${ids[1]}, ${ids[2]})`);
      return ids;
    };
    const count = async () => (await stored(1)).call_window.wrongTexts;

    // Paused, its hours changed, held and lifted between the second and the third: all is kept.
    const [a, b, c] = await made();
    await setAside(ONE, id(1), a);
    await setAside(ONE, id(1), b);
    const progress = async () => ((await call("GET", `campaigns/${id(1)}`, ONE)).json.campaign as Row).progress;
    assert.deepEqual(await progress(), { callableTotal: 5, called: 0, done: 2, remaining: 3, held: 0, inCall: 0 });
    assert.equal((await call("POST", `campaigns/${id(1)}/state`, ONE, { action: "pause" })).status, 200);
    assert.deepEqual(await inApp(1), ["paused", null]);
    assert.equal((await change(4)).status, 200);
    for (const action of ["pause", "lift"]) assert.equal((await act(id(1), ADMIN, action)).status, 200);
    assert.deepEqual(await count(), [a, b]);
    for (const viewer of [ONE, ADMIN]) assert.ok(!JSON.stringify([await ask(list, "GET", "", viewer), await ask(one, "GET", id(1), viewer)]).includes("wrongTexts"));
    await set("running");
    await setAside(ONE, id(1), c);
    assert.deepEqual(await inApp(1), ["paused", "call_text_wrong"]);
    assert.deepEqual([await count(), ((await stored(1)).call_window.hours as Row).days], [undefined, [4]]);
    assert.deepEqual(await progress(), { callableTotal: 5, called: 0, done: 0, remaining: 5, held: 0, inCall: 0 }, "the three wait again");
    // Its answer is the one of any paused campaign.
    assert.deepEqual(await call("POST", `campaigns/${id(1)}/state`, ONE, { action: "resume" }), { status: 409, json: { error: "activation_needed" } });

    // Their place among those who wait is no date to show.
    const placed = (await db.execute(sql`SELECT count(*)::int AS n FROM campaign_contacts WHERE next_attempt_at < '2000-01-01'`))[0] as { n: number };
    assert.equal(placed.n, 3);
    const soon = new Date(Date.now() + 3_600_000).toISOString();
    const [, , , d] = ((await db.execute(sql`SELECT id FROM campaign_contacts ORDER BY phone_number`)) as unknown as { id: string }[]).map((x) => x.id);
    await db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = ${soon}::timestamptz WHERE id = ${d}`);
    for (const route of [one, live]) {
      const { json } = await ask(route, "GET", id(1), ADMIN);
      assert.deepEqual((json.contacts as Row[]).map((x) => x.nextAttemptAt).filter(Boolean), [soon]);
    }
    for (const path of ["campaigns?limit=5", `campaigns/${id(1)}`, `campaigns/${id(1)}/shared-contacts`]) assert.ok(!JSON.stringify((await call("GET", path, ONE)).json).includes("1970-"));

    // Another reason that was there stays; a campaign that is over gets none.
    for (const [state, before, after] of [["paused", "offer_changed", "offer_changed"], ["completed", null, undefined]] as const) {
      const three = (await made()).slice(0, 3);
      await set(state);
      if (before) await db.execute(sql`UPDATE campaigns SET call_window = call_window || ${JSON.stringify({ pausedBecause: before })}::jsonb`);
      for (const contact of three) await setAside(ONE, id(1), contact);
      assert.deepEqual([(await stored(1)).status, (await stored(1)).call_window.pausedBecause], [state, after]);
    }

    // Whatever else is kept there: no answer has it, and every change keeps it.
    {
      await made();
      const kept = { wrongTexts: [a], slowChecks: [[b, 2, 1]], another: "x" };
      const planted = { ...kept, pausedBecause: "offer_changed", brake: { by: ADMIN, at: "2026-11-03T09:00:00.000Z" } };
      await db.execute(sql`UPDATE campaigns SET status = 'paused', call_window = call_window || ${JSON.stringify(planted)}::jsonb`);
      const told = [
        ...["campaigns?limit=5", `campaigns/${id(1)}`].map((path) => async () => (await call("GET", path, ONE)).json),
        async () => (await change(3)).json,
        ...[ONE, ADMIN].flatMap((viewer) => [async () => (await ask(list, "GET", "", viewer)).json, async () => (await ask(one, "GET", id(1), viewer)).json]),
        async () => (await ask(live, "GET", id(1), ADMIN)).json,
        async () => (await act(id(1), ADMIN, "pause")).json,
        async () => (await act(id(1), ADMIN, "lift")).json,
      ];
      for (const [i, read] of told.entries()) {
        const text = JSON.stringify(await read());
        assert.ok(text.includes("Mock 1"), `answer ${i} is about it`);
        for (const key of [...Object.keys(kept), "brake"]) assert.ok(!text.includes(`"${key}"`), `answer ${i}: ${key}`);
      }
      // The dashboard's list, page and live page, and what a pause and its lift answer.
      const browser = [
        ...[ONE, ADMIN].flatMap((viewer) => [async () => ((await ask(list, "GET", "", viewer)).json.campaigns as Row[])[0], async () => (await ask(one, "GET", id(1), viewer)).json.campaign]),
        async () => (await ask(live, "GET", id(1), ADMIN)).json.campaign,
        ...["pause", "lift"].map((action) => async () => (await act(id(1), ADMIN, action)).json.campaign),
      ];
      for (const [i, read] of browser.entries()) assert.deepEqual(Object.keys(((await read()) as Row).callWindow as Row).sort(), FOUR, `answer ${i}`);
      // The app's own: each field of its hours by its name too.
      await db.execute(sql`UPDATE campaigns SET call_window = jsonb_set(jsonb_set(call_window, '{hours,more}', '1'), '{hours,windows,0,more}', '1')`);
      for (const read of [async () => ((await call("GET", "campaigns?limit=5", ONE)).json.items as Row[])[0], async () => (await call("GET", `campaigns/${id(1)}`, ONE)).json.campaign as Row]) {
        assert.deepEqual((await read()).callingHours, { timeZone: "Europe/Paris", days: [3], windows: [{ startMinute: 600, endMinute: 780 }] });
      }
      const { wrongTexts, slowChecks, another, hours } = (await stored(1)).call_window;
      assert.deepEqual([{ wrongTexts, slowChecks, another }, (hours as Row).days], [kept, [3]]);
    }

    // Counted at the same time as a change of the hours: both are there.
    await made();
    await set("paused");
    let changed: ReturnType<typeof change> | null = null;
    await db.transaction(async (tx) => {
      await tx.execute(sql`UPDATE campaigns SET call_window = call_window || '{"wrongTexts": ["x"]}'::jsonb WHERE id = ${id(1)}`);
      changed = change(5);
      for (let i = 0; i < 200 && (await db.execute(sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'`)).length === 0; i++) await new Promise((r) => setTimeout(r, 25));
    });
    assert.equal((await changed!).status, 200);
    assert.deepEqual([await count(), ((await stored(1)).call_window.hours as Row).days], [["x"], [5]]);
    console.log("ok: the count of wrong texts lasts through every change, and its pause says why");
  }

  // ── 7. A pause during a turn ───────────────────────────────────────────
  {
    const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
    type Jobs = Awaited<ReturnType<typeof claimCampaignJobs>>;
    /** A turn with one contact of campaign 1, and `between` during it. */
    const turn = async (between: () => Promise<unknown>) => {
      await kit.wipe();
      await kit.plant(ONE, mock(1, "running", 1));
      await kit.plant(ONE, mock(2, "running"));
      const [c] = (await db.execute(sql`UPDATE campaign_contacts SET status = 'claimed', attempts = 1, claimed_at = now() RETURNING id, phone_number`)) as unknown as { id: string; phone_number: string }[];
      const job = { contactId: c.id, campaignId: id(1), userId: ONE, campaignUserId: ONE, phoneNumber: c.phone_number, contactName: "", vars: {}, attempts: 1, site: "leads", fromNumber: "", objective: "", goalPreset: "custom" };
      let dials = 0;
      const claim = async () => {
        await between();
        return [job] as unknown as Jobs;
      };
      await dispatchDueJobs(1, "start", { env: { CAMPAIGN_DISPATCH: "on" }, claim, dial: async () => void dials++ } as unknown as Parameters<typeof dispatchDueJobs>[2], { campaignId: id(1) });
      const [now] = (await db.execute(sql`SELECT status, attempts, claimed_at, next_attempt_at FROM campaign_contacts`)) as unknown as Row[];
      return { dials, now };
    };
    const WAITS = { dials: 0, now: { status: "queued", attempts: 0, claimed_at: null, next_attempt_at: null } };
    const placed = await turn(async () => {});
    assert.deepEqual([placed.dials, placed.now.status], [1, "calling"], "without a pause");
    for (const n of [1, 2]) {
      assert.deepEqual(await turn(async () => assert.equal((await act(id(n), ADMIN, "pause")).status, 200)), WAITS, `the pause is on ${n}`);
      assert.deepEqual(await inApp(1), ["paused", n === 1 ? "paused_by_tamara" : "another_paused_by_tamara"]);
    }
    console.log("ok: an admin's pause during a turn: the contact waits");

    // Paused by a turn, for its agent: its owner reads why, while it is so.
    for (const [spoil, because, logged] of [
      [() => kit.setAgent(ONE, null), "agent_missing", "no_app_agent"],
      [() => kit.outdate(ONE), "agent_outdated", "agent_not_up_to_date"],
    ] as const) {
      await db.execute(sql`DELETE FROM events`);
      assert.deepEqual(await turn(spoil), WAITS, because);
      assert.equal((await stored(1)).status, "paused");
      const [event] = await db.execute(sql`SELECT metadata FROM events WHERE event = 'campaign_pause'`);
      assert.deepEqual(event.metadata, { campaignId: id(1), action: "pause", status: "paused", reason: logged });
      const listed = (await call("GET", "campaigns?limit=5", ONE)).json.items as Row[];
      assert.deepEqual([await inApp(1), listed.find((c) => c.id === id(1))!.pausedBecause], [["paused", because], because]);
      assert.deepEqual(await inApp(2), ["running", null], "the other one still runs");
      await kit.setAgent(ONE, {});
      assert.deepEqual(await inApp(1), ["paused", null]);
    }
    console.log("ok: paused by a turn, for its agent: the app's answers say why");
  }

  // ── 8. A test call: the app's campaign is said first ───────────────────
  {
    await kit.wipe();
    await kit.plant(ONE, mock(1, "paused"));
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status) VALUES (${id(2)}, ${ONE}, 'Unmarked', 'paused')`);
    const test = (cid: string, phoneNumber: string) => ask(testCall, "POST", cid, ONE, { phoneNumber });
    assert.deepEqual([await test(id(1), "x"), await test(id(2), "x"), await test("not-an-id", "x")], [MANAGED, { status: 400, json: { error: "invalid_phone" } }, { status: 400, json: { error: "invalid_phone" } }]);
    assert.deepEqual(await test(id(1), "+33199000009"), MANAGED);
    assert.deepEqual([(await ask(testCall, "POST", id(2), ONE)).status, await ask(testCall, "POST", id(1), ONE)], [400, MANAGED], "no body");
    // Each reason the account itself is refused for: the campaign beside gets it, the app's never does.
    const SALES = JSON.stringify({ base: "sales", addons: [] });
    const account = async (over: { status?: string; paidDaysAgo?: number; products?: string; trialDays?: number }) => {
      await db.execute(sql`UPDATE users SET subscription_status = ${over.status ?? "trialing"}, products = ${over.products ?? null}::jsonb,
        paid_until = now() - make_interval(days => ${over.paidDaysAgo ?? null}::int) WHERE id = ${ONE}`);
      await db.execute(sql`UPDATE account_product_trials SET ends_at = now() + make_interval(days => ${over.trialDays ?? 5}::int) WHERE user_id = ${ONE}`);
    };
    for (const [error, over, viewers] of [
      ["plan_feature_required", { trialDays: 0 }, [ONE]], // an admin has no plan to hold
      ["sales_trial_ended", { trialDays: 0, products: SALES }, [ONE, ADMIN]],
      ["subscription_expired", { status: "expired", paidDaysAgo: 4, products: SALES }, [ONE, ADMIN]],
    ] as const) {
      await account(over);
      const before = await everything();
      for (const viewer of viewers) {
        const refused = (cid: string) => ask(testCall, "POST", cid, viewer, { phoneNumber: "+33199000009" });
        const beside = await refused(id(2));
        assert.deepEqual([beside.status, beside.json.error], [403, error]);
        assert.deepEqual(await refused(id(1)), MANAGED, error);
      }
      assert.equal(await everything(), before, error);
    }
    await account({});
    console.log("ok: a test call on one of the app's campaigns is refused as such, whatever else holds");
  }

  // ── 9. Resuming ────────────────────────────────────────────────────────
  {
    for (const kept of [
      { pausedBecause: "call_text_wrong", wrongTexts: ["x"] },
      { pausedBecause: "account_stopped", wrongTexts: ["x"] },
      { pausedBecause: "call_text_wrong", wrongTexts: ["x"], brake: { by: ADMIN, at: "2026-11-03T09:00:00.000Z" } },
    ]) {
      await kit.wipe();
      await kit.plant(ONE, mock(1, "paused"), { window: kept });
      const before = await everything();
      assert.deepEqual(await call("POST", `campaigns/${id(1)}/state`, ONE, { action: "resume" }), { status: 409, json: { error: "activation_needed" } });
      assert.equal(await everything(), before);
    }
    console.log("ok: resuming is not open");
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

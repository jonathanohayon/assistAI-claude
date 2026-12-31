// The dashboard's campaign routes, for campaigns made in the dashboard: each
// answer in full, status and body, for an account of each site, asked by its
// owner and by an admin acting for it. The routes also know the campaigns of
// the call-centres app (scripts/tests/call-centres-brake-db.test.ts): nothing
// here may change with them.
// Plain `npm test` skips it. Run it with:  bash scripts/campaign-shared-routes-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";

const url = process.env.CAMPAIGN_SHARED_ROUTES_DB_URL;
if (!url) {
  console.log("skip: campaign shared routes DB part (no CAMPAIGN_SHARED_ROUTES_DB_URL — see scripts/campaign-shared-routes-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
type Row = Record<string, unknown>;
const ambient = (globalThis as unknown as { __ccAmbient?: { session: { user: { id: string } } | null } }).__ccAmbient!;
if (!ambient) throw new Error("module hooks missing: run through scripts/campaign-shared-routes-db.sh");
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;
Object.assign(process.env, { DATABASE_URL: url, AUTH_SECRET: "db-test-secret-not-a-real-one", SITES_LIVE: "leads" });

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const [RECEPTION, LEADS, ADMIN, VOX] = [0xb01, 0xb02, 0xb03, 0xb04].map(id);
const WINDOW = { timezone: "Europe/Paris", days: [1, 2, 3], startHour: 9, endHour: 17, respectDnc: true };
const NUMBER = "+33199000000";

async function main() {
  const { NextRequest } = await import("next/server");
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  type Handler = (req: InstanceType<typeof NextRequest>, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  const list = (await import("../../app/api/dashboard/campaigns/route")) as unknown as Record<string, Handler>;
  const one = (await import("../../app/api/dashboard/campaigns/[id]/route")) as unknown as Record<string, Handler>;
  const status = (await import("../../app/api/dashboard/campaigns/[id]/status/route")) as unknown as Record<string, Handler>;
  const live = (await import("../../app/api/dashboard/campaigns/[id]/live/route")) as unknown as Record<string, Handler>;
  const contacts = (await import("../../app/api/dashboard/campaigns/[id]/contacts/route")) as unknown as Record<string, Handler>;
  const importing = (await import("../../app/api/dashboard/campaigns/[id]/import/route")) as unknown as Record<string, Handler>;
  const testCall = (await import("../../app/api/dashboard/campaigns/[id]/test-call/route")) as unknown as Record<string, Handler>;

  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale, subscription_plan, subscription_status) VALUES
    (${RECEPTION}, 'one@example.com', 'x', 'user', true, 'reception', 'he', 'premium', 'active'),
    (${LEADS}, 'two@example.com', 'x', 'user', true, 'leads', 'fr', 'premium', 'active'),
    (${VOX}, 'three@example.com', 'x', 'user', true, 'vox', 'fr', 'premium', 'active'),
    (${ADMIN}, 'admin@example.com', 'x', 'admin', true, 'reception', 'fr', 'premium', 'active')`);
  // What lets the leads account use campaigns; no reception account can today, but for an admin.
  await db.execute(sql`INSERT INTO account_product_trials (user_id, product, started_at, ends_at, minutes_included) VALUES (${LEADS}, 'sales', now() - interval '1 day', now() + interval '5 days', 30)`);

  let viewer = ADMIN;
  let account = RECEPTION;
  const ask = async (route: Record<string, Handler>, method: string, cid: string, body?: unknown, headers: Record<string, string> = {}) => {
    ambient.session = { user: { id: viewer } };
    const target = new URL("https://app.example.com/x");
    if (viewer !== account) target.searchParams.set("asUserId", account);
    const res = await route[method](
      new NextRequest(target, { method, headers, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) }),
      { params: Promise.resolve({ id: cid }) },
    );
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : {}) as Row };
  };
  /** A campaign as every answer spells it: its row's columns, one by one, and nothing else. */
  const expected = async (cid: string) => {
    const [c] = await db.execute(sql`SELECT * FROM campaigns WHERE id = ${cid}`);
    const date = (v: unknown) => (v === null ? null : new Date(String(v)).toISOString());
    return {
      id: c.id, userId: c.user_id, name: c.name, agentId: c.agent_id, goalPreset: c.goal_preset, objective: c.objective, successCriteria: c.success_criteria, status: c.status,
      fromNumber: c.from_number, extractionSchema: c.extraction_schema, concurrency: c.concurrency, retryRules: c.retry_rules, callWindow: c.call_window,
      createdAt: date(c.created_at), updatedAt: date(c.updated_at), startedAt: date(c.started_at), completedAt: date(c.completed_at),
    };
  };
  const STATS = { total: 1, queued: 1, inFlight: 0, done: 0, connected: 0 };

  let n = 0;
  for (const [site, uid] of [["reception", RECEPTION], ["leads", LEADS], ["vox", VOX]] as const) {
    for (const who of [ADMIN, uid]) {
      [account, viewer] = [uid, who];
      await db.execute(sql`DELETE FROM campaigns`);
      const [cid, other] = [id(0x100 + ++n), id(0x200 + n)];
      for (const [c, state] of [[cid, "draft"], [other, "running"]]) {
        await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, call_window, created_at) VALUES (${c}, ${uid}, 'Mock', ${state}, ${JSON.stringify(WINDOW)}::jsonb, '2026-11-02T10:00:00Z')`);
      }
      await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number) VALUES (${cid}, ${uid}, ${NUMBER})`);
      const say = `${site}, ${who === ADMIN ? "an admin" : "its owner"}`;

      // Read.
      const all = await ask(list, "GET", "");
      assert.deepEqual(Object.keys(all.json), ["campaigns", "dispatchMode"], say);
      assert.deepEqual((all.json.campaigns as Row[]).find((c) => c.id === cid), { ...(await expected(cid)), stats: { ...STATS, conversion: 0 } }, say);
      const read = await ask(one, "GET", cid);
      assert.deepEqual([read.status, Object.keys(read.json), read.json.campaign, read.json.agent, read.json.counts], [200, ["campaign", "agent", "contacts", "calls", "counts"], await expected(cid), null, STATS], say);
      if (who === ADMIN) {
        const seen = await ask(live, "GET", cid);
        assert.deepEqual(Object.keys(seen.json.campaign as Row), ["id", "name", "status", "concurrency", "fromNumber", "startedAt", "callWindow", "inCallWindow"]);
        assert.deepEqual((seen.json.campaign as Row).callWindow, WINDOW);
      } else assert.equal((await ask(live, "GET", cid)).status, 403);

      if (site !== "leads" && who !== ADMIN) {
        const before = await expected(cid);
        const closed = site === "vox" ? { status: 404, json: {} } : { status: 403, json: { error: "plan_feature_required", feature: "outbound_campaigns" } };
        for (const [route, method, body] of [[one, "PATCH", { name: "x" }], [one, "DELETE", undefined], [status, "POST", { action: "pause" }], [status, "POST", { action: "lift" }], [contacts, "POST", {}], [importing, "POST", {}], [testCall, "POST", {}]] as const) {
          assert.deepEqual(await ask(route, method, cid, body), closed, say);
        }
        assert.deepEqual(await expected(cid), before);
        console.log(`ok: ${say}`);
        continue;
      }

      // Change.
      const edited = await ask(one, "PATCH", cid, { name: "Autre", callWindow: { ...WINDOW, startHour: 10, app: "call-centres" } });
      assert.deepEqual(edited, { status: 200, json: { campaign: await expected(cid) } }, say);
      assert.deepEqual([(edited.json.campaign as Row).name, (edited.json.campaign as Row).callWindow], ["Autre", { ...WINDOW, startHour: 10 }], "and no key of its own is taken from a browser");
      assert.deepEqual(await ask(contacts, "POST", cid, { contacts: [{ phoneNumber: NUMBER }, { phoneNumber: "+33199000001" }, { phoneNumber: "x" }] }).then((a) => [a.status, a.json.inserted, a.json.duplicates, (a.json.rejected as unknown[]).length]), [200, 1, 1, 1], say);
      assert.deepEqual(await ask(contacts, "POST", cid, { contacts: [] }), { status: 400, json: { error: "no_contacts" } });
      const form = new FormData();
      form.set("file", new File(["phone,name\n+33199000002,Mock\n"], "a.csv", { type: "text/csv" }));
      const sent = new Response(form);
      ambient.session = { user: { id: viewer } };
      const target = new URL(`https://app.example.com/x${viewer === account ? "" : `?asUserId=${account}`}`);
      const parsed = await importing.POST(new NextRequest(target, { method: "POST", headers: { "content-type": sent.headers.get("content-type")! }, body: await sent.arrayBuffer() }), { params: Promise.resolve({ id: cid }) });
      assert.deepEqual([parsed.status, ((await parsed.json()) as Row).headers], [200, ["phone", "name"]], say);
      assert.deepEqual(await ask(testCall, "POST", cid, { phoneNumber: NUMBER }), { status: 409, json: { error: "no_caller_id" } }, say);

      // Its states. The other running one is never touched.
      const act = (action: unknown, c = cid) => ask(status, "POST", c, { action });
      const refusedAction = { status: 400, json: { error: "invalid_action" } };
      for (const action of ["lift", "brake", "", undefined]) assert.deepEqual(await act(action), refusedAction, `${say}: ${action}`);
      for (const c of [id(0xfff), "not-an-id"]) assert.deepEqual(await act("lift", c), refusedAction);
      assert.deepEqual(await act("pause", id(0xfff)), { status: 404, json: { error: "not_found" } });
      assert.deepEqual(await act("pause"), { status: 409, json: { error: "invalid_transition", from: "draft", action: "pause" } });
      const started = await act("start");
      assert.deepEqual(started, { status: 200, json: { campaign: await expected(cid), dispatch: { claimed: 0, dialed: 0, failed: 0 }, dispatchMode: "off" } }, say);
      for (const [action, to] of [["pause", "paused"], ["complete", "completed"], ["archive", "archived"]] as const) {
        assert.deepEqual(await act(action), { status: 200, json: { campaign: await expected(cid) } }, `${say}: ${action}`);
        assert.equal((await expected(cid)).status, to);
        assert.deepEqual((await expected(cid)).callWindow, { ...WINDOW, startHour: 10 }, "a pause writes no more than the state");
        if (action === "pause") assert.deepEqual(await act("pause"), { status: 409, json: { error: "invalid_transition", from: "paused", action: "pause" } }, "an admin's pause is any pause");
      }
      assert.equal((await expected(other)).status, "running");
      assert.deepEqual(await ask(one, "DELETE", cid), { status: 200, json: { ok: true } }, say);
      for (const [route, method] of [[one, "GET"], [one, "PATCH"], [one, "DELETE"], [contacts, "POST"], [importing, "POST"]] as const) {
        assert.deepEqual(await ask(route, method, cid, method === "GET" ? undefined : {}), { status: 404, json: { error: "not_found" } }, say);
      }
      console.log(`ok: ${say}`);
    }
  }
  console.log("ALL CAMPAIGN SHARED ROUTES DB TESTS PASSED");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

// SITE11 against a THROWAWAY Postgres, through the REAL handlers: EXISTING
// reception accounts when vox / leads goes live.
//   R1 = a reception tenant that owns Connect, with a LIVE connector on its
//        number B (and the account-level agent ON), and a RUNNING campaign;
//   R2 = a reception tenant with ZERO connector rows and the legacy
//        account-level agent ON (the derived "legacy" card);
//   R3 = the same with the legacy agent OFF (the "OFF legacy card");
//   ADMIN = an admin (reception) account.
//   1. the call path: the session-config payload (buildInboundConfig, what
//      /api/agent/session-config serves) on every number and the web, for
//      every account, is BYTE-IDENTICAL with SITES_LIVE unset, "vox", "leads"
//      and "vox,leads" (the connector still answers on B, the legacy agents
//      still answer, R3 still has none);
//   2. the dispatcher: one tick of R1's running campaign (CAMPAIGN_DISPATCH
//      on, the dial injected) dials the SAME contacts with the SAME options
//      and leaves the same campaign_contacts in all 4 combinations;
//   3. vox + leads live, the dashboard routes: R1's connector is listed and
//      still editable (PATCH 200), canAdd says wrong_site, a NEW connector
//      → 409 wrong_site (nothing written, before any URL check);
//      R2 / R3: no legacy card, GET / PATCH / test "legacy" → 404, the
//      account-level agent's PUT /api/dashboard/tools clientAgent and its
//      test → 409 wrong_site (nothing written), other tools still save; the
//      tools GET hides the agent row but computes the SAME capabilities;
//      a new campaign for R1 (admin ?asUserId) → 409 wrong_site, nothing
//      written, while the admin's own account still creates one; R1's running
//      campaign can still be paused and started; the Connect trial → 409
//      wrong_site; the menus (R1 keeps its owned Connect tile, R2 loses it);
//   4. nothing was deleted or disabled: agent_configs (the stored legacy
//      settings), connectors, campaigns, phone_numbers, users identical to
//      before the live phase, except the writes the test made on purpose
//      (R1's PATCHed connector name, the campaign status round trip, the
//      admin's own campaign, R2's contacts tool).
//   5. (VP) R2 switches its legacy agent OFF once vox is live → 200, only the
//      switch written, its number then serves no clientAgent; ON again → 409;
//   6. (VP) an order holding a Connect add-on, paid once vox is live, still
//      activates (activation never re-asks the grant rule);
//   7. (VP) a Google sign-up through door=connect / door=sales on reception
//      once vox / leads is live → that site's sign-up URL, no account;
//   also: an admin's ?asUserId on R1 is refused new connectors, new outbound
//   agents and new campaigns like the tenant; R1's outbound agent stays
//   editable; the admin's own account keeps creating.
// SITE_HOSTS lists every site for the whole run (rule 9).
// Test data the suite PROVOKES (declared): a payment_orders row inserted by SQL (section 6); every row is seeded by SQL (mock
// accounts, numbers, a sealed mock secret, a campaign widened to 0-24 UTC);
// campaign_contacts / campaign_calls / the tick are reset by SQL between the
// dispatcher runs.
// The session (@/auth), the dial and the plan features are module doubles
// (fixtures/campaigns-plan-gate/hooks.mjs); the dispatcher also gets an
// injected dialer. No DNS, no Twilio / LiveKit / HYP / e-mail.
// Plain `npm test` skips it. Run it with:  bash scripts/site11-reception-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com, +1555).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const url = process.env.SITE11_DB_TEST_URL;
if (!url) {
  console.log("skip: SITE11 reception DB part (no SITE11_DB_TEST_URL — see scripts/site11-reception-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /HYP|^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|SITE_HOSTS|SITES_LIVE|CAMPAIGN_DISPATCH|TAMARAVOX/i.test(k))) {
  throw new Error("refusing to run with provider env set (the suite sets its own mock values)");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/site11-reception-db.sh");
process.env.DATABASE_URL = url;
// VP 17/12: one trial per e-mail fails CLOSED without TRIAL_EMAIL_KEY (a
// verified account's trial is DEFERRED). A run-time key keeps this suite's
// sign-ups on today's fresh trial (no trial_history row exists here).
// Random, never printed.
process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");
process.env.INTERNAL_SECRET = "site11-mock-internal-secret";
process.env.CLIENT_AGENT = "all"; // prod's value
process.env.CONNECTORS_WRITE = "on";
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64"); // a mock key
process.env.SECRETS_KEY_ID = "mock7";
// Every site has a host (rule 9: a live site without one is not live). Mock hosts.
const HOSTS = "reception=aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
process.env.SITE_HOSTS = HOSTS;

type G = {
  __campgateSession?: { user: { id: string; email?: string } } | null;
  __campgateDials?: Array<Record<string, unknown>>;
};
const g = globalThis as G;
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0x11a0);
const R1 = id(0x11a1);
const R2 = id(0x11a2);
const R3 = id(0x11a3);
const CAMPAIGN = id(0x11c1);
const AGENT = id(0x11e1);
const CONTACTS = [id(0x11d1), id(0x11d2), id(0x11d3)];
const PA = "+15550011101";
const PB = "+15550011102";
const PC = "+15550011103";
const PD = "+15550011104";
const COMBOS = [undefined, "vox", "leads", "vox,leads"] as const;
const B = "http://localhost";

const tools = (enabled: boolean, secret: string | null) => ({
  version: 1,
  booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
  contacts: { enabled: true },
  transfer: { enabled: false, when: "always" },
  orders: { enabled: false, ask: "" },
  clientAgent: { enabled, url: "https://account.example.com/hook", mode: "lead", secret },
});

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { buildInboundConfig, DRY_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const { sealSecret } = await import("../../lib/crypto/secret-box");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const { DISPATCH_TICK_KEY } = await import("../../lib/campaigns/live");
  const connectorsRoute = await import("../../app/api/dashboard/connectors/route");
  const connectorRoute = await import("../../app/api/dashboard/connectors/[id]/route");
  const connectorTest = await import("../../app/api/dashboard/connectors/[id]/test/route");
  const toolsRoute = await import("../../app/api/dashboard/tools/route");
  const toolsTest = await import("../../app/api/dashboard/tools/client-agent/test/route");
  const campaignsRoute = await import("../../app/api/dashboard/campaigns/route");
  const statusRoute = await import("../../app/api/dashboard/campaigns/[id]/status/route");
  const trialRoute = await import("../../app/api/dashboard/products/trial/route");
  const outboundAgentsRoute = await import("../../app/api/dashboard/outbound-agents/route");
  const outboundAgentRoute = await import("../../app/api/dashboard/outbound-agents/[id]/route");
  const { loadProductPage, accountProductNav, productPageMoved } = await import("../../lib/product-gates");
  const { navBlocks } = await import("../../lib/dashboard-nav");

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };
  const md5 = async (table: string) =>
    String((await rows(sql.raw(`select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as h from "${table}" x`)))[0].h);
  const allTables = async () => {
    const names = (await rows(sql`select tablename from pg_tables where schemaname = 'public' order by 1`)).map((r) => String(r.tablename));
    const out: Record<string, string> = {};
    for (const n of names) out[n] = await md5(n);
    return out;
  };
  const changed = (a: Record<string, string>, b: Record<string, string>) => Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k]);
  const setLive = (v: string | undefined) => {
    if (v === undefined) delete process.env.SITES_LIVE;
    else process.env.SITES_LIVE = v;
  };
  const as = (userId: string | null) => {
    g.__campgateSession = userId ? { user: { id: userId } } : null;
  };
  const req = (path: string, method = "GET", body?: unknown) =>
    new NextRequest(`${B}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
  const ctx = (v: string) => ({ params: Promise.resolve({ id: v }) });

  // ── Seed ────────────────────────────────────────────────────────────────
  await db.execute(sql`DELETE FROM users WHERE id IN (${ADMIN}, ${R1}, ${R2}, ${R3})`);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, display_name, role, subscription_plan, subscription_status, products, email_verified) VALUES
    (${ADMIN}, 'admin@site11.example.com', 'x', 'Mock Admin', 'admin', 'premium', 'active', NULL, true),
    (${R1}, 'r1@site11.example.com', 'x', 'Mock R1', 'user', 'premium', 'active', ${JSON.stringify({ base: "reception", addons: ["connect"] })}::jsonb, true),
    (${R2}, 'r2@site11.example.com', 'x', 'Mock R2', 'user', 'global', 'active', NULL, true),
    (${R3}, 'r3@site11.example.com', 'x', 'Mock R3', 'user', 'global', 'active', NULL, true)`);
  const accountSecret = sealSecret("mock-account-secret");
  for (const [u, t] of [
    [R1, tools(true, accountSecret)],
    [R2, tools(true, accountSecret)],
    [R3, tools(false, null)],
    [ADMIN, tools(false, null)],
  ] as const) {
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, tools_config)
      VALUES (${u}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'en', ${JSON.stringify(t)}::jsonb)`);
  }
  await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${R1}, ${PA}), (${R1}, ${PB}), (${R2}, ${PC}), (${R3}, ${PD})`);
  const [{ id: PB_ID }] = await rows(sql`SELECT id FROM phone_numbers WHERE phone_number = ${PB}`);
  const [{ id: K }] = await rows(sql`INSERT INTO connectors (user_id, name, url, mode, secret, phone_number_id, enabled)
    VALUES (${R1}, 'Mock Bot', 'https://bot.example.com/hook', 'voice', ${sealSecret("mock-connector-secret")}, ${PB_ID}, true) RETURNING id`);
  await db.execute(sql`INSERT INTO outbound_agents (id, user_id, name) VALUES (${AGENT}, ${R1}, 'Mock Agent')`);
  const open = JSON.stringify({ timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 });
  await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, from_number, concurrency, call_window)
    VALUES (${CAMPAIGN}, ${R1}, 'Mock Running Campaign', 'running', '', 3, ${open}::jsonb)`);
  const resetDispatch = async () => {
    await db.execute(sql`DELETE FROM campaign_calls WHERE campaign_id = ${CAMPAIGN}`);
    await db.execute(sql`DELETE FROM campaign_contacts WHERE campaign_id = ${CAMPAIGN}`);
    await db.execute(sql`DELETE FROM app_settings WHERE key = ${DISPATCH_TICK_KEY}`);
    await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, contact_name) VALUES
      (${CONTACTS[0]}, ${CAMPAIGN}, ${R1}, '+15550019001', 'Mock Alice'),
      (${CONTACTS[1]}, ${CAMPAIGN}, ${R1}, '+15550019002', 'Mock Bob'),
      (${CONTACTS[2]}, ${CAMPAIGN}, ${R1}, '+15550019003', 'Mock Carol')`);
  };

  // ── 1. The call path: session-config byte-identical in all 4 combinations ──
  const fx = {
    ...DRY_INBOUND_EFFECTS,
    logEvent: (async () => {}) as unknown as typeof DRY_INBOUND_EFFECTS.logEvent,
    alertAdmins: async () => true,
    urlCheck: { resolver: async () => [{ address: "93.184.216.34", family: 4 as const }] },
  };
  const payload = async (q: Record<string, string>) => {
    const res = await buildInboundConfig(new URLSearchParams(q), fx);
    assert.equal(res.status, 200, `session-config ${JSON.stringify(q)}`);
    await new Promise((r) => setImmediate(r));
    // The route token carries iat (seconds): normalised; everything else byte for byte.
    return (await res.text()).replace(/"connectorRoute":"[^"]+"/g, '"connectorRoute":"*"');
  };
  const CASES: Record<string, string>[] = [{ phone: PA }, { phone: PB }, { userId: R1 }, { phone: PC }, { userId: R2 }, { phone: PD }, { userId: R3 }];
  const snapshot = async () => {
    const out: string[] = [];
    for (const c of CASES) out.push(await payload(c));
    return out;
  };
  setLive(undefined);
  const base = await snapshot();
  assert.deepEqual(JSON.parse(base[1]).clientAgent, { url: "https://bot.example.com/hook", secret: "mock-connector-secret", mode: "voice" }, "R1's connector answers on B");
  assert.ok(!("clientAgent" in JSON.parse(base[0])), "R1's other number: reception (it has a connector row)");
  assert.deepEqual(JSON.parse(base[3]).clientAgent, { url: "https://account.example.com/hook", secret: "mock-account-secret", mode: "lead" }, "R2's legacy agent answers");
  assert.ok(!("clientAgent" in JSON.parse(base[5])), "R3's legacy agent is OFF");
  for (const live of COMBOS.slice(1)) {
    setLive(live);
    const now = await snapshot();
    for (let i = 0; i < CASES.length; i++) assert.equal(now[i], base[i], `SITES_LIVE=${live}: session-config ${JSON.stringify(CASES[i])} byte-identical`);
  }
  console.log(`ok: 1. session-config: ${CASES.length} payloads (R1's connector, R2's legacy ON, R3's OFF) byte-identical with SITES_LIVE unset / vox / leads / vox,leads`);

  // ── 2. The dispatcher: the same dial in all 4 combinations ────────────
  const tick = async () => {
    await resetDispatch();
    const dials: Record<string, unknown>[] = [];
    const r = await dispatchDueJobs(10, "cron", {
      env: { CAMPAIGN_DISPATCH: "on" },
      dial: (async (o: Record<string, unknown>) => {
        dials.push({ ...o });
        return { roomName: String(o.roomName), participantId: "PA_mock" };
      }) as never,
    });
    const contacts = await rows(sql`SELECT id, phone_number, status, attempts FROM campaign_contacts WHERE campaign_id = ${CAMPAIGN} ORDER BY id`);
    // A room name is unique per dial: normalised, every other option byte for byte.
    const norm = dials.map((d) => JSON.stringify({ ...d, roomName: typeof d.roomName === "string" ? "*" : d.roomName })).sort();
    return { result: JSON.stringify(r), dials: norm, contacts: JSON.stringify(contacts) };
  };
  setLive(undefined);
  const dial0 = await tick();
  assert.equal(dial0.dials.length, 3, "today: the running campaign dials its 3 contacts");
  for (const live of COMBOS.slice(1)) {
    setLive(live);
    const d = await tick();
    assert.deepEqual(d, dial0, `SITES_LIVE=${live}: the dispatcher's tick, dials and contacts byte-identical`);
  }
  assert.equal((g.__campgateDials ?? []).length, 0, "the dial module itself never reached (injected dialer)");
  console.log(`ok: 2. dispatcher: R1's running campaign dials the same ${dial0.dials.length} contacts with the same options in all 4 combinations`);

  // ── 3. vox + leads live: what the existing accounts see ───────────────
  setLive(undefined);
  as(R2);
  const legacyGetBefore = await connectorRoute.GET(req("/api/dashboard/connectors/legacy"), ctx("legacy"));
  assert.equal(legacyGetBefore.status, 200, "unset: R2's legacy card exists");
  const listBefore = (await (await connectorsRoute.GET(req("/api/dashboard/connectors"))).json()) as { connectors: { id: string }[] };
  assert.deepEqual(listBefore.connectors.map((c) => c.id), ["legacy"], "unset: R2 lists its legacy card");
  as(R3);
  const offList = (await (await connectorsRoute.GET(req("/api/dashboard/connectors"))).json()) as { connectors: { id: string; enabled: boolean }[] };
  assert.deepEqual(offList.connectors.map((c) => [c.id, c.enabled]), [["legacy", false]], "unset: R3 lists its OFF legacy card");
  as(R2);
  const toolsBefore = (await (await toolsRoute.GET(req("/api/dashboard/tools"))).json()) as Record<string, unknown>;
  assert.deepEqual(toolsBefore.clientAgentTool, { visible: true }, "unset: the account-level agent row shows");

  setLive("vox,leads");
  const frozen = await allTables();

  // R1: its connector listed and editable; no new one.
  as(R1);
  const r1List = (await (await connectorsRoute.GET(req("/api/dashboard/connectors"))).json()) as { connectors: { id: string }[]; canAdd: unknown };
  assert.deepEqual(r1List.connectors.map((c) => c.id), [K], "live: R1 still lists its connector");
  assert.equal((r1List.canAdd as { ok: boolean; reason?: string }).reason, "wrong_site", "live: canAdd says wrong_site");
  const before = await allTables();
  const create = await connectorsRoute.POST(req("/api/dashboard/connectors", "POST", { name: "Mock New", url: "https://new.example.com/hook", mode: "voice", phoneNumberId: null }));
  assert.equal(create.status, 409);
  assert.deepEqual(await create.json(), { error: "wrong_site" }, "live: a NEW connector on reception → wrong_site");
  assert.deepEqual(changed(before, await allTables()), [], "the refusal wrote nothing");
  const patch = await connectorRoute.PATCH(req(`/api/dashboard/connectors/${K}`, "PATCH", { name: "Mock Bot renamed" }), ctx(String(K)));
  assert.equal(patch.status, 200, "live: R1's existing connector is still editable");
  const detail = await connectorRoute.GET(req(`/api/dashboard/connectors/${K}`), ctx(String(K)));
  assert.equal(detail.status, 200, "live: R1's connector detail");

  // R2 / R3: the legacy card and its routes are gone; the stored settings are kept.
  for (const [who, label] of [
    [R2, "R2 (legacy ON)"],
    [R3, "R3 (legacy OFF)"],
  ] as const) {
    as(who);
    const list = (await (await connectorsRoute.GET(req("/api/dashboard/connectors"))).json()) as { connectors: unknown[]; canAdd: { reason?: string } };
    assert.deepEqual(list.connectors, [], `live ${label}: no legacy card`);
    assert.equal(list.canAdd.reason, "wrong_site", `live ${label}: no add`);
    const t0 = await allTables();
    assert.equal((await connectorRoute.GET(req("/api/dashboard/connectors/legacy"), ctx("legacy"))).status, 404, `live ${label}: GET legacy 404`);
    const p = await connectorRoute.PATCH(req("/api/dashboard/connectors/legacy", "PATCH", { name: "x", acknowledgeLegacyConversion: true }), ctx("legacy"));
    assert.equal(p.status, 404, `live ${label}: PATCH legacy 404`);
    assert.deepEqual(await p.json(), { error: "not_found" });
    assert.equal((await connectorTest.POST(req("/api/dashboard/connectors/legacy/test", "POST", {}), ctx("legacy"))).status, 404, `live ${label}: test legacy 404`);
    // Anything but a switch-off is refused: on, url, mode, secret, or off WITH another field.
    for (const ca of [{ enabled: true }, { url: "https://other.example.com/hook" }, { mode: "voice" }, { secret: "mock-new" }, { enabled: false, url: "https://other.example.com/hook" }]) {
      const put = await toolsRoute.PUT(req("/api/dashboard/tools", "PUT", { tools: { clientAgent: ca } }));
      assert.equal(put.status, 409, `live ${label}: the account-level agent's PUT ${JSON.stringify(ca)} → 409`);
      assert.deepEqual(await put.json(), { error: "wrong_site", fields: ["clientAgent"] });
    }
    const tt = await toolsTest.POST(req("/api/dashboard/tools/client-agent/test", "POST", {}));
    assert.equal(tt.status, 409, `live ${label}: the account-level agent's test → 409`);
    assert.deepEqual(changed(t0, await allTables()), [], `live ${label}: every refusal wrote nothing`);
  }
  as(R2);
  const toolsLive = (await (await toolsRoute.GET(req("/api/dashboard/tools"))).json()) as Record<string, unknown>;
  assert.deepEqual(toolsLive.clientAgentTool, { visible: true, offOnly: true }, "live: R2's agent is ON: its row shows, to switch it OFF only");
  as(R3);
  const toolsR3 = (await (await toolsRoute.GET(req("/api/dashboard/tools"))).json()) as Record<string, unknown>;
  assert.deepEqual(toolsR3.clientAgentTool, { visible: false }, "live: R3's agent is OFF: no row");
  as(R2);
  assert.deepEqual(toolsLive.capabilities, toolsBefore.capabilities, "live: the capabilities (the call's computation) are unchanged");
  assert.deepEqual(toolsLive.tools, toolsBefore.tools, "live: the stored tools read the same");
  const contactsPut = await toolsRoute.PUT(req("/api/dashboard/tools", "PUT", { tools: { contacts: { enabled: false } } }));
  assert.equal(contactsPut.status, 200, "live: another tool still saves");
  // The Connect trial: refused for a reception account.
  const trial = await trialRoute.POST(req("/api/dashboard/products/trial", "POST", { product: "connect" }));
  assert.equal(trial.status, 409);
  assert.deepEqual(await trial.json(), { error: "wrong_site" }, "live: the Connect trial → wrong_site");
  // The menus: R1 keeps its owned Connect tile, R2 loses it; neither has sales.
  const tilesOf = async (u: string, role: string) => {
    const n = await accountProductNav(u, role, {}, "reception");
    return navBlocks("reception", n.menu, null, n.trials, "reception", n.moved)[0].items.map((i) => i.id);
  };
  assert.deepEqual(await tilesOf(R1, "user"), ["reception", "connect"], "live: R1 (owns Connect) keeps its tile; the sales tile goes");
  assert.deepEqual(await tilesOf(R2, "user"), ["reception"], "live: R2 loses the Connect and sales tiles");
  const r2Page = await loadProductPage(R2);
  assert.equal(productPageMoved(r2Page.menu, r2Page.moved, "connect"), true, "live: R2's /dashboard/agent → 404");
  const r1Page = await loadProductPage(R1);
  assert.equal(productPageMoved(r1Page.menu, r1Page.moved, "connect"), false, "live: R1's /dashboard/agent still renders (owned)");
  assert.equal(productPageMoved(r1Page.menu, r1Page.moved, "sales"), true, "live: R1's /dashboard/sales → 404 (sales is not owned by a reception tenant)");

  // Connectors via an admin's ?asUserId on R1: refused like the tenant.
  as(ADMIN);
  {
    const a0 = await allTables();
    const viaAdmin = await connectorsRoute.POST(req(`/api/dashboard/connectors?asUserId=${R1}`, "POST", { name: "Mock New", url: "https://new.example.com/hook", mode: "voice", phoneNumberId: null }));
    assert.equal(viaAdmin.status, 409, "live: admin ?asUserId on R1 → a new connector refused");
    assert.deepEqual(await viaAdmin.json(), { error: "wrong_site" });
    assert.deepEqual(changed(a0, await allTables()), [], "nothing written");
  }
  // Outbound agents: no NEW one for R1; its existing one stays editable.
  {
    const a0 = await allTables();
    const created = await outboundAgentsRoute.POST(req(`/api/dashboard/outbound-agents?asUserId=${R1}`, "POST", { name: "Mock New Agent" }));
    assert.equal(created.status, 409, "live: a NEW outbound agent on R1 → 409");
    assert.deepEqual(await created.json(), { error: "wrong_site" });
    assert.deepEqual(changed(a0, await allTables()), [], "nothing written");
    const edited = await outboundAgentRoute.PATCH(req(`/api/dashboard/outbound-agents/${AGENT}?asUserId=${R1}`, "PATCH", { name: "Mock Agent renamed" }), ctx(AGENT));
    assert.equal(edited.status, 200, "live: R1's existing outbound agent stays editable");
    const own = await outboundAgentsRoute.POST(req("/api/dashboard/outbound-agents", "POST", { name: "Mock Admin Agent" }));
    assert.ok(own.status === 200 || own.status === 201, `live: the admin's own account still creates outbound agents (${own.status})`);
  }
  // Campaigns: no new one for R1 (admin ?asUserId); the admin's own account still creates; R1's running campaign still pauses / starts.
  as(ADMIN);
  const c0 = await allTables();
  const newForR1 = await campaignsRoute.POST(req(`/api/dashboard/campaigns?asUserId=${R1}`, "POST", { name: "Mock New Campaign" }));
  assert.equal(newForR1.status, 409);
  assert.deepEqual(await newForR1.json(), { error: "wrong_site" }, "live: a NEW campaign on R1 → wrong_site");
  assert.deepEqual(changed(c0, await allTables()), [], "the refusal wrote nothing");
  const own = await campaignsRoute.POST(req("/api/dashboard/campaigns", "POST", { name: "Mock Admin Campaign" }));
  assert.equal(own.status, 201, "live: the admin's own account still creates campaigns");
  const listR1 = (await (await campaignsRoute.GET(req(`/api/dashboard/campaigns?asUserId=${R1}`))).json()) as { campaigns: { id: string; status: string }[] };
  assert.deepEqual(listR1.campaigns.map((c) => [c.id, c.status]), [[CAMPAIGN, "running"]], "live: R1's campaign is listed, still running");
  for (const action of ["pause", "start"]) {
    const s = await statusRoute.POST(req(`/api/dashboard/campaigns/${CAMPAIGN}/status?asUserId=${R1}`, "POST", { action }), ctx(CAMPAIGN));
    assert.equal(s.status, 200, `live: R1's campaign ${action}`);
  }

  // ── 4. Nothing deleted or disabled ────────────────────────────────────
  const after = await allTables();
  const diff = changed(frozen, after);
  for (const t of diff) {
    assert.ok(["connectors", "campaigns", "agent_configs", "events", "app_settings", "campaign_contacts", "outbound_agents"].includes(t), `only the deliberate writes: ${t}`);
  }
  const [conn] = await rows(sql`SELECT name, enabled, deleted_at, phone_number_id, url FROM connectors WHERE id = ${K}`);
  assert.deepEqual(conn, { name: "Mock Bot renamed", enabled: true, deleted_at: null, phone_number_id: PB_ID, url: "https://bot.example.com/hook" }, "R1's connector: only its name changed (the PATCH)");
  const cfgs = await rows(sql`SELECT user_id, tools_config FROM agent_configs WHERE user_id IN (${R1}, ${R3}) ORDER BY user_id`);
  assert.deepEqual(cfgs.map((c) => (c.tools_config as { clientAgent: unknown }).clientAgent), [tools(true, accountSecret).clientAgent, tools(false, null).clientAgent], "the stored legacy settings are kept");
  const [r2cfg] = await rows(sql`SELECT tools_config FROM agent_configs WHERE user_id = ${R2}`);
  assert.deepEqual((r2cfg.tools_config as { clientAgent: unknown }).clientAgent, tools(true, accountSecret).clientAgent, "R2's legacy agent: kept as stored");
  const [camp] = await rows(sql`SELECT status FROM campaigns WHERE id = ${CAMPAIGN}`);
  assert.equal(camp.status, "running", "R1's campaign still running");
  assert.equal(after.phone_numbers, frozen.phone_numbers, "no number touched");
  assert.equal(after.users, frozen.users, "no account touched");
  // And the call path still serves the same agents (R2's contacts tool changed on purpose: not compared).
  const final = await snapshot();
  for (const i of [0, 1, 2, 5, 6]) assert.equal(final[i], base[i], `R1 / R3 payloads unchanged after the live phase: ${JSON.stringify(CASES[i])}`);
  assert.deepEqual(JSON.parse(final[3]).clientAgent, JSON.parse(base[3]).clientAgent, "R2's legacy agent still answers");
  console.log(`ok: 3-4. vox + leads live: existing rows kept and served, creates refused (409 wrong_site, nothing written), legacy card + routes gone (404 / 409), stored settings kept; changed tables: ${diff.join(", ") || "none"}`);

  // ── 5. The legacy agent ON: a switch-OFF is always allowed (VP) ─────────
  as(R2);
  {
    const before5 = await allTables();
    const off = await toolsRoute.PUT(req("/api/dashboard/tools", "PUT", { tools: { clientAgent: { enabled: false } } }));
    assert.equal(off.status, 200, "live: R2 switches its legacy agent OFF");
    const [cfg] = await rows(sql`SELECT tools_config FROM agent_configs WHERE user_id = ${R2}`);
    assert.deepEqual((cfg.tools_config as { clientAgent: unknown }).clientAgent, { ...tools(true, accountSecret).clientAgent, enabled: false }, "only the switch changed (url, mode, secret kept)");
    // app_settings: every receptionist tools save re-writes the CRM tile toggles (today's PUT, unchanged).
    assert.deepEqual(changed(before5, await allTables()).filter((t) => t !== "events" && t !== "app_settings"), ["agent_configs"], "nothing else written");
    assert.ok(!("clientAgent" in JSON.parse(await payload({ phone: PC }))), "R2's number now serves no clientAgent");
    const again = await toolsRoute.PUT(req("/api/dashboard/tools", "PUT", { tools: { clientAgent: { enabled: true } } }));
    assert.equal(again.status, 409, "live: switching it back ON is refused");
  }
  console.log("ok: 5. live: the legacy agent switches OFF (200, only the switch written, no clientAgent served); ON again → 409");

  // ── 6. An order created before launch and paid after still activates ──
  {
    const lines = [
      { kind: "base", product: "reception", period: "monthly", amount: 10 },
      { kind: "addon", product: "connect", period: "monthly", amount: 5 },
    ];
    const [order] = await rows(sql`INSERT INTO payment_orders (user_id, plan_key, period, currency, coin, expected_amount, status, expires_at, products)
      VALUES (${R3}, 'global', 'monthly', 'EUR', '3', 15, 'pending', now() + interval '1 day', ${JSON.stringify(lines)}::jsonb) RETURNING id`);
    const { activateProductsOrder } = await import("../../lib/order-activation");
    const res = await activateProductsOrder({
      order: { id: String(order.id), userId: R3, planKey: "global", period: "monthly", currency: "EUR", expectedAmount: 15, products: lines },
      period: "monthly",
      verifyRaw: { Id: "mock-hyp-1" },
      now: new Date(),
      locale: "en",
    });
    assert.equal(res, "?paid=1", "vox live: the pre-launch order is activated");
    const [u] = await rows(sql`SELECT products FROM users WHERE id = ${R3}`);
    assert.deepEqual(u.products, { base: "reception", addons: ["connect"] }, "its Connect add-on is granted (paid before the rule applied)");
  }
  console.log("ok: 6. an order created before launch and paid after activates (Connect granted)");

  // ── 7. Google sign-up through a moved door: no account on reception ────
  {
    const { googleSignIn } = await import("../../lib/auth/google-sign-in");
    const jar = new Map<string, string>([["signup_plan", "global"], ["signup_locale", "he"], ["signup_door", "connect"]]);
    const store = { get: (n: string) => (jar.has(n) ? { value: jar.get(n)! } : undefined), delete: (n: string) => jar.delete(n) };
    const u0 = await md5("users");
    const out = await googleSignIn({ account: { provider: "google" }, profile: { email: "door-google@site11.example.com", name: "Mock" } }, store, { site: async () => "reception" });
    assert.equal(out, "https://vox.aitamara.example.com/fr/signup?door=connect", "vox live: Google door=connect → vox's sign-up, no session");
    assert.equal(await md5("users"), u0, "no account created on reception");
    jar.set("signup_plan", "global");
    jar.set("signup_locale", "en");
    jar.set("signup_door", "sales");
    assert.equal(
      await googleSignIn({ account: { provider: "google" }, profile: { email: "door-google@site11.example.com", name: "Mock" } }, store, { site: async () => "reception" }),
      "https://leads.aitamara.example.com/en/signup?door=sales",
      "leads live: Google door=sales → leads's sign-up",
    );
    assert.equal(await md5("users"), u0, "still no account");
  }
  console.log("ok: 7. Google sign-up through door=connect / door=sales once live: sent to vox / leads, no account");

  console.log("ALL SITE11 DB TESTS PASSED");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

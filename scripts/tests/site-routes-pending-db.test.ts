// The routes that left "pending" in lib/api/site-route-table.ts, against a
// THROWAWAY Postgres, through the REAL handlers:
// 1. Every route with a refused site (except the first five, which
//    scripts/tests/vox-reception-routes-db.test.ts drives): a tenant of each
//    refused site (vox and / or leads) → 404, empty body, no-store; NOTHING
//    done: every table byte-identical, no external effect recorded (dial,
//    crawl / OpenAI, Google Sheet, Twilio search / purchase). With the
//    connector switches UNSET and SET (CONNECTORS_WRITE=on,
//    CONNECTOR_NUMBERS=dry); with them UNSET the connector routes answer
//    their switch's own 404 first (connectors_write_off, as for every tenant).
// 2. The same routes for the sessions that keep today's behaviour: a reception
//    tenant, an admin on its own account, an admin acting ?asUserId= on an
//    account of the refused site (not for agent-brain / onboarding/provision,
//    which have no ?asUserId): the answer is never the guard's 404, and it is
//    the SAME answer (status + body, ids and instants masked) as with the
//    guard bypassed (fixtures/site-routes-pending/mock-site-guard.ts: the
//    route's code path before this PR).
// 3. The leads rows that became "allowed" (account PUT, api-key POST /
//    DELETE, company-sheet PUT, tools PUT): a leads tenant gets today's
//    answer (the same as with the guard bypassed) and the write happens.
// 4. A vox tenant still saves its time zone (PATCH /api/account/time-zone,
//    what the vox settings page calls instead of account PUT).
// 5. / 6. A page opened with another account: the agent writes, then the settings
//    writes (password, time zone, account deletion) → 409, nothing done.
// Test data the suite PROVOKES (declared): every account / config / number is
// seeded by SQL; products/notify and products/trial rows are DELETEd between
// the guarded and the bypassed run of the same request (a create is not
// idempotent); section 2 / 3 requests write on purpose (an admin's own
// campaign or outbound agent, a reception / leads tile, sheet, tools, account
// and API key rows), each sent twice (guard, then bypass).
// The session and every external effect are module doubles
// (fixtures/site-routes-pending/hooks.mjs); fetch is disabled. Mock data only
// (example.com, +1555). Plain `npm test` skips it. Run it with:
//   bash scripts/site-routes-pending-db.sh

import assert from "node:assert/strict";

const url = process.env.SITE_PENDING_DB_TEST_URL;
if (!url) {
  console.log("skip: site routes pending DB part (no SITE_PENDING_DB_TEST_URL — see scripts/site-routes-pending-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /HYP|^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|SITE_HOSTS|SITES_LIVE|CALL_ME|CLIENT_AGENT|CONNECTORS_WRITE|CONNECTOR_NUMBERS|CAMPAIGN_DISPATCH|AUTH_URL/i.test(k))) {
  throw new Error("refusing to run with provider env or switches set (the suite sets its own mock values)");
}
if (!(globalThis as { __sitePendingHooks?: boolean }).__sitePendingHooks) throw new Error("module hooks missing: run through scripts/site-routes-pending-db.sh");
process.env.DATABASE_URL = url;
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

type Effect = { kind: string; detail: Record<string, unknown> };
const g = globalThis as {
  __campgateSession?: { user: { id: string; email?: string } } | null;
  __sitePendingEffects?: Effect[];
  __siteGuardBypass?: boolean;
  __sitePendingBackground?: Promise<unknown>[];
};
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0x7b00);
const REC = id(0x7b01);
const VOX = id(0x7b03);
const LEADS = id(0x7b04);
const MISSING = id(0x7bff); // a campaign / agent / connector id that does not exist
const B = "http://localhost";

type Handler = (req: unknown, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
type Case = {
  path: string;
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  handler: Handler;
  body?: unknown;
  query?: string;
  params?: Record<string, string>;
  /** No ?asUserId (session-only route). */
  ownOnly?: boolean;
  /** A create that is not idempotent: undone between the guarded and the bypassed run (declared). */
  reset?: () => Promise<void>;
};

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { SITE_ROUTES } = await import("../../lib/api/site-route-table");
  const mod = async (p: string) => (await import(`../../app/api/${p}/route`)) as Record<string, Handler>;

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
  const setEnv = (k: string, v: string | undefined) => {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  };
  const as = (userId: string) => {
    g.__campgateSession = { user: { id: userId, email: `${userId}@example.com` } };
  };
  // What a route leaves running after its answer (mock-greeting-warm.ts) ends
  // here, or its late event lands in the next case's "no table changed".
  let background = 0;
  const settle = async () => {
    for (let p = g.__sitePendingBackground?.splice(0) ?? []; p.length; p = g.__sitePendingBackground?.splice(0) ?? []) {
      background += p.length;
      await Promise.allSettled(p);
    }
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };

  // ── Seed ────────────────────────────────────────────────────────────────
  await db.execute(sql`INSERT INTO users (id, email, password_hash, display_name, role, subscription_plan, subscription_status, email_verified, site) VALUES
    (${ADMIN}, 'admin@sitepending.example.com', 'x', 'Mock Admin', 'admin', 'premium', 'active', true, 'reception'),
    (${REC}, 'rec@sitepending.example.com', 'x', 'Mock Rec', 'user', 'premium', 'active', true, 'reception'),
    (${VOX}, 'vox@sitepending.example.com', 'x', 'Mock Vox', 'user', 'premium', 'active', true, 'vox'),
    (${LEADS}, 'leads@sitepending.example.com', 'x', 'Mock Leads', 'user', 'premium', 'active', true, 'leads')`);
  const tools = {
    version: 1,
    booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
    contacts: { enabled: true },
    transfer: { enabled: false, when: "always" },
    orders: { enabled: false, ask: "" },
    clientAgent: { enabled: false, url: "", mode: "lead", secret: null },
  };
  let n = 0;
  for (const u of [ADMIN, REC, VOX, LEADS]) {
    n++;
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, owner_whatsapp, tools_config)
      VALUES (${u}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'en', ${`+1555001720${n}`}, ${JSON.stringify(tools)}::jsonb)`);
    await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${u}, ${`+1555001730${n}`})`);
  }

  // ── The routes and the request each one gets ────────────────────────────
  const P = { id: MISSING };
  const CASES: Case[] = [
    { path: "dashboard/calendar", method: "PUT", handler: (await mod("dashboard/calendar")).PUT, body: { eventId: "mock-event", summary: "Mock" } },
    { path: "dashboard/calendar", method: "DELETE", handler: (await mod("dashboard/calendar")).DELETE, query: "eventId=mock-event" },
    { path: "dashboard/contacts", method: "PUT", handler: (await mod("dashboard/contacts")).PUT, body: { rowIndex: 2, name: "Mock" } },
    { path: "dashboard/contacts", method: "DELETE", handler: (await mod("dashboard/contacts")).DELETE, query: "rowIndex=2" },
    { path: "dashboard/orders", method: "POST", handler: (await mod("dashboard/orders")).POST },
    { path: "dashboard/sheets", method: "POST", handler: (await mod("dashboard/sheets")).POST, body: { type: "contacts", action: "create", name: "Mock" } },
    { path: "dashboard/sync-now", method: "POST", handler: (await mod("dashboard/sync-now")).POST },
    { path: "dashboard/tile-toggles", method: "POST", handler: (await mod("dashboard/tile-toggles")).POST, body: { calendar: false } },
    { path: "dashboard/forwarding-test", method: "POST", handler: (await mod("dashboard/forwarding-test")).POST, body: {} },
    { path: "dashboard/forwarding-test", method: "DELETE", handler: (await mod("dashboard/forwarding-test")).DELETE },
    { path: "dashboard/company-sheet", method: "PUT", handler: (await mod("dashboard/company-sheet")).PUT, body: { companySheet: { identity: { name: "Mock Co" } } } },
    { path: "dashboard/tools", method: "PUT", handler: (await mod("dashboard/tools")).PUT, body: { tools: { booking: { enabled: false } } } },
    { path: "dashboard/account", method: "PUT", handler: (await mod("dashboard/account")).PUT, body: { developerMode: true } },
    { path: "dashboard/api-key", method: "POST", handler: (await mod("dashboard/api-key")).POST, ownOnly: true },
    { path: "dashboard/api-key", method: "DELETE", handler: (await mod("dashboard/api-key")).DELETE, ownOnly: true },
    { path: "dashboard/products/notify", method: "POST", handler: (await mod("dashboard/products/notify")).POST, body: { product: "sales" }, reset: async () => void (await db.execute(sql`DELETE FROM product_notify_requests`)) },
    { path: "dashboard/products/trial", method: "POST", handler: (await mod("dashboard/products/trial")).POST, body: { product: "connect" }, reset: async () => void (await db.execute(sql`DELETE FROM account_product_trials`)) },
    { path: "onboarding/profile", method: "POST", handler: (await mod("onboarding/profile")).POST, body: { displayName: "Mock Name", primaryLanguage: "en" }, ownOnly: true },
    { path: "dashboard/agent-url", method: "POST", handler: (await mod("dashboard/agent-url")).POST, ownOnly: true },
    { path: "dashboard/agent-url", method: "DELETE", handler: (await mod("dashboard/agent-url")).DELETE, ownOnly: true },
    { path: "dashboard/agent-brain", method: "PUT", handler: (await mod("dashboard/agent-brain")).PUT, body: { enabled: false }, ownOnly: true },
    { path: "dashboard/notifications/email", method: "PUT", handler: (await mod("dashboard/notifications/email")).PUT, body: { ownerRecapEmail: "owner@example.com" } },
    { path: "dashboard/notifications/email/code", method: "POST", handler: (await mod("dashboard/notifications/email/code")).POST, body: {} },
    { path: "dashboard/notifications/email/confirm", method: "POST", handler: (await mod("dashboard/notifications/email/confirm")).POST, body: { code: "123456" } },
    { path: "dashboard/notifications/email-test", method: "POST", handler: (await mod("dashboard/notifications/email-test")).POST, body: {} },
    { path: "dashboard/connectors", method: "POST", handler: (await mod("dashboard/connectors")).POST, body: { name: "Mock Bot" } },
    { path: "dashboard/connectors/[id]", method: "PATCH", handler: (await mod("dashboard/connectors/[id]")).PATCH, body: { name: "Mock Bot" }, params: P },
    { path: "dashboard/connectors/[id]", method: "DELETE", handler: (await mod("dashboard/connectors/[id]")).DELETE, params: P },
    { path: "dashboard/connectors/[id]/test", method: "POST", handler: (await mod("dashboard/connectors/[id]/test")).POST, body: {}, params: P },
    { path: "dashboard/connectors/numbers/claim", method: "POST", handler: (await mod("dashboard/connectors/numbers/claim")).POST, body: {} },
    { path: "onboarding/provision", method: "POST", handler: (await mod("onboarding/provision")).POST, body: { countryCode: "US" }, ownOnly: true },
    { path: "dashboard/campaigns", method: "POST", handler: (await mod("dashboard/campaigns")).POST, body: {} },
    { path: "dashboard/campaigns/[id]", method: "PATCH", handler: (await mod("dashboard/campaigns/[id]")).PATCH, body: { name: "Mock" }, params: P },
    { path: "dashboard/campaigns/[id]", method: "DELETE", handler: (await mod("dashboard/campaigns/[id]")).DELETE, params: P },
    { path: "dashboard/campaigns/[id]/contacts", method: "POST", handler: (await mod("dashboard/campaigns/[id]/contacts")).POST, body: { contacts: [] }, params: P },
    { path: "dashboard/campaigns/[id]/import", method: "POST", handler: (await mod("dashboard/campaigns/[id]/import")).POST, body: { sheetUrl: "https://docs.example.com/x" }, params: P },
    { path: "dashboard/campaigns/[id]/status", method: "POST", handler: (await mod("dashboard/campaigns/[id]/status")).POST, body: { status: "running" }, params: P },
    { path: "dashboard/campaigns/[id]/test-call", method: "POST", handler: (await mod("dashboard/campaigns/[id]/test-call")).POST, body: { phoneNumber: "+15550017999" }, params: P },
    { path: "dashboard/campaigns/learn", method: "POST", handler: (await mod("dashboard/campaigns/learn")).POST, body: { urls: ["https://shop.example.com"] } },
    { path: "dashboard/outbound-agents", method: "POST", handler: (await mod("dashboard/outbound-agents")).POST, body: {} },
    { path: "dashboard/outbound-agents/[id]", method: "PATCH", handler: (await mod("dashboard/outbound-agents/[id]")).PATCH, body: { name: "Mock" }, params: P },
    { path: "dashboard/outbound-agents/[id]", method: "DELETE", handler: (await mod("dashboard/outbound-agents/[id]")).DELETE, params: P },
  ];
  const FIRST_FIVE = ["/api/dashboard/config PUT", "/api/dashboard/scan-website POST", "/api/dashboard/notifications/whatsapp-test POST", "/api/dashboard/call-me POST", "/api/dashboard/tools/client-agent/test POST"];
  const keyOf = (c: { path: string; method: string }) => `/api/${c.path.replace(/^\/api\//, "")} ${c.method}`;
  // Every route with a refused site (beyond the first five) has its case here.
  const refusedRows = SITE_ROUTES.filter((r) => (r.vox === "refused" || r.leads === "refused") && !FIRST_FIVE.includes(`${r.path} ${r.method}`));
  assert.deepEqual(refusedRows.map((r) => `${r.path} ${r.method}`).sort(), CASES.map(keyOf).sort(), "one case per refused route");
  const rowOf = (c: Case) => SITE_ROUTES.find((r) => `${r.path} ${r.method}` === keyOf(c))!;

  type Answer = { status: number; text: string; headers: Headers };
  const send = async (c: Case, query = "", extra: Record<string, string> = {}): Promise<Answer> => {
    const q = [c.query, query].filter(Boolean).join("&");
    const path = c.path.replace(/\[id\]/g, c.params?.id ?? "");
    const req = new NextRequest(`${B}/api/${path}${q ? `?${q}` : ""}`, {
      method: c.method,
      ...(c.body === undefined ? { headers: extra } : { body: JSON.stringify(c.body), headers: { "content-type": "application/json", "x-real-ip": "203.0.113.11", ...extra } }),
    });
    const res = await c.handler(req, { params: Promise.resolve(c.params ?? {}) });
    const text = await res.text();
    await settle();
    return { status: res.status, text, headers: res.headers };
  };
  const isGuard404 = (a: Answer) => a.status === 404 && a.text === "" && a.headers.get("cache-control") === "no-store";
  // Ids and instants differ between two otherwise identical answers.
  const norm = (t: string) =>
    t
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?/g, "<t>")
      .replace(/"(\w*Ms|ms|retryAfterSec|expiresIn\w*)":\d+/g, '"$1":0')
      .replace(/"(key|prefix|token|hint)":"[^"]*"/g, '"$1":"<k>"');
  const effects = () => g.__sitePendingEffects ?? [];
  const sameAsBefore = async (c: Case, query: string, who: string) => {
    g.__siteGuardBypass = false;
    const withGuard = await send(c, query);
    assert.ok(!isGuard404(withGuard), `${who}: never the guard's 404`);
    if (c.reset) await c.reset();
    g.__siteGuardBypass = true;
    const before = await send(c, query);
    g.__siteGuardBypass = false;
    assert.equal(withGuard.status, before.status, `${who}: same status as before the guard (${withGuard.text.slice(0, 200)})`);
    assert.equal(norm(withGuard.text), norm(before.text), `${who}: same body as before the guard`);
    return withGuard;
  };

  let refusals = 0;
  let unchanged = 0;
  for (const switchesSet of [false, true]) {
    setEnv("CONNECTORS_WRITE", switchesSet ? "on" : undefined);
    setEnv("CONNECTOR_NUMBERS", switchesSet ? "dry" : undefined);
    const label = `switches ${switchesSet ? "SET" : "UNSET"}`;
    for (const c of CASES) {
      const row = rowOf(c);
      const refusedSites = (["vox", "leads"] as const).filter((s) => row[s] === "refused");
      assert.ok(refusedSites.length > 0);
      // ── 1. Refused sites: 404 and nothing done ──
      for (const site of refusedSites) {
        as(site === "vox" ? VOX : LEADS);
        g.__sitePendingEffects = [];
        const before = await allTables();
        const a = await send(c);
        // The connector routes run their switch inside connectorsWriteGate,
        // before the guard: with the switch UNSET every tenant already gets the
        // switch's own 404 (connectors_write_off / connector_numbers_off).
        const switchOff = !switchesSet && /^dashboard\/connectors/.test(c.path) && a.status === 404 && /"connectors?_(write|numbers)_off"/.test(a.text);
        assert.ok(isGuard404(a) || switchOff, `${keyOf(c)} ${site} tenant (${label}): 404, empty, no-store — got ${a.status} ${a.text.slice(0, 120)}`);
        assert.deepEqual(effects(), [], `${keyOf(c)} ${site}: no external effect`);
        assert.deepEqual(changed(before, await allTables()), [], `${keyOf(c)} ${site}: no table changed`);
        refusals++;
      }
      // ── 2. Reception tenant and admins: today's answer ──
      const sessions: Array<{ session: string; query: string; who: string }> = [
        { session: REC, query: "", who: "reception tenant" },
        { session: ADMIN, query: "", who: "admin own" },
        ...(c.ownOnly
          ? []
          : refusedSites.map((s) => ({ session: ADMIN, query: `asUserId=${s === "vox" ? VOX : LEADS}`, who: `admin ?asUserId=${s}` }))),
      ];
      for (const s of sessions) {
        as(s.session);
        await sameAsBefore(c, s.query, `${keyOf(c)} ${s.who} (${label})`);
        unchanged++;
      }
    }
    console.log(`ok: ${label}: every newly refused route 404s its refused site(s) with nothing done; reception / admin answers unchanged`);
  }
  setEnv("CONNECTORS_WRITE", undefined);
  setEnv("CONNECTOR_NUMBERS", undefined);
  // No external effect reached the outside: the doubles recorded at most
  // what admins / reception did, and nothing bought a number.
  assert.equal(effects().filter((e) => e.kind === "purchaseNumber").length, 0);

  // ── 3. Leads rows that became "allowed": today's answer and the write ──
  const ALLOWED_NOW: Array<Case & { check: () => Promise<void> }> = [
    {
      path: "dashboard/account",
      method: "PUT",
      handler: (await mod("dashboard/account")).PUT,
      body: { developerMode: true },
      check: async () => assert.equal((await rows(sql`SELECT developer_mode FROM users WHERE id = ${LEADS}`))[0].developer_mode, true),
    },
    {
      path: "dashboard/api-key",
      method: "POST",
      handler: (await mod("dashboard/api-key")).POST,
      // The key map (lib/api-keys.ts) holds an entry for the leads account.
      check: async () => assert.ok((await rows(sql`SELECT 1 FROM app_settings WHERE value::text LIKE ${`%${LEADS}%`}`)).length >= 1),
    },
    {
      path: "dashboard/api-key",
      method: "DELETE",
      handler: (await mod("dashboard/api-key")).DELETE,
      check: async () => {},
    },
    {
      path: "dashboard/company-sheet",
      method: "PUT",
      handler: (await mod("dashboard/company-sheet")).PUT,
      body: { companySheet: { identity: { name: "Mock Leads Co" } } },
      check: async () => assert.match(JSON.stringify((await rows(sql`SELECT company_sheet FROM users WHERE id = ${LEADS}`))[0].company_sheet), /Mock Leads Co/),
    },
    {
      path: "dashboard/tools",
      method: "PUT",
      handler: (await mod("dashboard/tools")).PUT,
      body: { tools: { booking: { enabled: false } } },
      check: async () => assert.match(JSON.stringify((await rows(sql`SELECT tools_config FROM agent_configs WHERE user_id = ${LEADS}`))[0].tools_config), /"booking":\{"enabled":false/),
    },
  ];
  for (const c of ALLOWED_NOW) {
    assert.equal(rowOf(c).leads, "allowed", `${keyOf(c)} is leads-allowed`);
    as(LEADS);
    const a = await sameAsBefore(c, "", `${keyOf(c)} leads tenant`);
    assert.equal(a.status, 200, `${keyOf(c)} leads tenant: 200 (${a.text.slice(0, 200)})`);
    await c.check();
  }
  console.log("ok: leads keeps account PUT, api-key POST / DELETE, company-sheet PUT, tools PUT (today's answers, written)");

  // ── 4. What the vox site DOES write keeps working ──
  // The vox settings page changes the time zone through PATCH
  // /api/account/time-zone (components/vox/time-zone-client.ts:14), never
  // account PUT (now refused for vox).
  {
    const tz = await import("../../app/api/account/time-zone/route");
    as(VOX);
    const res = await tz.PATCH(
      new NextRequest(`${B}/api/account/time-zone`, { method: "PATCH", body: JSON.stringify({ timeZone: "Asia/Jerusalem" }), headers: { "content-type": "application/json" } }),
    );
    assert.equal(res.status, 200, "vox tenant: PATCH /api/account/time-zone → 200");
    assert.deepEqual(await res.json(), { timeZone: "Asia/Jerusalem", effective: "Asia/Jerusalem" });
    assert.equal((await rows(sql`SELECT time_zone FROM users WHERE id = ${VOX}`))[0].time_zone, "Asia/Jerusalem", "written");
    console.log("ok: a vox tenant still saves its time zone (PATCH /api/account/time-zone)");
  }

  // ── 5. A page opened with another account (x-tamara-account, lib/connectors/expected-account.ts) ──
  // Every agent write: another account's page → 409, nothing done, no id in the answer; the same account, or no
  // header at all → the answer of before; signed out → still 401; an admin's ?asUserId sends the VIEWED account's id.
  {
    setEnv("CONNECTORS_WRITE", "on");
    setEnv("CONNECTOR_NUMBERS", "dry");
    const H = "x-tamara-account";
    const agentWrites = CASES.filter((c) => /^dashboard\/connectors/.test(c.path));
    assert.equal(agentWrites.length, 5, "create, change, delete, test, take a number");
    for (const c of agentWrites) {
      const nothing = async (what: string, status: number, query: string, extra: Record<string, string>) => {
        g.__sitePendingEffects = [];
        const before = await allTables();
        const a = await send(c, query, extra);
        assert.equal(a.status, status, `${keyOf(c)}: ${what} → ${status}, got ${a.status} ${a.text.slice(0, 120)}`);
        assert.deepEqual(effects(), [], `${keyOf(c)}: ${what}: no external effect`);
        assert.deepEqual(changed(before, await allTables()), [], `${keyOf(c)}: ${what}: no table changed`);
        return a;
      };
      as(REC);
      for (const other of [ADMIN, ""]) assert.equal((await nothing("another account's page", 409, "", { [H]: other })).text, '{"error":"account_changed"}');
      const plain = await send(c);
      const same = await send(c, "", { [H]: REC });
      assert.deepEqual([same.status, norm(same.text)], [plain.status, norm(plain.text)], `${keyOf(c)}: the same account → the answer of a page without the header`);
      assert.notEqual(plain.status, 409, `${keyOf(c)}: no header → never this refusal`);
      as(ADMIN);
      assert.notEqual((await send(c, `asUserId=${REC}`, { [H]: REC })).text, '{"error":"account_changed"}', `${keyOf(c)}: an admin on the viewed account`);
      await nothing("an admin's own page, writing to another account", 409, `asUserId=${REC}`, { [H]: ADMIN });
      g.__campgateSession = null;
      await nothing("signed out", 401, "", { [H]: REC });
    }
    setEnv("CONNECTORS_WRITE", undefined);
    setEnv("CONNECTOR_NUMBERS", undefined);
    console.log("ok: an agent write from another account's page → 409, nothing done; same account, no header, admin view: as before");
  }

  // ── 6. The settings writes, the same check: password, time zone, account deletion ──
  {
    const H = "x-tamara-account";
    const { default: bcrypt } = await import("bcryptjs");
    const [ONE, TWO, THREE] = [id(0x7b11), id(0x7b12), id(0x7b13)];
    const mailOf = (u: string) => `${u.slice(-4)}@sitepending.example.com`;
    for (const [i, u] of [ONE, TWO, THREE].entries()) {
      await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, email_verified, site)
        VALUES (${u}, ${mailOf(u)}, ${await bcrypt.hash("Mock-old-password-1", 4)}, 'user', 'premium', 'active', true, ${i === 2 ? "reception" : "vox"})`);
    }
    // Each request is complete and right for the signed-in account: only the page's account refuses it.
    const settings = (u: string): Case[] => [
      { path: "dashboard/set-password", method: "POST", handler: setPassword, body: { password: "Mock-new-password-2", currentPassword: "Mock-old-password-1" } },
      { path: "account/time-zone", method: "PATCH", handler: timeZone, body: { timeZone: "America/New_York" } },
      { path: "dashboard/delete-account", method: "POST", handler: deleteAccount, body: { confirmEmail: mailOf(u) } },
    ];
    const setPassword = (await mod("dashboard/set-password")).POST;
    const timeZone = (await mod("account/time-zone")).PATCH;
    const deleteAccount = (await mod("dashboard/delete-account")).POST;
    for (const c of settings(ONE)) {
      const nothing = async (what: string, status: number, extra: Record<string, string>) => {
        g.__sitePendingEffects = [];
        const before = await allTables();
        const a = await send(c, "", extra);
        assert.equal(a.status, status, `${keyOf(c)}: ${what} → ${status}, got ${a.status} ${a.text.slice(0, 120)}`);
        assert.deepEqual(effects(), [], `${keyOf(c)}: ${what}: no external effect`);
        assert.deepEqual(changed(before, await allTables()), [], `${keyOf(c)}: ${what}: no table changed`);
        return a;
      };
      as(ONE);
      for (const other of [TWO, ""]) assert.equal((await nothing("another account's page", 409, { [H]: other })).text, '{"error":"account_changed"}');
      g.__campgateSession = null;
      await nothing("signed out", 401, { [H]: ONE });
    }
    let signedOut = 0;
    const o = globalThis as { __campgateSignOut?: () => void };
    o.__campgateSignOut = () => void signedOut++;
    // The same account's page, and a page that sends no header (reception's, an older tab): done, as before.
    for (const [u, extra] of [[ONE, { [H]: ONE }], [TWO, {}], [THREE, {}]] as [string, Record<string, string>][]) {
      as(u);
      for (const c of settings(u)) {
        const a = await send(c, "", extra);
        assert.equal(a.status, 200, `${keyOf(c)}: done, got ${a.status} ${a.text.slice(0, 120)}`);
      }
      assert.equal((await rows(sql`SELECT count(*)::int AS n FROM users WHERE id = ${u}`))[0].n, 0, "deleted, by its own request");
    }
    assert.equal(signedOut, 3, "each deletion signs out");
    delete o.__campgateSignOut;
    console.log("ok: a settings write from another account's page → 409, nothing done; same account, no header: as before");
  }

  assert.ok(background > 0, "the background work was seen (else nothing was awaited)");
  console.log(`site-routes-pending-db: ${refusals} refusals (nothing done), ${unchanged} unchanged answers`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

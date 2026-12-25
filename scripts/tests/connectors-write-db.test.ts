// Connectors B4 (create / edit / soft delete / test, behind CONNECTORS_WRITE)
// against a THROWAWAY Postgres, through the real route handlers:
//   1. switch unset → every write route (POST, PATCH, DELETE, test) 404 connectors_write_off, nothing
//      written (connectors / events / agent_configs / users md5), GET unchanged;
//   2. admin mode: an admin session 201 (via ?asUserId, source "admin"), a
//      tenant 404;
//   3. on: create (the secret ONCE, sealed at rest, enabled by default),
//      patch (omitted kept, rotate), the SOFT delete (first while active 409;
//      a second 200 + numberKept: true; the row kept with deleted_at, number
//      cleared and reusable, secret wiped; not listed, not counted, 404 on
//      PATCH / test / DELETE again; past calls keep connector_id);
//   4. the 4 gate cases on PATCH (voiceConfig.engine is admin-only);
//   5. limits: trial 2 (since 16/12) → the 3rd is trial_limit (7, 12); paid 2nd → orders_closed (PRODUCT_ORDERS
//      off); the hard 10 → max_reached;
//   6. number conflicts: another connector's number 409, another account's
//      number 404;
//   7. the legacy materialization: GET exposes legacyConversion; POST without
//      the acknowledgement 409; a refused write rolls the conversion back;
//      zero rows + legacy ON + POST on B → 2 rows (legacy on A, new on B),
//      the events record it; PATCH "legacy" converts too; tools_config untouched;
//   8. test → last_test_* written, the stored secret opened, no real URL;
//      8b. the question and the answer, for the owner's own vox session only;
//   9. the decommissioned tamaravox number check is GONE: with
//      TAMARAVOX_URL / TAMARAVOX_EXISTS_SECRET SET to a LOCAL recorder that
//      answers like the old service (127.0.0.1, free port; 200 for a listed
//      number, 500 / 401 / a hang / the port closed), a create is never
//      refused (no 409 tamaravox_number, no 503 vox_check_unavailable) and
//      ZERO requests reach that host (the converted legacy number too);
//  10. the same vars UNSET (prod today) → created, no request, and no
//      "not configured" admin alert (no ledger key, nothing printed).
//      CONNECTORS_WRITE_FORMER_VOX=unset runs the WHOLE suite with the vars
//      unset (scripts/connectors-write-db.sh runs it both ways).
//  11. VP rule: once an account has EVER had a row, the legacy agent never
//      answers again: converted then all deleted → reception on every number,
//      the empty state, willConvert false, PATCH legacy 404, a POST never
//      converts; never converted → today's legacy; created then deleted on
//      an account without a legacy agent → reception.
//  12. a create WITHOUT a number → 201 (secret once, enabled, the old
//      tamaravox host not asked), it counts toward the limits (a trial's 2nd create → 201,
//      its 3rd → 409 trial_limit), the test works on it, PATCH phoneNumberId stays 400
//      number_not_editable, it never routes.
//  14. GET [id] secretNeverShown: true for an agent created on the demo, still
//      true on its owner's address, false once regenerated; false for an agent
//      created on its own address, for one made while the set-up still showed
//      the demo's secret, and for one without its event.
// Plain `npm test` skips it. Run it with:  bash scripts/connectors-write-db.sh
// Only a 127.0.0.1/localhost URL; DATABASE_URL never read from the shell.
// Mock data only (example.com / example.test, +1555). No network: fetch and
// DNS are replaced (DNS answers a documentation-range-free public mock).

import assert from "node:assert/strict";
import dns from "node:dns";
import http from "node:http";
import type { AddressInfo } from "node:net";

const url = process.env.CONNECTORS_WRITE_DB_TEST_URL;
if (!url) {
  console.log("skip: connectors write DB part (no CONNECTORS_WRITE_DB_TEST_URL — see scripts/connectors-write-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|CAMPAIGN_DISPATCH|CLIENT_AGENT|PRODUCT_ORDERS|^CONNECTORS_WRITE$|SECRETS_KEY|TAMARAVOX/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __connectorsWriteHooks?: boolean }).__connectorsWriteHooks) throw new Error("module hooks missing: run through scripts/connectors-write-db.sh");
process.env.DATABASE_URL = url;
// A MOCK sealing key (32 bytes of 0x07), this process only.
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mocktest";
// Prod's value: a create needs connect OWNED, CLIENT_AGENT included (lib/connect-ownership.ts). Section 13 flips it.
process.env.CLIENT_AGENT = "all";

// Nothing leaves the process: fetch refused except to the local recorder
// origins (127.0.0.1, this process; the recorder must stay at zero requests); DNS answers a fixed public
// address for *.example.com and fails everything else (recorded).
const DEMO_HOST = "aitamara.com"; // the demo agent's (lib/sample-agent.ts), checked in section 14
const network = { fetch: [] as string[], dns: [] as string[] };
const realFetch = globalThis.fetch;
const localOrigins = new Set<string>();
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (localOrigins.has(new URL(u).origin)) return realFetch(input, init);
  network.fetch.push(u);
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;

// A recorder standing in for the decommissioned tamaravox host, answering as
// it did: GET /api/v1/numbers/exists?phone=… with the mock secret → 200 if
// the phone is in `voxSet`, else 404; a wrong secret → 401; mode "500" /
// "hang" (never answers). Every request is recorded: the web must send none.
const VOX_SECRET = "mock-exists-secret-0123456789";
const voxSet = new Set<string>();
const voxSeen: Array<{ path: string; phone: string | null; secretOk: boolean }> = [];
let voxMode: "normal" | "500" | "hang" = "normal";
const fakeVox = http.createServer((req, res) => {
  const u = new URL(req.url ?? "/", "http://127.0.0.1");
  const secretOk = req.headers["x-tamaravox-exists-secret"] === VOX_SECRET;
  voxSeen.push({ path: u.pathname, phone: u.searchParams.get("phone"), secretOk });
  if (voxMode === "hang") return;
  if (voxMode === "500") return void res.writeHead(500).end("mock error");
  if (u.pathname !== "/api/v1/numbers/exists") return void res.writeHead(404).end();
  if (!secretOk) return void res.writeHead(401).end(JSON.stringify({ error: "unauthorized" }));
  const phone = u.searchParams.get("phone") ?? "";
  if (!voxSet.has(phone)) return void res.writeHead(404).end(JSON.stringify({ error: "not_found" }));
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ exists: true, webhookSecret: "mock-vox-webhook-secret-never-read" }));
});
async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const setVoxEnv = (u: string | null, secret: string | null) => {
  if (u === null) delete process.env.TAMARAVOX_URL;
  else process.env.TAMARAVOX_URL = u;
  if (secret === null) delete process.env.TAMARAVOX_EXISTS_SECRET;
  else process.env.TAMARAVOX_EXISTS_SECRET = secret;
};
// The vars the suite runs under outside sections 9 / 10: SET (to the
// recorder) by default, or UNSET (prod today) with CONNECTORS_WRITE_FORMER_VOX=unset.
const FORMER_VOX_UNSET = process.env.CONNECTORS_WRITE_FORMER_VOX === "unset";
// Every console line, to prove no "not configured" alert / vox_check log is ever printed.
const printed: string[] = [];
for (const k of ["log", "info", "warn", "error"] as const) {
  const orig = console[k].bind(console);
  console[k] = (...args: unknown[]) => {
    printed.push(args.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
    orig(...args);
  };
}
(dns.promises as { lookup: unknown }).lookup = async (hostname: string) => {
  network.dns.push(hostname);
  if (hostname === "private.example.com") return [{ address: "10.0.0.7", family: 4 }];
  if (hostname.endsWith(".example.com") || hostname === DEMO_HOST) return [{ address: "8.8.4.4", family: 4 }];
  throw new Error("test: no DNS");
};

const g = globalThis as {
  __campgateSession?: { user: { id: string; email?: string } } | null;
  __agentTests?: Array<{ url: string; secret: string | null; language: string }>;
  __agentTestAnswer?: string;
  __agentTestResult?: { ok: true; ms: number } | { ok: false; reason: string; ms?: number };
  __duringAgentTest?: () => Promise<unknown>;
};
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0xad);
const PAID = id(0x41); // paid, no legacy: create / patch / gate cases / hard 10
const LEG = id(0x42); // paid, legacy agent enabled, numbers A (oldest) + B
const TRIAL_LEG = id(0x43); // trialing, legacy agent enabled: PATCH "legacy", trial limit
const OTHER = id(0x44); // another account (its number)
const num = (n: number) => id(0x600 + n);
const e164 = (n: number) => `+1555000${(600 + n).toString().padStart(4, "0")}`;
const LEGACY_URL = "https://legacy.example.com/hook?token=mock-query";

type Json = Record<string, unknown> & { error?: string };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { sealSecret, openSecret, isSealed } = await import("../../lib/crypto/secret-box");
  const collection = await import("../../app/api/dashboard/connectors/route");
  const item = await import("../../app/api/dashboard/connectors/[id]/route");
  const testRoute = await import("../../app/api/dashboard/connectors/[id]/test/route");
  const adminCatalogue = await import("../../app/api/admin/product-catalogue/route");

  // The recorder, and a closed port for "the old host down".
  const VOX = await listen(fakeVox);
  const closed = http.createServer();
  const DOWN = await listen(closed);
  await new Promise<void>((r) => closed.close(() => r()));
  localOrigins.add(VOX).add(DOWN);
  const defaultVox = () => (FORMER_VOX_UNSET ? setVoxEnv(null, null) : setVoxEnv(VOX, VOX_SECRET));
  defaultVox();
  console.log(`former tamaravox vars: ${FORMER_VOX_UNSET ? "UNSET (prod today)" : "SET to the recorder"} outside sections 9 / 10`);

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const one = async <T>(q: ReturnType<typeof sql>) => (await rows<T>(q))[0];
  const n = async (q: ReturnType<typeof sql>) => Number((await rows<{ n: number }>(q))[0].n);
  const as = (uid: string | null) => {
    g.__campgateSession = uid ? { user: { id: uid, email: `${uid.slice(-4)}@example.test` } } : null;
  };
  const call = async (
    fn: (req: InstanceType<typeof NextRequest>, ctx: { params: Promise<{ id: string }> }) => Promise<Response>,
    method: string,
    path: string,
    cid: string,
    body?: unknown,
  ) => {
    const req = new NextRequest(`http://localhost${path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
    const res = await fn(req, { params: Promise.resolve({ id: cid }) });
    const text = await res.text();
    return { status: res.status, text, body: (text ? JSON.parse(text) : null) as Json };
  };
  const qs = (asUserId?: string) => (asUserId ? `?asUserId=${asUserId}` : "");
  const post = (body: unknown, asUserId?: string) =>
    call((req) => collection.POST(req), "POST", `/api/dashboard/connectors${qs(asUserId)}`, "", body);
  const patch = (cid: string, body: unknown, asUserId?: string) =>
    call(item.PATCH, "PATCH", `/api/dashboard/connectors/${cid}${qs(asUserId)}`, cid, body);
  const del = (cid: string, asUserId?: string) => call(item.DELETE, "DELETE", `/api/dashboard/connectors/${cid}${qs(asUserId)}`, cid);
  const test = (cid: string, body: unknown = {}, asUserId?: string) =>
    call(testRoute.POST, "POST", `/api/dashboard/connectors/${cid}/test${qs(asUserId)}`, cid, body);
  const get = async (asUserId?: string) => {
    const res = await collection.GET(new NextRequest(`http://localhost/api/dashboard/connectors${qs(asUserId)}`));
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) as Json & { connectors: Json[]; legacyConversion: Json } };
  };
  const md5 = async (table: string) =>
    (await one<{ m: string }>(sql.raw(`SELECT count(*) || ':' || md5(coalesce(string_agg(t::text, E'\\n' ORDER BY t::text), '')) AS m FROM ${table} t`))).m;
  const snapshot = async () => [await md5("connectors"), await md5("events"), await md5("agent_configs"), await md5("users"), await md5("phone_numbers")].join("|");
  const rowsOf = (uid: string) =>
    rows<{ id: string; name: string; url: string; mode: string; secret: string | null; voice_config: unknown; enabled: boolean; phone_number_id: string | null; last_test_at: Date | null; last_test_ok: boolean | null }>(
      sql`SELECT id, name, url, mode, secret, voice_config, enabled, phone_number_id, last_test_at, last_test_ok FROM connectors WHERE user_id = ${uid} ORDER BY created_at, id`,
    );
  const eventsOf = (uid: string, ev: string) =>
    rows<{ source: string; metadata: Record<string, unknown> }>(sql`SELECT source, metadata FROM events WHERE user_id = ${uid} AND event = ${ev} ORDER BY created_at, id`);
  const setEnv = (k: "CONNECTORS_WRITE" | "PRODUCT_ORDERS", v: string | null) => {
    if (v === null) delete process.env[k];
    else process.env[k] = v;
  };

  // ── Seed (mock only) ───────────────────────────────────────────────────
  const paidUntil = new Date(Date.now() + 10 * 86400_000).toISOString();
  for (const [uid, role, status] of [
    [ADMIN, "admin", "active"],
    [PAID, "user", "active"],
    [LEG, "user", "active"],
    [TRIAL_LEG, "user", "trialing"],
    [OTHER, "user", "active"],
  ] as const) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale)
      VALUES (${uid}, ${`${uid.slice(-4)}@connectors-write.example.test`}, 'x', ${role}, 'premium', ${status}, 'monthly', ${paidUntil}, true, 'fr')`);
  }
  const tools = (enabled: boolean, mode: string, secret: string | null) =>
    JSON.stringify({
      version: 1,
      booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
      contacts: { enabled: true },
      transfer: { enabled: false, when: "always" },
      orders: { enabled: false, ask: "" },
      clientAgent: { enabled, url: LEGACY_URL, mode, secret },
    });
  const LEGACY_SEALED = sealSecret("mock-legacy-secret-0123456789");
  for (const [uid, t, lang] of [
    [ADMIN, tools(false, "lead", null), "fr"],
    [PAID, tools(false, "lead", null), "he"],
    [LEG, tools(true, "voice", LEGACY_SEALED), "fr"],
    [TRIAL_LEG, tools(true, "lead", "mock-plain-legacy-secret"), "fr"],
    [OTHER, tools(false, "lead", null), "fr"],
  ] as const) {
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, tools_config, primary_language) VALUES (${uid}, 'mock', '', ${t}::jsonb, ${lang})`);
  }
  // Creating a connector needs the connect product (409 connect_not_owned):
  // every seeded tenant HOLDS connect (a products record that keeps its former
  // grandfathered entries and adds connect). Admin-role accounts hold it anyway.
  await db.execute(sql`UPDATE users SET products = CASE WHEN subscription_status IN ('trialing', 'trial_paused') THEN '{"base":"reception_multi","addons":["connect"]}'::jsonb ELSE '{"base":"reception_multi","addons":["sales","connect"]}'::jsonb END WHERE products IS NULL AND role <> 'admin'`);
  // PAID: numbers 1..12 (11 is listed on the recorder); LEG: 20 (A, oldest) + 21 (B); TRIAL_LEG: 30, 31; OTHER: 40, 41; ADMIN: 50..56.
  const owners: Array<[number, string, string]> = [
    ...Array.from({ length: 12 }, (_, i) => [i + 1, PAID, `${i + 1} days`] as [number, string, string]),
    [20, LEG, "30 days"],
    [21, LEG, "1 day"],
    [30, TRIAL_LEG, "30 days"],
    [31, TRIAL_LEG, "1 day"],
    [40, OTHER, "1 day"],
    [41, OTHER, "1 day"],
    [50, ADMIN, "1 day"],
    [51, ADMIN, "1 day"],
    [52, ADMIN, "1 day"],
    [53, ADMIN, "1 day"],
    [54, ADMIN, "1 day"],
    [55, ADMIN, "1 day"],
    [56, ADMIN, "1 day"],
  ];
  for (const [k, uid, age] of owners) {
    await db.execute(sql`INSERT INTO phone_numbers (id, user_id, phone_number, label, created_at) VALUES (${num(k)}, ${uid}, ${e164(k)}, '', now() - ${age}::interval)`);
  }
  voxSet.add(e164(11));
  const create = (k: number, extra: Record<string, unknown> = {}) => ({ name: `Bot ${k}`, url: `https://bot${k}.example.com/hook`, mode: "lead", phoneNumberId: num(k), ...extra });

  // ── 1. Switch unset → 404 everywhere, nothing written ──────────────────
  setEnv("CONNECTORS_WRITE", null);
  const before = await snapshot();
  for (const who of [ADMIN, PAID, LEG]) {
    as(who);
    for (const r of [
      await post(create(1)),
      await post(create(21, { acknowledgeLegacyConversion: true })),
      await patch("legacy", { name: "x", acknowledgeLegacyConversion: true }),
      await patch(id(0xc0), { name: "x" }),
      await del(id(0xc0)),
      await del("legacy"),
      await test(id(0xc0)),
      await test("legacy"),
    ]) {
      assert.deepEqual([r.status, r.body], [404, { error: "connectors_write_off" }], "switch off → 404 connectors_write_off");
    }
  }
  as(ADMIN);
  assert.deepEqual([(await post(create(1), PAID)).status], [404], "off refuses an admin via asUserId too");
  assert.equal(await snapshot(), before, "switch off: nothing written (connectors, events, agent_configs, users, phone_numbers)");
  assert.deepEqual(g.__agentTests ?? [], [], "switch off: no agent test ran");
  as(LEG);
  const legGet = await get();
  assert.equal(legGet.status, 200, "the GET is unchanged by the switch");
  assert.deepEqual(legGet.body.legacyConversion, { willConvert: true, numberE164: e164(20) }, "the GET exposes the pending conversion, on the main number");
  as(null);
  assert.equal((await post(create(1))).status, 401, "signed out → 401");
  as(PAID);
  assert.equal((await post(create(1), OTHER)).status, 403, "a tenant with a foreign asUserId → 403");
  console.log("ok: switch off (404 connectors_write_off on POST / PATCH / DELETE / test, nothing written, GET unchanged)");

  // ── 2. Admin mode ──────────────────────────────────────────────────────
  setEnv("CONNECTORS_WRITE", "admin");
  as(PAID);
  const tenantRefused = await post(create(1));
  assert.deepEqual([tenantRefused.status, tenantRefused.body], [404, { error: "connectors_write_off" }], "admin mode: a tenant is refused");
  assert.equal((await rowsOf(PAID)).length, 0);
  as(ADMIN);
  const c1 = await post(create(1), PAID);
  assert.equal(c1.status, 201, "admin mode: an admin creates (via asUserId)");
  const X = (c1.body.connector as Json).id as string;
  assert.deepEqual((await eventsOf(PAID, "connector_created")).map((e) => e.source), ["admin"], "admin write → source admin");
  console.log("ok: admin mode (admin 201, tenant 404)");

  // ── 3. On: create / secret once / patch / rotate ───────────────────────
  setEnv("CONNECTORS_WRITE", "on");
  const created = c1.body;
  assert.deepEqual(Object.keys(created).sort(), ["connector", "generatedSecret", "page"]);
  const secret1 = created.generatedSecret as string;
  assert.match(secret1, /^[A-Za-z0-9_-]{43}$/, "32 random bytes, base64url");
  assert.deepEqual(created.connector, {
    id: X,
    name: "Bot 1",
    numberE164: e164(1),
    mode: "lead",
    enabled: true,
    derived: false,
    state: "online",
    lastCallAt: null,
    lastTestAt: null,
    lastTestOk: null,
    secretSet: true,
    deleteReleasesNumber: false,
    deletable: false,
  }, "the created connector: enabled by default, the first is not deletable while active");
  const [r1] = await rowsOf(PAID);
  assert.ok(isSealed(r1.secret) && r1.secret !== secret1, "stored sealed");
  assert.deepEqual(openSecret(r1.secret!), { ok: true, value: secret1 }, "the sealed value opens to the generated secret");
  assert.deepEqual([r1.url, r1.voice_config, r1.phone_number_id], ["https://bot1.example.com/hook", null, num(1)]);
  as(PAID);
  const g1 = await get();
  assert.ok(!g1.text.includes(secret1) && !g1.text.includes('"secret"'), "the GET never carries the secret");
  assert.equal((g1.body.connectors[0] as Json).secretSet, true);
  const p0 = await patch(X, { name: "Renamed" });
  assert.equal(p0.status, 200);
  assert.ok(!("generatedSecret" in p0.body) && !p0.text.includes(secret1), "a PATCH without rotate returns no secret");
  const [r1b] = await rowsOf(PAID);
  assert.deepEqual([r1b.name, r1b.url, r1b.mode, r1b.enabled, r1b.secret, r1b.phone_number_id], ["Renamed", r1.url, "lead", true, r1.secret, num(1)], "omitted fields kept");
  const rot = await patch(X, { rotateSecret: true });
  const secret2 = rot.body.generatedSecret as string;
  assert.ok(rot.status === 200 && typeof secret2 === "string" && secret2 !== secret1, "rotate → a new secret, once");
  assert.deepEqual(openSecret((await rowsOf(PAID))[0].secret!), { ok: true, value: secret2 });
  assert.equal((await rowsOf(PAID))[0].name, "Renamed", "rotate keeps the other fields");
  const all = (await rows<{ t: string }>(sql`SELECT coalesce(string_agg(message || coalesce(metadata::text, ''), ' '), '') AS t FROM events`))[0].t;
  assert.ok(!all.includes(secret1) && !all.includes(secret2) && !all.includes("bot1.example.com/hook") && !all.includes("mock-query"), "events carry no secret, url path or query");
  assert.deepEqual((await eventsOf(PAID, "connector_updated")).map((e) => (e.metadata as { fields: string[] }).fields), [["name"], ["secretRotated", "testCleared"]], "updated events name the fields only");
  const pBad = await patch(X, { phoneNumberId: num(2) });
  assert.deepEqual([pBad.status, pBad.body.error], [400, "number_not_editable"], "the number can't be changed in B4");
  const pUnsafe = await patch(X, { url: "https://private.example.com/hook" });
  assert.deepEqual([pUnsafe.status, pUnsafe.body.error], [400, "unsafe_url"], "the url check (private DNS answer)");
  const pHttp = await patch(X, { url: "http://bot1.example.com/hook" });
  assert.deepEqual([pHttp.status, pHttp.body.error], [400, "unsafe_url"], "the url check (not https)");
  assert.equal((await rowsOf(PAID))[0].url, "https://bot1.example.com/hook", "a refused url wrote nothing");
  assert.equal((await patch(id(0xbad), { name: "x" })).status, 404, "unknown id → 404");
  assert.equal((await patch("not-a-uuid", { name: "x" })).status, 404, "a non-uuid id → 404");
  assert.equal((await patch("legacy", { name: "x", acknowledgeLegacyConversion: true })).status, 404, "no legacy agent → PATCH legacy 404");
  const pDis = await patch(X, { enabled: false, mode: "voice" });
  assert.equal(pDis.status, 200);
  assert.deepEqual([(pDis.body.connector as Json).state, (pDis.body.connector as Json).mode], ["off", "voice"]);
  await patch(X, { enabled: true, mode: "lead" });
  console.log("ok: create (secret once, sealed, defaults), patch (omitted kept, rotate, number not editable, url check)");

  // ── 4. The 4 gate cases on PATCH (voiceConfig.engine is admin-only) ────
  as(PAID);
  const voiceBytes = async () => (await one<{ v: string | null }>(sql`SELECT voice_config::text AS v FROM connectors WHERE id = ${X}`)).v;
  const v0 = await voiceBytes();
  const t1 = await patch(X, { voiceConfig: { engine: "openai" } });
  assert.deepEqual([t1.status, t1.body.error], [403, "admin_only"], "gate 1: a tenant changing the engine → 403");
  assert.equal(await voiceBytes(), v0, "gate 1: nothing written");
  as(ADMIN);
  const t2 = await patch(X, { voiceConfig: { engine: "openai", patience: 2 } }, PAID);
  assert.equal(t2.status, 200, "gate 2: an admin sets the engine");
  assert.equal(JSON.parse((await voiceBytes())!).engine, "openai");
  as(PAID);
  const t3 = await patch(X, { voiceConfig: { engine: "openai", patience: 4 } });
  assert.equal(t3.status, 200, "gate 3: a tenant re-sending the admin value with another field → 200");
  assert.deepEqual([JSON.parse((await voiceBytes())!).engine, JSON.parse((await voiceBytes())!).patience], ["openai", 4]);
  const v3 = await voiceBytes();
  const t4 = await patch(X, { name: "Renamed again" });
  assert.equal(t4.status, 200);
  assert.equal(await voiceBytes(), v3, "gate 4: voiceConfig omitted → the stored value kept, byte for byte");
  const t5 = await patch(X, { voiceConfig: null });
  assert.equal(t5.status, 200);
  assert.equal(await voiceBytes(), null, "voiceConfig: null → back to the account voice");
  console.log("ok: the 4 gate cases on PATCH (tenant 403, admin 200, kept value re-sent 200, omitted kept)");

  // ── 5. Limits ──────────────────────────────────────────────────────────
  as(PAID);
  setEnv("PRODUCT_ORDERS", null);
  const oc = await post(create(2));
  assert.deepEqual([oc.status, oc.body], [409, { error: "orders_closed" }], "paid: the 2nd → orders_closed while PRODUCT_ORDERS is off");
  // The hard 10: paid limit 10 in the catalogue, orders on.
  as(ADMIN);
  const cat = await adminCatalogue.PUT(
    new NextRequest("http://localhost/api/admin/product-catalogue", { method: "PUT", body: JSON.stringify({ connectorLimits: { paid: 10 } }), headers: { "content-type": "application/json" } }),
  );
  assert.equal(cat.status, 200);
  setEnv("PRODUCT_ORDERS", "on");
  as(PAID);
  for (const k of [2, 3, 4, 5, 6, 7, 8, 9, 10]) assert.equal((await post(create(k))).status, 201, `connector ${k} of 10`);
  assert.equal((await rowsOf(PAID)).length, 10);
  const mx = await post(create(12));
  assert.deepEqual([mx.status, mx.body], [409, { error: "max_reached" }], "the 11th → max_reached (hard 10)");
  console.log("ok: limits (orders_closed, hard 10 → max_reached)");

  // ── 6. Number conflicts ────────────────────────────────────────────────
  // At 10 rows: the number checks answer before the limit.
  const before6 = await md5("connectors");
  voxSeen.length = 0;
  const inUse = await post(create(2));
  assert.deepEqual([inUse.status, inUse.body], [409, { error: "number_in_use" }], "another connector's number → 409");
  const foreign = await post(create(40));
  assert.deepEqual([foreign.status, foreign.body], [404, { error: "number_not_found" }], "another account's number → 404");
  voxSeen.length = 0;
  const vox = await post(create(11));
  assert.deepEqual([vox.status, vox.body], [409, { error: "max_reached" }], "at the limit, a number listed on the old host → the limit refusal");
  assert.equal(voxSeen.length, 0, "the old tamaravox host never asked");
  const unsafe = await post(create(12, { url: "https://private.example.com/hook" }));
  assert.deepEqual([unsafe.status, unsafe.body.error], [400, "unsafe_url"]);
  const badBody = await post({ ...create(12), secret: "mine" });
  assert.deepEqual([badBody.status, badBody.body], [400, { error: "invalid_body", fields: ["secret"] }], "a client secret is refused");
  assert.equal(await md5("connectors"), before6, "conflicts wrote nothing");
  assert.equal(voxSeen.length, 0, "in use / foreign / unsafe url / invalid body: the old tamaravox host never asked");
  console.log("ok: number conflicts (connector 409, foreign 404, at the limit 409; the old tamaravox host not asked)");

  // ── Soft delete ────────────────────────────────────────────────────────
  const ids = (await rowsOf(PAID)).map((r) => r.id);
  assert.equal(ids.length, 10);
  const D2 = ids[1];
  // A past call attributed to D2 (mock).
  await db.execute(sql`INSERT INTO calls (user_id, from_number, to_number, duration_seconds, connector_id, created_at)
    VALUES (${PAID}, '+15550000901', ${e164(2)}, 30, ${D2}, now() - interval '1 day')`);
  const first = await del(ids[0]);
  assert.deepEqual([first.status, first.body], [409, { error: "first_connector_active" }], "the first while the product is active → 409");
  const beforeDel = await one<{ secret: string | null }>(sql`SELECT secret FROM connectors WHERE id = ${D2}`);
  assert.ok(beforeDel.secret, "D2 had a secret");
  const second = await del(D2);
  assert.equal(second.status, 200);
  assert.deepEqual(Object.keys(second.body).sort(), ["deletedId", "numberKept", "page"]);
  assert.deepEqual([second.body.deletedId, second.body.numberKept], [D2, true], "200 { deletedId, numberKept: true } (no release before B5)");
  const kept = await one<{ deleted_at: Date | null; phone_number_id: string | null; secret: string | null; name: string; url: string }>(
    sql`SELECT deleted_at, phone_number_id, secret, name, url FROM connectors WHERE id = ${D2}`,
  );
  assert.ok(kept, "the row is KEPT");
  assert.ok(kept.deleted_at, "deleted_at set");
  assert.equal(kept.phone_number_id, null, "the number is cleared on the row (frees the UNIQUE)");
  assert.equal(kept.secret, null, "the secret is wiped");
  assert.deepEqual([kept.name, kept.url], ["Bot 2", "https://bot2.example.com/hook"], "the rest of the history kept");
  assert.equal(await n(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE id = ${num(2)} AND user_id = ${PAID}`), 1, "the number stays on the account");
  assert.equal(await n(sql`SELECT count(*)::int AS n FROM calls WHERE connector_id = ${D2}`), 1, "past calls keep their connector_id");
  const listed = (await get()).body;
  assert.ok(!listed.connectors.some((c) => c.id === D2), "a deleted connector is never listed");
  assert.equal((listed.limits as Json).used, 9, "nor counted toward the limits");
  assert.deepEqual(((second.body.page as Json).connectors as Json[]).map((c) => c.id), listed.connectors.map((c) => c.id), "the response page = the GET");
  assert.equal((await patch(D2, { name: "x" })).status, 404, "a deleted connector can't be PATCHed");
  assert.equal((await test(D2)).status, 404, "nor tested");
  assert.equal((await del(D2)).status, 404, "nor deleted again");
  const reuse = await post(create(2));
  assert.equal(reuse.status, 201, "the freed number hosts a new connector (and the slot is free again: 10 live)");
  assert.equal((await rowsOf(PAID)).filter((r) => r.phone_number_id === num(2)).length, 1);
  assert.equal(await n(sql`SELECT count(*)::int AS n FROM connectors WHERE user_id = ${PAID} AND deleted_at IS NULL`), 10);
  assert.deepEqual((await post(create(12))).body, { error: "max_reached" }, "10 live again → max_reached");
  assert.equal((await del("legacy")).status, 409, "legacy → 409 legacy_not_deletable");
  assert.equal((await del(id(0xbad))).status, 404);
  assert.equal((await del("not-a-uuid")).status, 404);
  const delEvents = await eventsOf(PAID, "connector_deleted");
  // Audit row (lib/events/audit-events.ts, VP 17/12): the connector id only when no claim (phoneNumberId dropped).
  assert.deepEqual(delEvents.map((e) => e.metadata), [{ connectorId: D2 }], "connector_deleted, no secret / url");
  as(ADMIN);
  const viaAdmin = await del(ids[2], PAID);
  assert.equal(viaAdmin.status, 200, "an admin via asUserId");
  assert.equal((await eventsOf(PAID, "connector_deleted")).at(-1)!.source, "admin");
  as(PAID);
  console.log("ok: soft delete (first 409; 200 + numberKept; row kept, number freed + reusable, secret wiped; not listed / counted; 404 after; calls kept)");

  // ── 7. The legacy materialization ──────────────────────────────────────
  as(LEG);
  const legTools = await md5("agent_configs");
  setEnv("PRODUCT_ORDERS", null);
  voxSeen.length = 0;
  const noAck = await post(create(21));
  assert.deepEqual([noAck.status, noAck.body], [409, { error: "legacy_conversion_unacknowledged", legacyConversion: { willConvert: true, numberE164: e164(20) } }], "a conversion needs the acknowledgement");
  const rolledBack = await post(create(21, { acknowledgeLegacyConversion: true }));
  assert.deepEqual([rolledBack.status, rolledBack.body], [409, { error: "orders_closed" }], "paid, the legacy counts as 1: the new one is the 2nd");
  assert.equal(voxSeen.length, 0, "unacknowledged / over the limit: the old tamaravox host never asked");
  assert.equal((await rowsOf(LEG)).length, 0, "a refused write rolls the conversion back");
  setEnv("PRODUCT_ORDERS", "on");
  // Both numbers (the new one and the converted legacy card's) listed on the
  // old host: no tamaravox_number refusal, no request.
  voxSet.add(e164(20)).add(e164(21));
  voxSeen.length = 0;
  const conv = await post(create(21, { acknowledgeLegacyConversion: true }));
  assert.equal(conv.status, 201, "zero rows + legacy ON + POST on B → created");
  assert.equal(voxSeen.length, 0, "the old tamaravox host never asked (new number nor legacy number)");
  voxSet.delete(e164(20));
  voxSet.delete(e164(21));
  const legRows = await rowsOf(LEG);
  assert.equal(legRows.length, 2, "2 rows: the legacy and the new one");
  assert.deepEqual(
    [legRows[0].name, legRows[0].url, legRows[0].mode, legRows[0].secret, legRows[0].voice_config, legRows[0].enabled, legRows[0].phone_number_id],
    ["", LEGACY_URL, "voice", LEGACY_SEALED, null, true, num(20)],
    "the legacy row: its url / mode / secret (sealed, copied as is), account voice, on A",
  );
  assert.deepEqual([legRows[1].name, legRows[1].phone_number_id], ["Bot 21", num(21)], "the new one on B");
  assert.equal(conv.body.legacyConvertedId, legRows[0].id);
  assert.equal(await md5("agent_configs"), legTools, "tools_config.clientAgent is not modified");
  assert.deepEqual((await eventsOf(LEG, "connector_legacy_converted")).map((e) => e.metadata), [{ connectorId: legRows[0].id, phoneNumberId: num(20), trigger: "create" }]);
  assert.deepEqual((await eventsOf(LEG, "connector_created")).map((e) => e.metadata.connectorId), [legRows[1].id]);
  const legAfter = await get();
  assert.deepEqual(legAfter.body.legacyConversion, { willConvert: false, numberE164: null }, "once converted, no conversion pending");
  assert.deepEqual(legAfter.body.connectors.map((c) => [c.derived, c.numberE164, c.deletable]), [[false, e164(20), false], [false, e164(21), true]]);
  assert.ok(!legAfter.text.includes(LEGACY_SEALED));
  assert.equal((await post(create(20))).body.error, "number_in_use", "the legacy's number is now held");
  assert.equal((await patch("legacy", { name: "x", acknowledgeLegacyConversion: true })).status, 404, "rows exist → no legacy card to patch");
  // PATCH "legacy" (trial account).
  as(TRIAL_LEG);
  const tl0 = await patch("legacy", { name: "My agent" });
  assert.deepEqual([tl0.status, tl0.body.error], [409, "legacy_conversion_unacknowledged"]);
  const tl1 = await patch("legacy", { name: "My agent", acknowledgeLegacyConversion: true });
  assert.equal(tl1.status, 200, "PATCH legacy converts, then applies the patch");
  const tlRows = await rowsOf(TRIAL_LEG);
  assert.deepEqual(tlRows.map((r) => [r.name, r.url, r.mode, r.secret, r.phone_number_id]), [["My agent", LEGACY_URL, "lead", "mock-plain-legacy-secret", num(30)]], "a plain stored secret is copied as is too");
  assert.equal((tl1.body.connector as Json).id, tlRows[0].id);
  assert.deepEqual((await eventsOf(TRIAL_LEG, "connector_legacy_converted")).map((e) => e.metadata.trigger), ["patch_legacy"]);
  // The trial's limit is 2 agents (Jonathan 16/12; the catalogue row stored in 5 carries the default trial: 2).
  const tl2 = await post(create(31));
  assert.equal(tl2.status, 201, `trial: the 2nd → 201 (${JSON.stringify(tl2.body)})`);
  const tl3 = await post({ name: "Bot 3rd", url: "https://bot-third.example.com/hook", mode: "lead", phoneNumberId: null });
  assert.deepEqual([tl3.status, tl3.body], [409, { error: "trial_limit" }], "trial: the 3rd → trial_limit");
  console.log("ok: legacy materialization (exposed, acknowledged, rolled back on refusal, 2 rows, events, PATCH legacy)");

  // ── 8. Test ────────────────────────────────────────────────────────────
  as(PAID);
  g.__agentTests = [];
  const tOk = await test(X);
  assert.equal(tOk.status, 200);
  assert.deepEqual([tOk.body.ok, tOk.body.ms, tOk.body.mode, tOk.body.budgetMs], [true, 42, "lead", 2500], "a lead connector: timed at the lead budget");
  assert.deepEqual(g.__agentTests, [{ url: "https://bot1.example.com/hook", secret: secret2, language: "he", mode: "lead" }], "the connector's url, its secret opened, the account language, its mode");
  const [rx] = (await rowsOf(PAID)).filter((r) => r.id === X);
  assert.ok(rx.last_test_at instanceof Date || typeof rx.last_test_at === "string");
  assert.equal(rx.last_test_ok, true, "last_test_ok written");
  assert.equal(new Date(rx.last_test_at as Date).toISOString(), tOk.body.lastTestAt);
  g.__agentTestResult = { ok: false, reason: "timeout" };
  const tKo = await test(X, { language: "en" });
  assert.deepEqual([tKo.body.ok, tKo.body.reason], [false, "timeout"]);
  assert.equal((await rowsOf(PAID)).find((r) => r.id === X)!.last_test_ok, false, "a failed test writes false");
  assert.equal(g.__agentTests!.at(-1)!.language, "en");
  assert.ok(!tOk.text.includes(secret2));
  // A mode change clears the stored test (a new time budget); the same mode
  // written again, or another field, keeps it.
  const lastOf = async () => {
    const r = (await rowsOf(PAID)).find((row) => row.id === X)!;
    return [r.last_test_at === null ? null : new Date(r.last_test_at).toISOString(), r.last_test_ok];
  };
  const testBefore = await lastOf();
  assert.equal(testBefore[1], false);
  assert.equal((await patch(X, { mode: "lead" })).status, 200);
  assert.deepEqual(await lastOf(), testBefore, "the same mode written again keeps the test state");
  assert.equal((await patch(X, { name: "Renamed again" })).status, 200);
  assert.deepEqual(await lastOf(), testBefore, "another field keeps the test state");
  const toVoice = await patch(X, { mode: "voice" });
  assert.equal(toVoice.status, 200);
  assert.deepEqual(await lastOf(), [null, null], "a mode change clears last_test_at / last_test_ok");
  assert.deepEqual([(toVoice.body.connector as Json).lastTestAt, (toVoice.body.connector as Json).lastTestOk], [null, null], "the answer's view: no test");
  assert.deepEqual((await eventsOf(PAID, "connector_updated")).at(-1)!.metadata.fields, ["mode", "testCleared"], "the event names the clear");
  // (One test here: the route allows 5 per account per 10 min.)
  g.__agentTestResult = { ok: false, reason: "timeout", ms: 2000 };
  const tVoiceKo = await test(X);
  assert.deepEqual(
    [tVoiceKo.body.ok, tVoiceKo.body.reason, tVoiceKo.body.ms, tVoiceKo.body.mode, tVoiceKo.body.budgetMs],
    [false, "timeout", 2000, "voice", 2000],
    "a voice connector: timed at the voice budget; a failure carries the measured ms",
  );
  assert.equal(g.__agentTests!.at(-1)!.mode, "voice");
  assert.equal((await patch(X, { mode: "lead" })).status, 200);
  assert.deepEqual(await lastOf(), [null, null], "back to lead clears again");
  // Another address, or a new secret, clears it the same way.
  const passed = () => db.execute(sql`UPDATE connectors SET last_test_at = now(), last_test_ok = true WHERE id = ${X}`);
  await passed();
  const okBefore = await lastOf();
  assert.equal((await patch(X, { url: "https://bot1.example.com/hook" })).status, 200);
  assert.deepEqual(await lastOf(), okBefore, "the same address written again keeps the test state");
  const moved = await patch(X, { url: "https://bot1-new.example.com/hook" });
  assert.equal(moved.status, 200);
  assert.deepEqual(await lastOf(), [null, null], "another address clears last_test_at / last_test_ok");
  assert.deepEqual([(moved.body.connector as Json).lastTestAt, (moved.body.connector as Json).lastTestOk], [null, null]);
  assert.deepEqual((await eventsOf(PAID, "connector_updated")).at(-1)!.metadata.fields, ["url", "testCleared"]);
  await passed();
  assert.equal((await patch(X, { rotateSecret: true })).status, 200);
  assert.deepEqual(await lastOf(), [null, null], "a new secret clears it");
  // Changed while a test runs: that test says nothing of the agent now stored.
  g.__agentTestResult = { ok: true, ms: 42 };
  for (const change of [{ url: "https://bot1.example.com/hook" }, { rotateSecret: true }]) {
    g.__duringAgentTest = () => patch(X, change);
    const late = await test(X);
    assert.deepEqual([late.status, late.body.ok, late.body.lastTestAt], [200, true, null], Object.keys(change)[0]);
    assert.deepEqual(await lastOf(), [null, null], `${Object.keys(change)[0]} changed during the test: not stored`);
  }
  assert.equal((await test(id(0xbad))).status, 404);
  as(OTHER);
  assert.equal((await test(X)).status, 404, "another account's connector → 404");
  assert.equal((await del(X)).status, 404);
  assert.equal((await patch(X, { name: "hijack" })).status, 404);
  console.log("ok: test (last_test_* written, the stored secret opened, mocked agent)");

  // ── 8b. The question and the answer (lib/connectors/test-exchange.ts) ──
  {
    const { SAMPLE_AGENT_URL, SAMPLE_QUESTIONS } = await import("../../lib/sample-agent");
    const { clientAgentTestQuestion } = await import("../../lib/tools/client-agent-test");
    const [OWNER, C_OWN, C_REC] = [id(0x4f), id(0x4f1), id(0x4f2)];
    const MARK = "Marker-7f3a9c";
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, trial_ends_at, email_verified, locale, site, products)
      VALUES (${OWNER}, 'exchange@connectors-write.example.test', 'x', 'user', 'premium', 'trialing', now() + interval '10 days', true, 'fr', 'vox', '{"base":"reception_multi","addons":["connect"]}'::jsonb)`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${OWNER}, 'mock', '', 'fr')`);
    await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, enabled) VALUES (${C_OWN}, ${OWNER}, 'Own', 'https://own.example.com/hook', 'lead', true), (${C_REC}, ${OTHER}, 'Rec', 'https://rec.example.com/hook', 'lead', true)`);
    g.__agentTestResult = { ok: true, ms: 42 };
    g.__agentTestAnswer = `${MARK} de 9 h à 18 h`;
    as(OWNER);
    for (const mode of ["lead", "voice"]) {
      await db.execute(sql`UPDATE connectors SET mode = ${mode} WHERE id = ${C_OWN}`);
      const r = await test(C_OWN);
      assert.deepEqual(r.body.exchange, { question: clientAgentTestQuestion("fr"), answer: `${MARK} de 9 h à 18 h` }, `${mode}: the owner reads both`);
    }
    const raw = await testRoute.POST(new NextRequest(`http://localhost/api/dashboard/connectors/${C_OWN}/test`, { method: "POST", body: "{}" }), { params: Promise.resolve({ id: C_OWN }) });
    assert.equal(raw.headers.get("cache-control"), "no-store");
    g.__agentTestAnswer = `<b>${MARK}</b> <a href="https://x.example.com">ici</a>`;
    assert.equal(((await test(C_OWN)).body.exchange as Json).answer, g.__agentTestAnswer, "markup: the same characters, a plain string");
    const none = async (what: string, r: Promise<{ status: number; text: string; body: Json }>, ok = true) => {
      const a = await r;
      assert.deepEqual([a.status, a.body.ok, "exchange" in a.body, a.text.includes(MARK)], [200, ok, false, false], `${what}: no exchange`);
    };
    g.__agentTestAnswer = "\u200b \u202e\n";
    await none("nothing to read once cleaned", test(C_OWN));
    g.__agentTestAnswer = MARK;
    as(ADMIN);
    await none("an admin's view of the account", test(C_OWN, {}, OWNER));
    as(OTHER);
    await none("a reception account", test(C_REC));
    as(OWNER);
    g.__agentTestResult = { ok: false, reason: "http_status", ms: 5 };
    await none("a failed test", test(C_OWN), false);
    g.__agentTestResult = { ok: true, ms: 42 };
    g.__duringAgentTest = () => db.execute(sql`UPDATE connectors SET url = 'https://new.example.com/hook' WHERE id = ${C_OWN}`);
    await none("the address changed while the test ran", test(C_OWN));
    // More than ten tests in this section: the counter emptied (declared).
    assert.ok((await rows(sql`DELETE FROM app_settings WHERE key = 'rate_limit:agent_reach' RETURNING key`)).length > 0, "presence: the tests were counted");
    // The demo's exact address: one of its own questions, in the test's language; near it, the general one.
    await db.execute(sql`UPDATE connectors SET url = ${SAMPLE_AGENT_URL} WHERE id = ${C_OWN}`);
    for (const l of ["fr", "en", "he"] as const) {
      const r = await test(C_OWN, { language: l });
      assert.equal((r.body.exchange as Json).question, SAMPLE_QUESTIONS[l].budget, `demo, ${l}`);
      assert.equal((g.__agentTests!.at(-1) as { question?: string }).question, SAMPLE_QUESTIONS[l].budget, "and it is the one sent");
    }
    // Never kept: no table and no console line holds the answer.
    for (const { t } of await rows<{ t: string }>(sql`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'`)) {
      assert.equal(await n(sql`SELECT count(*)::int AS n FROM ${sql.identifier(t)} x WHERE x::text LIKE ${`%${MARK}%`}`), 0, `${t}: the answer is not stored`);
    }
    assert.ok(!printed.some((l) => l.includes(MARK)), "no log line holds the answer");
    assert.ok((await eventsOf(OWNER, "connector_tested")).length >= 8, "presence: the tests' events were written");
    g.__agentTestAnswer = undefined;
    await db.execute(sql`DELETE FROM connectors WHERE id IN (${C_OWN}, ${C_REC})`);
    console.log("ok: test exchange (owner's own vox session only, never stored nor logged, the demo's own question)");
  }

  // ── 9. The decommissioned tamaravox check, vars SET ────────────────
  // TAMARAVOX_URL / TAMARAVOX_EXISTS_SECRET point at the recorder: whatever
  // it would answer, a create is never refused for it and no request leaves.
  setVoxEnv(VOX, VOX_SECRET);
  as(OTHER);
  voxSeen.length = 0;
  const foreignNot = await post(create(50));
  voxSet.add(e164(50));
  const foreignVox = await post(create(50));
  voxSet.delete(e164(50));
  assert.deepEqual([foreignNot.status, foreignNot.text], [404, JSON.stringify({ error: "number_not_found" })], "another account's number → 404");
  assert.deepEqual([foreignVox.status, foreignVox.text], [foreignNot.status, foreignNot.text], "the same response when the old host lists that number");
  const invalid = await post({ ...create(40), name: 42 });
  assert.equal(invalid.status, 400, "an invalid body → 400");
  const unsafe9 = await post(create(40, { url: "https://private.example.com/hook" }));
  assert.deepEqual([unsafe9.status, unsafe9.body.error], [400, "unsafe_url"]);
  // A number the old host lists (it would answer 200): created, not 409 tamaravox_number.
  voxSet.add(e164(40));
  const rOk = await post(create(40));
  assert.equal(rOk.status, 201, `a number the old host lists → 201: ${rOk.text.slice(0, 120)}`);
  assert.deepEqual((await rowsOf(OTHER)).map((r) => r.phone_number_id), [num(40)], "written on its number");
  voxSet.delete(e164(40));
  // The same number (now hosting OTHER's connector) through a DIFFERENT
  // account: 404 number_not_found (the number lookup is scoped to the
  // caller's own phone_numbers rows), nothing written.
  as(PAID);
  const crossBefore = await snapshot();
  const cross = await post(create(40));
  assert.deepEqual([cross.status, cross.body], [404, { error: "number_not_found" }], "another account's number already on a connector → 404 number_not_found");
  assert.equal(await snapshot(), crossBefore, "the cross-account attempt wrote nothing");
  assert.equal(await n(sql`SELECT count(*)::int AS n FROM connectors WHERE phone_number_id = ${num(40)} AND deleted_at IS NULL`), 1, "still ONE connector on that number");
  // Every former outage (the old 503 vox_check_unavailable): created.
  as(ADMIN);
  for (const [k, mode, vars, label] of [
    [53, "500", [VOX, VOX_SECRET], "the old host answers 500"],
    [54, "normal", [VOX, "mock-wrong-secret"], "a wrong secret (the old host's 401)"],
    [55, "hang", [VOX, VOX_SECRET], "the old host hangs"],
    [56, "normal", [DOWN, VOX_SECRET], "the old host down"],
  ] as const) {
    voxMode = mode;
    setVoxEnv(vars[0], vars[1]);
    const r = await post(create(k));
    assert.equal(r.status, 201, `${label} → 201 (never 503): ${r.text.slice(0, 120)}`);
    assert.equal(r.body.error, undefined);
  }
  voxMode = "normal";
  assert.equal((await rowsOf(ADMIN)).length, 4, "the four creates written");
  assert.deepEqual(voxSeen, [], "vars SET: ZERO requests to the old tamaravox host");
  assert.ok(!network.fetch.some((u) => u.includes("numbers/exists")), "no numbers/exists request anywhere");
  console.log("ok: vars SET → no request to the old tamaravox host, never refused for it (no 409 / 503)");

  // ── 10. Vars UNSET (prod today): created, no request, no alert ────────
  voxSet.add(e164(52));
  voxSeen.length = 0;
  setVoxEnv(null, null);
  for (const k of [51, 52]) {
    const r = await post(create(k));
    assert.equal(r.status, 201, `vars unset → created (${k})`);
  }
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(voxSeen.length, 0, "vars unset: the old tamaravox host never asked");
  assert.equal(await n(sql`SELECT count(*)::int AS n FROM app_settings WHERE value LIKE '%vox_check%'`), 0, "no vox_check_not_configured alert in the ledger");
  assert.ok(!printed.some((l) => /vox_check|Tamaravox number check/i.test(l)), "no vox_check log / not-configured alert printed");
  assert.equal((await rowsOf(ADMIN)).length, 6);
  voxSet.delete(e164(52));
  defaultVox();
  console.log("ok: vars unset (prod today): created, no request, no not-configured alert");

  // ── 11. Ever had a row → the legacy agent never answers again ──────────
  const { resolveCallRouteSafely } = await import("../../lib/connectors/route-load");
  const toolsOf = async (uid: string) => (await one<{ t: unknown }>(sql`SELECT tools_config AS t FROM agent_configs WHERE user_id = ${uid}`)).t;
  const routeOf = async (uid: string, phone: string | null) =>
    resolveCallRouteSafely({ accountId: uid, phone, switchOn: true, toolsConfig: await toolsOf(uid), alert: async () => undefined });
  // Never converted (no row ever): today's legacy exactly. A fresh legacy account.
  const NEVER = id(0x45);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale)
    VALUES (${NEVER}, 'never@connectors-write.example.test', 'x', 'user', 'premium', 'active', 'monthly', ${paidUntil}, true, 'fr')`);
  await db.execute(sql`UPDATE users SET products = '{"base":"reception_multi","addons":["sales","connect"]}'::jsonb WHERE id = ${NEVER}`);
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, tools_config) VALUES (${NEVER}, 'mock', '', ${tools(true, "lead", "mock-never-secret")}::jsonb)`);
  await db.execute(sql`INSERT INTO phone_numbers (id, user_id, phone_number, label, created_at) VALUES (${num(60)}, ${NEVER}, ${e164(60)}, '', now())`);
  assert.deepEqual(await routeOf(NEVER, e164(60)), { kind: "legacy" }, "never had a row → legacy");
  as(NEVER);
  const nv = await get();
  assert.deepEqual([nv.body.connectors.map((c) => c.derived), nv.body.legacyConversion], [[true], { willConvert: true, numberE164: e164(60) }], "never had a row → the derived card");

  // Converted (LEG: legacy on A + new on B) then all deleted (the product inactive).
  as(LEG);
  const [legA, legB] = await rowsOf(LEG);
  assert.equal((await del(legB.id)).status, 200);
  assert.deepEqual((await del(legA.id)).body, { error: "first_connector_active" }, "the first while active");
  await db.execute(sql`UPDATE users SET subscription_status = 'expired' WHERE id = ${LEG}`);
  assert.equal((await del(legA.id)).status, 200, "product inactive → the first is deletable");
  assert.equal(await n(sql`SELECT count(*)::int AS n FROM connectors WHERE user_id = ${LEG} AND deleted_at IS NULL`), 0);
  for (const phone of [e164(20), e164(21), null]) {
    assert.deepEqual(await routeOf(LEG, phone), { kind: "reception", accountAgentIgnored: true }, `converted then all deleted → reception (${phone ?? "web"})`);
  }
  const emptyLeg = await get();
  assert.deepEqual(emptyLeg.body.connectors, [], "the empty state, no derived card");
  assert.deepEqual(emptyLeg.body.legacyConversion, { willConvert: false, numberE164: null }, "willConvert false once a row ever existed");
  assert.equal((await patch("legacy", { name: "x", acknowledgeLegacyConversion: true })).status, 404, "PATCH legacy → 404");
  assert.equal((await test("legacy")).status, 404, "no legacy card to test");
  await db.execute(sql`UPDATE users SET subscription_status = 'active' WHERE id = ${LEG}`);
  const fresh = await post(create(20));
  assert.equal(fresh.status, 201, "a POST needs no acknowledgement: it never converts");
  assert.ok(!("legacyConvertedId" in fresh.body));
  assert.deepEqual((await rowsOf(LEG)).filter((r) => r.id !== legA.id && r.id !== legB.id).map((r) => [r.name, r.phone_number_id]), [["Bot 20", num(20)]], "only the new row: no conversion");
  assert.equal((await eventsOf(LEG, "connector_legacy_converted")).length, 1, "the one conversion, from before");
  assert.deepEqual(await routeOf(LEG, e164(21)), { kind: "reception", accountAgentIgnored: true }, "B still reception");

  // Created then deleted on an account WITHOUT a legacy agent → reception (unchanged).
  // OTHER's only connector (created on 40 by section 9).
  as(OTHER);
  const otherRows = await rowsOf(OTHER);
  assert.deepEqual(otherRows.map((r) => r.phone_number_id), [num(40)]);
  await db.execute(sql`UPDATE users SET subscription_status = 'expired' WHERE id = ${OTHER}`);
  assert.equal((await del(otherRows[0].id)).status, 200);
  assert.deepEqual(await routeOf(OTHER, e164(40)), { kind: "reception" }, "no legacy agent, created then deleted → reception");
  assert.deepEqual([(await get()).body.connectors, (await get()).body.legacyConversion], [[], { willConvert: false, numberE164: null }]);
  console.log("ok: ever had a row → no legacy again (reception everywhere, empty state, no conversion); never → legacy");

  // ── 12. A connector WITHOUT a number (the agent first, its number last) ─
  // A fresh trialing account with no number and no legacy agent.
  const DRAFT = id(0x46);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale)
    VALUES (${DRAFT}, 'draft@connectors-write.example.test', 'x', 'user', 'premium', 'trialing', 'monthly', ${paidUntil}, true, 'fr')`);
  await db.execute(sql`UPDATE users SET products = '{"base":"reception_multi","addons":["connect"]}'::jsonb WHERE id = ${DRAFT}`);
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, tools_config, primary_language) VALUES (${DRAFT}, 'mock', '', ${tools(false, "lead", null)}::jsonb, 'en')`);
  as(DRAFT);
  voxSeen.length = 0;
  const draftBody = { name: "Draft bot", url: "https://draft.example.com/hook", mode: "voice" };
  const d1 = await post(draftBody);
  assert.equal(d1.status, 201, "a create without a number → 201");
  assert.equal(typeof d1.body.generatedSecret, "string", "the secret generated as today (once)");
  const [dRow] = await rowsOf(DRAFT);
  assert.deepEqual([dRow.phone_number_id, dRow.enabled, isSealed(dRow.secret!)], [null, true, true], "numberless, enabled as today, the secret sealed");
  assert.equal((d1.body.connector as Json).numberE164, null, "the view: no number");
  assert.deepEqual([(d1.body.connector as Json).state, (d1.body.connector as Json).setupIssue], ["setup_incomplete", "no_number"], "B7: setup_incomplete / no_number, never online");
  assert.equal(voxSeen.length, 0, "no number → the old tamaravox host never asked");
  const d2 = await post({ ...draftBody, name: "Draft bot 2", phoneNumberId: null });
  assert.equal(d2.status, 201, "a trial's 2nd create (numberless too) → 201: the trial has 2 agents");
  const d3 = await post({ ...draftBody, name: "Draft bot 3", phoneNumberId: null });
  assert.deepEqual([d3.status, d3.body], [409, { error: "trial_limit" }], "the numberless ones count: a trial's 3rd create → 409 trial_limit");
  assert.equal(((await get()).body.limits as unknown as Json).used, 2, "the limits count the numberless connectors");
  g.__agentTests = [];
  g.__agentTestResult = { ok: true, ms: 42 };
  const dTest = await test(dRow.id);
  assert.deepEqual([dTest.status, dTest.body.ok], [200, true], "the test works on a numberless connector");
  assert.deepEqual(g.__agentTests, [{ url: "https://draft.example.com/hook", secret: d1.body.generatedSecret, language: "en", mode: "voice" }], "its url and secret, no number needed");
  assert.deepEqual([dTest.body.mode, dTest.body.budgetMs], ["voice", 2000], "a voice connector's test: the voice budget");
  assert.equal((await rowsOf(DRAFT)).find((r) => r.id === dRow.id)!.last_test_ok, true);
  const dPatch = await patch(dRow.id, { phoneNumberId: num(40) });
  assert.deepEqual([dPatch.status, dPatch.body.error], [400, "number_not_editable"], "attach is through the claim only");
  assert.equal((await patch(dRow.id, { name: "Draft renamed" })).status, 200, "a numberless connector is editable");
  assert.equal((await rowsOf(DRAFT)).find((r) => r.id === dRow.id)!.phone_number_id, null);
  assert.deepEqual(await routeOf(DRAFT, null), { kind: "reception" }, "web: a numberless connector never serves");
  console.log("ok: numberless create (201, counts toward the trial limit of 2, tested, number not editable, never routed)");

  // ── 13. A create needs the connect product (409 connect_not_owned) ────
  // The connect page's own rule (lib/product-menu.ts holdsEntry): the
  // product itself, a paid connect add-on, an ACTIVE connect trial, or an
  // admin-role account. The TARGET's entitlement under ?asUserId.
  const NOC = id(0x47); // paid, grandfathered (no connect), legacy agent enabled, number 70
  const OWN = id(0x48); // the connect product itself
  const TRY = id(0x49); // reception + an ACTIVE connect trial
  const EXTRA = id(0x4a); // reception_multi + a paid connect add-on
  const ENDED = id(0x4b); // reception + an ENDED connect trial
  const ADMIN2 = id(0xae); // an admin-role account, grandfathered (no connect in its entitlement)
  const seedProducts: Array<[string, string, string | null]> = [
    [NOC, "user", null],
    [OWN, "user", JSON.stringify({ base: "connect", addons: [] })],
    [TRY, "user", JSON.stringify({ base: "reception", addons: [] })],
    [EXTRA, "user", JSON.stringify({ base: "reception_multi", addons: ["connect"] })],
    [ENDED, "user", JSON.stringify({ base: "reception", addons: [] })],
    [ADMIN2, "admin", null],
  ];
  for (const [uid, role, products] of seedProducts) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale, products)
      VALUES (${uid}, ${`${uid.slice(-4)}@connectors-write.example.test`}, 'x', ${role}, 'premium', 'active', 'monthly', ${paidUntil}, true, 'fr', ${products}::jsonb)`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, tools_config, primary_language)
      VALUES (${uid}, 'mock', '', ${uid === NOC ? tools(true, "lead", "mock-noc-legacy-secret") : tools(false, "lead", null)}::jsonb, 'fr')`);
  }
  await db.execute(sql`INSERT INTO phone_numbers (id, user_id, phone_number, label, created_at) VALUES (${num(70)}, ${NOC}, ${e164(70)}, '', now())`);
  const dayMs = 86400_000;
  await db.execute(sql`INSERT INTO account_product_trials (user_id, product, started_at, ends_at, minutes_included) VALUES
    (${TRY}, 'connect', ${new Date(Date.now() - dayMs).toISOString()}, ${new Date(Date.now() + 6 * dayMs).toISOString()}, 30),
    (${ENDED}, 'connect', ${new Date(Date.now() - 9 * dayMs).toISOString()}, ${new Date(Date.now() - 2 * dayMs).toISOString()}, 30)`);
  const noConnect = { error: "connect_not_owned" };
  const ncBody = (name: string, url = "https://noconnect.example.com/hook") => ({ name, url, mode: "lead" });

  // Allowed with connect: own product, an active trial, a paid add-on (numberless creates).
  for (const [uid, label] of [[OWN, "the connect product"], [EXTRA, "a paid connect add-on"]] as const) {
    as(uid);
    const r = await post(ncBody(`Held ${label}`, "https://held.example.com/hook"));
    assert.equal(r.status, 201, `holds connect (${label}) → 201: ${r.text.slice(0, 120)}`);
  }
  // An admin via ?asUserId on a target holding connect (an active trial) → 201.
  as(ADMIN);
  const tryCreated = await post(ncBody("Held via admin", "https://held.example.com/hook"), TRY);
  assert.equal(tryCreated.status, 201, `an active connect trial, admin via ?asUserId → 201: ${tryCreated.text.slice(0, 120)}`);
  assert.deepEqual((await eventsOf(TRY, "connector_created")).map((e) => e.source), ["admin"]);

  // Refused without connect: 409, NOTHING written, no URL / DNS step.
  as(NOC);
  const nocBefore = await get();
  assert.deepEqual(
    [nocBefore.body.connectors.map((c) => c.derived), nocBefore.body.legacyConversion],
    [[true], { willConvert: true, numberE164: e164(70) }],
    "before: the legacy card is shown",
  );
  const snapNoc = await snapshot();
  const dnsBefore = network.dns.length;
  const fetchBefore = network.fetch.length;
  voxSeen.length = 0;
  for (const [label, body] of [
    ["numberless, acknowledged", { ...ncBody("No connect"), acknowledgeLegacyConversion: true }],
    ["numberless, not acknowledged", ncBody("No connect")],
    ["with its own number", { ...ncBody("No connect"), phoneNumberId: num(70), acknowledgeLegacyConversion: true }],
    ["another account's number", { ...ncBody("No connect"), phoneNumberId: num(40), acknowledgeLegacyConversion: true }],
    ["an unsafe url (connect_not_owned comes first)", { ...ncBody("No connect", "https://private.example.com/hook"), acknowledgeLegacyConversion: true }],
  ] as const) {
    const r = await post(body);
    assert.deepEqual([r.status, r.body], [409, noConnect], `no connect → 409 connect_not_owned (${label})`);
  }
  for (const [uid, label] of [[ENDED, "an ended connect trial"]] as const) {
    as(uid);
    const r = await post(ncBody("Ended"));
    assert.deepEqual([r.status, r.body], [409, noConnect], `no connect → 409 (${label})`);
  }
  as(ADMIN);
  const adminForNoc = await post({ ...ncBody("Admin for NOC"), acknowledgeLegacyConversion: true }, NOC);
  assert.deepEqual([adminForNoc.status, adminForNoc.body], [409, noConnect], "an admin via ?asUserId → the TARGET's entitlement (refused)");
  assert.equal(await snapshot(), snapNoc, "refused: nothing written (connectors, events, agent_configs, users, phone_numbers)");
  assert.equal(network.dns.length - dnsBefore, 0, "refused: no DNS lookup");
  assert.equal(network.fetch.length - fetchBefore, 0, "refused: no outbound fetch");
  assert.equal(voxSeen.length, 0, "refused: the old tamaravox host never asked");

  // Behavioural (VP): an account WITHOUT connect can't end up with a numberless
  // row hiding its legacy card: after the POSTs, the page still shows the card.
  as(NOC);
  const nocAfter = await get();
  assert.deepEqual(
    [nocAfter.body.connectors.map((c) => [c.id, c.derived]), nocAfter.body.legacyConversion],
    [[["legacy", true]], { willConvert: true, numberE164: e164(70) }],
    "after: the legacy card is still there, still convertible",
  );
  assert.equal((await rowsOf(NOC)).length, 0, "no row for NOC");
  assert.deepEqual(await routeOf(NOC, e164(70)), { kind: "legacy" }, "its calls still reach the legacy agent");

  // CLIENT_AGENT closed for the account → 409 connect_not_owned, nothing
  // written, even though it holds connect (the page shows it no brick either).
  for (const [mode, uid, label] of [
    ["admin", EXTRA, "admin-only, a non-admin holding a paid connect add-on"],
    ["off", EXTRA, "off, a non-admin holding a paid connect add-on"],
    ["off", ADMIN2, "off, an admin-role account (holds every entry)"],
  ] as const) {
    process.env.CLIENT_AGENT = mode;
    as(uid);
    const snapGate = await snapshot();
    const dnsGate = network.dns.length;
    const fetchGate = network.fetch.length;
    voxSeen.length = 0;
    const r = await post(ncBody("Gate closed", "https://held.example.com/hook"));
    assert.deepEqual([r.status, r.body], [409, noConnect], `CLIENT_AGENT ${label} → 409 connect_not_owned`);
    assert.equal(await snapshot(), snapGate, `CLIENT_AGENT ${label}: nothing written`);
    assert.equal(network.dns.length - dnsGate + network.fetch.length - fetchGate + voxSeen.length, 0, `CLIENT_AGENT ${label}: no DNS / fetch / tamaravox`);
  }
  process.env.CLIENT_AGENT = "admin";
  as(ADMIN);
  const gateAsUser = await post(ncBody("Admin for EXTRA, gate admin-only", "https://held.example.com/hook"), EXTRA);
  assert.deepEqual([gateAsUser.status, gateAsUser.body], [409, noConnect], "admin via ?asUserId, CLIENT_AGENT=admin → the TARGET's gate (a non-admin: closed)");
  process.env.CLIENT_AGENT = "all";

  // Deletable: the first connector of a GRANDFATHERED account is deletable
  // (it does not own connect: the page's rule); while it owns connect, it isn't.
  as(EXTRA);
  const [extraFirst] = await rowsOf(EXTRA);
  assert.deepEqual((await get()).body.connectors.map((c) => c.deletable), [false], "owns connect: the first connector is kept");
  // An admin via ?asUserId: the TARGET's ownership and lock (a non-admin owning connect → locked).
  as(ADMIN);
  assert.deepEqual((await get(EXTRA)).body.connectors.map((c) => c.deletable), [false], "admin via ?asUserId, target owns connect → the first is locked");
  assert.deepEqual([(await del(extraFirst.id, EXTRA)).status], [409], "admin via ?asUserId, target owns connect → DELETE 409 first_connector_active");
  as(EXTRA);
  assert.deepEqual([(await del(extraFirst.id)).status], [409], "owns connect: DELETE of the first → 409 first_connector_active");
  process.env.CLIENT_AGENT = "admin";
  assert.deepEqual((await get()).body.connectors.map((c) => c.deletable), [true], "CLIENT_AGENT closed for it: the first connector is deletable");
  process.env.CLIENT_AGENT = "all";
  await db.execute(sql`UPDATE users SET products = NULL WHERE id = ${EXTRA}`);
  assert.deepEqual((await get()).body.connectors.map((c) => c.deletable), [true], "grandfathered: the first connector is deletable");
  as(ADMIN);
  assert.deepEqual((await get(EXTRA)).body.connectors.map((c) => c.deletable), [true], "admin via ?asUserId, grandfathered target → the first is deletable");
  as(EXTRA);
  assert.equal((await del(extraFirst.id)).status, 200, "grandfathered: DELETE of the first → 200");
  assert.deepEqual((await get()).body.connectors, [], "grandfathered: the connector is gone from the page (soft-deleted)");

  // Omitted (as today): an admin-role account's OWN create holds connect.
  as(ADMIN2);
  const adminOwn = await post(ncBody("Admin own", "https://held.example.com/hook"));
  assert.equal(adminOwn.status, 201, `an admin-role account's own create → 201 (as today): ${adminOwn.text.slice(0, 120)}`);
  // The admin's OWN account owns connect, yet its first connector is not locked
  // (the lock protects the connector included in a CUSTOMER's plan): DELETE 200, live status.
  const adminRows = await rowsOf(ADMIN2);
  assert.equal(adminRows.length, 1, "the admin's account has exactly its first connector");
  const [adminFirst] = adminRows;
  assert.deepEqual((await get()).body.connectors.map((c) => c.deletable), [true], "admin's own account: the first connector is deletable");
  assert.equal((await del(adminFirst.id)).status, 200, "admin's own account, status active: DELETE of the first → 200");

  // Unchanged: an account that LOST connect still tests / edits / deletes its rows.
  as(OWN);
  const [ownRow] = await rowsOf(OWN);
  await db.execute(sql`UPDATE users SET products = ${JSON.stringify({ base: "reception", addons: [] })}::jsonb WHERE id = ${OWN}`);
  g.__agentTestResult = { ok: true, ms: 7 };
  assert.deepEqual([(await test(ownRow.id)).status], [200], "lost connect: test still works");
  assert.equal((await patch(ownRow.id, { name: "Renamed after losing connect" })).status, 200, "lost connect: PATCH still works");
  assert.equal((await rowsOf(OWN))[0].name, "Renamed after losing connect");
  const lostCreate = await post(ncBody("Another"));
  assert.deepEqual([lostCreate.status, lostCreate.body], [409, noConnect], "lost connect: a NEW create is refused");
  assert.equal((await del(ownRow.id)).status, 200, "lost connect: DELETE still works (the product no longer active)");
  console.log("ok: a create needs connect (own / trial / add-on 201; without 409 connect_not_owned, nothing written, no DNS / fetch / tamaravox; asUserId → the target's; legacy card kept; admin own 201; PATCH / DELETE / test unchanged)");

  // ── 14. connector_tested metadata: no secret, no url (behavioural) ────
  // The REAL test route on a connector with a known mock secret and a url
  // with a distinctive host / path / query; the mocked agent passes, times
  // out, then is refused. The stored events' metadata is walked value by
  // value (recursively): never a substring check on the whole JSON string.
  // The source guard in connectors-write.test.ts stays as a second line.
  const LEAK = id(0x5e); // unused by every other section
  const LEAK_URL = "https://agent-zz91.example.com/hook/p9q8?token=tok-77aa";
  const LEAK_SECRET = "mock-leak-secret-zz91-4f6b2c";
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale)
    VALUES (${LEAK}, 'leak@connectors-write.example.test', 'x', 'user', 'premium', 'active', 'monthly', ${paidUntil}, true, 'fr')`);
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, tools_config, primary_language) VALUES (${LEAK}, 'mock', '', ${tools(false, "lead", null)}::jsonb, 'fr')`);
  const [{ id: leakId }] = await rows<{ id: string }>(
    sql`INSERT INTO connectors (user_id, name, url, mode, secret, enabled) VALUES (${LEAK}, 'Leak bot', ${LEAK_URL}, 'voice', ${sealSecret(LEAK_SECRET)}, true) RETURNING id`,
  );
  as(LEAK);
  g.__agentTests = [];
  const outcomes: Array<{ ok: true; ms: number } | { ok: false; reason: string; ms?: number }> = [
    { ok: true, ms: 1234 },
    { ok: false, reason: "timeout", ms: 2000 },
    { ok: false, reason: "blocked_address" },
  ];
  for (const o of outcomes) {
    g.__agentTestResult = o;
    assert.equal((await test(leakId)).status, 200);
  }
  assert.deepEqual(
    g.__agentTests.map((c) => [c.url, c.secret, (c as { mode?: string }).mode]),
    outcomes.map(() => [LEAK_URL, LEAK_SECRET, "voice"]),
    "the agent got the url and the opened secret (so both were in hand)",
  );
  const tested = await eventsOf(LEAK, "connector_tested");
  assert.equal(tested.length, 3, "one connector_tested event per test");
  const leakUrl = new URL(LEAK_URL);
  const forbidden = [LEAK_URL, leakUrl.host, leakUrl.pathname, "p9q8", leakUrl.search, "tok-77aa", LEAK_SECRET];
  const walk = (v: unknown, at: string): void => {
    if (v === null || v === undefined || typeof v === "number" || typeof v === "boolean") return;
    if (typeof v === "string") {
      for (const f of forbidden) assert.ok(!v.includes(f), `connector_tested metadata ${at} carries ${JSON.stringify(f)}`);
      return;
    }
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${at}[${i}]`));
    if (typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        for (const f of forbidden) assert.ok(!k.includes(f), `connector_tested metadata key ${at}.${k} carries ${JSON.stringify(f)}`);
        walk(x, `${at}.${k}`);
      }
      return;
    }
    assert.fail(`unexpected metadata value type at ${at}: ${typeof v}`);
  };
  tested.forEach((e, i) => walk(e.metadata, `#${i}`));
  assert.deepEqual(
    tested.map((e) => e.metadata),
    [
      { connectorId: leakId, mode: "voice", budgetMs: 2000, ok: true, ms: 1234 },
      { connectorId: leakId, mode: "voice", budgetMs: 2000, ok: false, reason: "timeout", ms: 2000 },
      { connectorId: leakId, mode: "voice", budgetMs: 2000, ok: false, reason: "blocked_address" },
    ],
    "exactly the expected keys (ms only when measured)",
  );
  console.log("ok: connector_tested metadata (pass / timeout / blocked_address: exact keys, no secret, url, host, path or query in any value)");

  // ── 14. The demo's secret was never shown (GET [id]) ───────────────────
  {
    const { SAMPLE_AGENT_URL } = await import("../../lib/sample-agent");
    const { DEMO_SECRET_HIDDEN_SINCE } = await import("../../lib/connectors/secret-shown");
    assert.equal(new URL(SAMPLE_AGENT_URL).hostname, DEMO_HOST);
    const DEMO = id(0x4e);
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, trial_ends_at, email_verified, locale, products)
      VALUES (${DEMO}, 'demo@connectors-write.example.test', 'x', 'user', 'premium', 'trialing', now() + interval '10 days', true, 'fr', '{"base":"reception_multi","addons":["connect"]}'::jsonb)`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${DEMO}, 'mock', '', 'fr')`);
    as(DEMO);
    const never = async (cid: string) => {
      const res = await item.GET(new NextRequest(`http://localhost/api/dashboard/connectors/${cid}`), { params: Promise.resolve({ id: cid }) });
      assert.equal(res.status, 200);
      return ((await res.json()) as Json).secretNeverShown;
    };
    const made = async (name: string, url: string) => {
      const r = await post({ name, url, mode: "lead" });
      assert.equal(r.status, 201, r.text);
      return (r.body.connector as Json).id as string;
    };
    const ok = async (r: Promise<{ status: number; text: string }>) => assert.equal((await r).status, 200);
    const onDemo = await made("Demo first", SAMPLE_AGENT_URL);
    const own = await made("Own first", "https://own.example.com/hook");
    assert.deepEqual([await never(onDemo), await never(own)], [true, false], "created on the demo → true; on its own address → false");
    await ok(patch(own, { url: SAMPLE_AGENT_URL }));
    await ok(patch(own, { url: "https://own.example.com/hook" }));
    assert.equal(await never(own), false, "through the demo and back: its secret was shown at the create");
    await ok(patch(onDemo, { url: "https://mine.example.com/hook", name: "Mine now" }));
    assert.equal(await never(onDemo), true, "their own address saved over the demo's → still true on every read");
    const created = sql`event = 'connector_created' AND metadata->>'connectorId' = ${onDemo}`;
    await db.execute(sql`UPDATE events SET created_at = ${DEMO_SECRET_HIDDEN_SINCE}::timestamptz - interval '1 second' WHERE ${created}`);
    assert.equal(await never(onDemo), false, "made while the set-up still showed the demo's secret → false");
    await db.execute(sql`UPDATE events SET created_at = now(), event = 'mock_missing' WHERE ${created}`);
    assert.equal(await never(onDemo), false, "no event → false");
    await db.execute(sql`UPDATE events SET event = 'connector_created' WHERE event = 'mock_missing'`);
    assert.equal(await never(onDemo), true);
    await ok(patch(own, { rotateSecret: true }));
    assert.equal(await never(onDemo), true, "another agent's new secret changes nothing here");
    await ok(patch(onDemo, { rotateSecret: true }));
    assert.equal(await never(onDemo), false, "regenerated → false");
    await ok(patch(onDemo, { name: "Later" }));
    assert.equal(await never(onDemo), false, "and it stays false");
    console.log("ok: GET [id] secretNeverShown (demo, own address, regenerated, older agent, missing event)");
  }

  const allEvents = (await rows<{ t: string }>(sql`SELECT coalesce(string_agg(message || coalesce(metadata::text, ''), ' '), '') AS t FROM events`))[0].t;
  assert.ok(!allEvents.includes(VOX_SECRET) && !allEvents.includes("mock-vox-webhook-secret") && !allEvents.includes("numbers/exists"), "events carry no vox secret, body or URL");
  assert.deepEqual(voxSeen, [], "the whole run: ZERO requests to the old tamaravox host");
  assert.equal(await n(sql`SELECT count(*)::int AS n FROM app_settings WHERE value LIKE '%vox_check%'`), 0, "the whole run: no vox_check alert key in the ledger");
  assert.ok(!printed.some((l) => /vox_check|Tamaravox number check/i.test(l)), "the whole run: no vox_check log / not-configured alert printed");
  fakeVox.close();
  assert.deepEqual(network.fetch, [], "no fetch left the process");
  assert.ok(network.dns.every((h) => h.endsWith(".example.com") || h === DEMO_HOST), "DNS only for mock example.com names and the demo's (answered here)");
  console.log("ALL CONNECTORS WRITE DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

// The five reception-only routes against a THROWAWAY Postgres, through the
// REAL handlers (lib/api/site-guard.ts receptionOnlyRefusal):
//   PUT  /api/dashboard/config                      (greeting render)
//   POST /api/dashboard/scan-website                (crawl + OpenAI)
//   POST /api/dashboard/notifications/whatsapp-test (WhatsApp send)
//   POST /api/dashboard/call-me                     (outbound call)
//   POST /api/dashboard/tools/client-agent/test     (POST to a client URL)
// 1. For each route, with the switches CALL_ME / CLIENT_AGENT UNSET and SET
//    ("all"), and with SITES_LIVE / SITE_HOSTS unset and prod-like
//    (SITES_LIVE=vox + every host):
//      a vox tenant and a leads tenant → 404, empty body, no-store; NOTHING
//        done: every table byte-identical, no render / crawl / send / dial /
//        client POST recorded;
//      a reception tenant, an admin on its own account, an admin acting
//        ?asUserId= on the vox and on the leads account → today's answer and
//        side effect (config PUT has no ?asUserId: admins edit tenants through
//        /api/admin/configs, so the admin case is its own account).
// 2. The website scan's DB rate limit (lib/website-scan/scan-limits.ts):
//    5 per TARGET account per hour, for every account: 5 pass, the 6th → 429
//    rate_limited + Retry-After, nothing crawled; another account unaffected;
//    an admin acting ?asUserId= on the limited account → 429 too (counted on
//    the target); its own account → 200; once the window has passed for the
//    oldest scan, one more passes, then 429 again.
// 3. users.site is never NULL on a new account: the column is NOT NULL with
//    the default 'reception' (a NULL insert is refused); the only inserts
//    into users in app / lib / scripts are lib/auth/provision-tenant.ts
//    (site: input.site, a required Site), lib/db/seed.ts (site:
//    "reception") and lib/voice-try/account.ts (the vox voice try's fixed
//    account, site: "vox"); the e-mail sign-up and the Google sign-up write the site
//    they run on: vox, reception, and leads when SITES_LIVE names it (leads
//    closed → refused, no row).
// Test data the suite PROVOKES (declared): every account / config / number is
// seeded by SQL; between passes the suite DELETEs the call_me_started events
// (the 2-min call-me cooldown) and the "rate_limit:website_scan" /
// "rate_limit:whatsapp_test" app_settings ledgers; section 2 REWRITES the
// website_scan ledger (the oldest scan moved one hour + 1 s back) to end its
// window; section 3 attempts an INSERT with site NULL (refused, nothing written)
// and creates sign-up accounts (example.com).
// The session and every side effect are module doubles
// (fixtures/vox-reception-routes/hooks.mjs): no OpenAI, no crawl, no
// WhatsApp, no LiveKit / Twilio, no fetch to a client URL, no e-mail.
// Plain `npm test` skips it. Run it with:  bash scripts/vox-reception-routes-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com, +1555).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const url = process.env.VOX_ROUTES_DB_TEST_URL;
if (!url) {
  console.log("skip: vox reception routes DB part (no VOX_ROUTES_DB_TEST_URL — see scripts/vox-reception-routes-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /HYP|^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|SITE_HOSTS|SITES_LIVE|CALL_ME|CLIENT_AGENT|AUTH_URL/i.test(k))) {
  throw new Error("refusing to run with provider env or switches set (the suite sets its own mock values)");
}
if (!(globalThis as { __voxRoutesHooks?: boolean }).__voxRoutesHooks) throw new Error("module hooks missing: run through scripts/vox-reception-routes-db.sh");
process.env.DATABASE_URL = url;
// VP 17/12: one trial per e-mail fails CLOSED without TRIAL_EMAIL_KEY (a
// verified account's trial is DEFERRED). A run-time key keeps this suite's
// sign-ups on today's fresh trial (no trial_history row exists here).
// Random, never printed.
process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

type Effect = { kind: string; detail: Record<string, unknown> };
const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null; __voxRoutesEffects?: Effect[] };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0x7a00);
const REC = id(0x7a01);
const REC2 = id(0x7a02);
const VOX = id(0x7a03);
const LEADS = id(0x7a04);
const OWNER: Record<string, string> = {
  [ADMIN]: "+15550017000",
  [REC]: "+15550017001",
  [REC2]: "+15550017002",
  [VOX]: "+15550017003",
  [LEADS]: "+15550017004",
};
const FROM: Record<string, string> = {
  [ADMIN]: "+15550017100",
  [REC]: "+15550017101",
  [REC2]: "+15550017102",
  [VOX]: "+15550017103",
  [LEADS]: "+15550017104",
};
const B = "http://localhost";
const HOSTS = "reception=aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const ROOT = new URL("../../", import.meta.url).pathname;

const tools = {
  version: 1,
  booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
  contacts: { enabled: true },
  transfer: { enabled: false, when: "always" },
  orders: { enabled: false, ask: "" },
  clientAgent: { enabled: true, url: "https://agent.example.com/hook", mode: "lead", secret: null },
};

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const configRoute = await import("../../app/api/dashboard/config/route");
  const scanRoute = await import("../../app/api/dashboard/scan-website/route");
  const waRoute = await import("../../app/api/dashboard/notifications/whatsapp-test/route");
  const callMeRoute = await import("../../app/api/dashboard/call-me/route");
  const caTestRoute = await import("../../app/api/dashboard/tools/client-agent/test/route");
  const { WEBSITE_SCAN_LIMITS } = await import("../../lib/website-scan/scan-limits");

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
  const effects = () => g.__voxRoutesEffects ?? [];
  const clearEffects = () => {
    g.__voxRoutesEffects = [];
  };
  // The fire-and-forget greeting render and the streamed scan settle on later ticks.
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };

  // ── Seed ────────────────────────────────────────────────────────────────
  const ALL = [ADMIN, REC, REC2, VOX, LEADS];
  await db.execute(sql`INSERT INTO users (id, email, password_hash, display_name, role, subscription_plan, subscription_status, email_verified, site) VALUES
    (${ADMIN}, 'admin@voxroutes.example.com', 'x', 'Mock Admin', 'admin', 'premium', 'active', true, 'reception'),
    (${REC}, 'rec@voxroutes.example.com', 'x', 'Mock Rec', 'user', 'premium', 'active', true, 'reception'),
    (${REC2}, 'rec2@voxroutes.example.com', 'x', 'Mock Rec2', 'user', 'premium', 'active', true, 'reception'),
    (${VOX}, 'vox@voxroutes.example.com', 'x', 'Mock Vox', 'user', 'premium', 'active', true, 'vox'),
    (${LEADS}, 'leads@voxroutes.example.com', 'x', 'Mock Leads', 'user', 'premium', 'active', true, 'leads')`);
  for (const u of ALL) {
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, owner_whatsapp, tools_config)
      VALUES (${u}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'en', ${OWNER[u]}, ${JSON.stringify(tools)}::jsonb)`);
    await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${u}, ${FROM[u]})`);
  }
  const resetLedgers = async () => {
    await db.execute(sql`DELETE FROM app_settings WHERE key IN ('rate_limit:website_scan', 'rate_limit:whatsapp_test')`);
    await db.execute(sql`DELETE FROM events WHERE event = 'call_me_started'`);
  };

  type Answer = { status: number; text: string; headers: Headers };
  type RouteCase = {
    name: string;
    run: (query: string) => Promise<Answer>;
    /** The side effect kind a pass records. */
    kind: string;
    /** No ?asUserId: the admin case is its own account only. */
    ownOnly?: boolean;
  };
  let n = 0;
  const send = async (handler: (req: InstanceType<typeof NextRequest>) => Promise<Response>, path: string, method: string, body: unknown): Promise<Answer> => {
    const res = await handler(
      new NextRequest(`${B}${path}`, { method, body: JSON.stringify(body), headers: { "content-type": "application/json", "x-real-ip": "203.0.113.9" } }),
    );
    const text = await res.text();
    await settle();
    return { status: res.status, text, headers: res.headers };
  };
  const ROUTES: RouteCase[] = [
    {
      name: "config PUT",
      kind: "greeting",
      ownOnly: true,
      run: (q) => send(configRoute.PUT as never, `/api/dashboard/config${q}`, "PUT", { agentName: `Mock ${++n}` }),
    },
    {
      name: "scan-website POST",
      kind: "scan",
      run: (q) => send(scanRoute.POST as never, `/api/dashboard/scan-website${q}`, "POST", { url: "https://shop.example.com" }),
    },
    {
      name: "whatsapp-test POST",
      kind: "whatsapp",
      run: (q) => send(waRoute.POST as never, `/api/dashboard/notifications/whatsapp-test${q}`, "POST", {}),
    },
    {
      name: "call-me POST",
      kind: "dial",
      run: (q) => send(callMeRoute.POST as never, `/api/dashboard/call-me${q}`, "POST", {}),
    },
    {
      name: "client-agent/test POST",
      kind: "clientAgent",
      run: (q) => send(caTestRoute.POST as never, `/api/dashboard/tools/client-agent/test${q}`, "POST", {}),
    },
  ];

  // Today's answer for an allowed session (reception tenant / admin).
  const expected = (route: RouteCase, o: { switchesSet: boolean; prodLike: boolean; targetIsReceptionTenant: boolean }) => {
    if (route.name === "call-me POST" && !o.switchesSet) return { status: 403, error: "call_me_disabled" };
    if (route.name === "client-agent/test POST") {
      // SITE11: the legacy card is not offered on a reception non-admin account once vox is live.
      if (o.prodLike && o.targetIsReceptionTenant) return { status: 409, error: "wrong_site" };
      if (!o.switchesSet) return { status: 403, error: "client_agent_disabled" };
    }
    return { status: 200, error: null };
  };

  // ── 1. Refused for vox / leads; unchanged for reception and admins ──────
  let refusedChecks = 0;
  let allowedChecks = 0;
  for (const prodLike of [false, true]) {
    setEnv("SITES_LIVE", prodLike ? "vox" : undefined);
    setEnv("SITE_HOSTS", prodLike ? HOSTS : undefined);
    for (const switchesSet of [false, true]) {
      setEnv("CALL_ME", switchesSet ? "all" : undefined);
      setEnv("CLIENT_AGENT", switchesSet ? "all" : undefined);
      await resetLedgers();
      const label = `${prodLike ? "SITES_LIVE=vox" : "SITES_LIVE unset"}, switches ${switchesSet ? "SET" : "UNSET"}`;
      for (const route of ROUTES) {
        // a) vox and leads tenants: 404, nothing done.
        for (const who of [VOX, LEADS]) {
          as(who);
          clearEffects();
          const before = await allTables();
          const a = await route.run("");
          assert.equal(a.status, 404, `${route.name} ${who === VOX ? "vox" : "leads"} (${label})`);
          assert.equal(a.text, "", "empty body");
          assert.equal(a.headers.get("cache-control"), "no-store");
          assert.deepEqual(effects(), [], `${route.name}: no side effect for a ${who === VOX ? "vox" : "leads"} session`);
          assert.deepEqual(changed(before, await allTables()), [], `${route.name}: no table changed`);
          refusedChecks++;
        }
        // b) allowed sessions: today's answer and side effect.
        const cases: Array<{ session: string; target: string; query: string }> = [
          { session: REC, target: REC, query: "" },
          { session: ADMIN, target: ADMIN, query: "" },
          ...(route.ownOnly
            ? []
            : [
                { session: ADMIN, target: VOX, query: `?asUserId=${VOX}` },
                { session: ADMIN, target: LEADS, query: `?asUserId=${LEADS}` },
              ]),
        ];
        for (const c of cases) {
          as(c.session);
          clearEffects();
          const a = await route.run(c.query);
          const want = expected(route, { switchesSet, prodLike, targetIsReceptionTenant: c.target === REC });
          const who = `${route.name} session ${c.session === ADMIN ? "admin" : "reception"} → ${c.target === ADMIN || c.target === REC ? "own" : c.target === VOX ? "vox" : "leads"} (${label})`;
          assert.equal(a.status, want.status, `${who}: ${a.text}`);
          const kinds = effects().filter((e) => e.kind === route.kind);
          if (want.status === 200) {
            assert.equal(kinds.length, 1, `${who}: one ${route.kind}`);
            const d = kinds[0].detail;
            if (route.kind === "whatsapp") assert.equal(d.to, OWNER[c.target], `${who}: sent to the target's saved number`);
            else if (route.kind === "dial") {
              assert.equal(d.userId, c.target);
              assert.equal(d.phoneNumber, OWNER[c.target]);
              assert.equal(d.fromNumber, FROM[c.target]);
            } else if (route.kind === "clientAgent") assert.equal(d.url, tools.clientAgent.url);
            else assert.equal(d.userId, c.target, `${who}: for the target account`);
          } else {
            assert.equal(JSON.parse(a.text).error, want.error, who);
            assert.equal(kinds.length, 0, `${who}: no ${route.kind}`);
          }
          allowedChecks++;
        }
      }
      console.log(`ok: 5 routes, ${label}: vox + leads tenants 404 with nothing done; reception / admin unchanged`);
    }
  }
  // The config PUT wrote for the allowed sessions only.
  const names = await rows(sql`SELECT user_id, agent_name FROM agent_configs ORDER BY user_id`);
  for (const r of names) {
    if (r.user_id === VOX || r.user_id === LEADS || r.user_id === REC2) assert.equal(r.agent_name, "Mock", `${String(r.user_id)} untouched`);
    else assert.notEqual(r.agent_name, "Mock", `${String(r.user_id)} written by its own PUT`);
  }
  setEnv("SITES_LIVE", undefined);
  setEnv("SITE_HOSTS", undefined);
  setEnv("CALL_ME", undefined);
  setEnv("CLIENT_AGENT", undefined);

  // ── 1b. Call-me refuses BEFORE dialling what the agent would refuse ─────
  //    (lib/call-me-gate.ts: the inbound gate's rule). REC's status is
  //    rewritten per case (declared), then restored to active.
  {
    setEnv("CALL_ME", "all");
    const callMe = ROUTES.find((r) => r.name === "call-me POST")!;
    const callMeCase = async (label: string, setup: ReturnType<typeof sql>, want: { status: number; error?: string }) => {
      await db.execute(setup);
      await resetLedgers();
      as(REC);
      clearEffects();
      const a = await callMe.run("");
      const dials = effects().filter((e) => e.kind === "dial").length;
      assert.equal(a.status, want.status, `call-me ${label}: ${a.text}`);
      if (want.error) assert.equal(JSON.parse(a.text).error, want.error, `call-me ${label}`);
      assert.equal(dials, want.status === 200 ? 1 : 0, `call-me ${label}: ${want.status === 200 ? "one dial" : "no dial"}`);
    };
    await callMeCase("trial_paused", sql`UPDATE users SET subscription_status = 'trial_paused', trial_ends_at = now() - interval '1 day', paid_until = NULL WHERE id = ${REC}`, { status: 403, error: "trial_exhausted" });
    await callMeCase("trialing, past its end", sql`UPDATE users SET subscription_status = 'trialing', trial_ends_at = now() - interval '1 hour' WHERE id = ${REC}`, { status: 403, error: "trial_exhausted" });
    await callMeCase("trialing, within its limits", sql`UPDATE users SET subscription_status = 'trialing', trial_ends_at = now() + interval '5 days' WHERE id = ${REC}`, { status: 200 });
    await db.execute(sql`INSERT INTO calls (user_id, duration_seconds) VALUES (${REC}, 6000)`);
    await callMeCase("trialing, minutes used up", sql`UPDATE users SET subscription_status = 'trialing' WHERE id = ${REC}`, { status: 403, error: "trial_exhausted" });
    await db.execute(sql`DELETE FROM calls WHERE user_id = ${REC} AND duration_seconds = 6000`);
    await callMeCase("expired within the grace", sql`UPDATE users SET subscription_status = 'expired', trial_ends_at = NULL, paid_until = now() - interval '1 day' WHERE id = ${REC}`, { status: 200 });
    await callMeCase("expired past the grace", sql`UPDATE users SET paid_until = now() - interval '4 days' WHERE id = ${REC}`, { status: 403, error: "subscription_expired" });
    await callMeCase("expired without paid_until", sql`UPDATE users SET paid_until = NULL WHERE id = ${REC}`, { status: 403, error: "subscription_expired" });
    await callMeCase("active", sql`UPDATE users SET subscription_status = 'active', paid_until = NULL WHERE id = ${REC}`, { status: 200 });
    await resetLedgers();
    setEnv("CALL_ME", undefined);
    console.log("ok: call-me refuses before dialling: paused / ended / out of minutes → 403 trial_exhausted, expired past grace / no paid_until → 403 subscription_expired (0 dials); running trial / expired in grace / active dial");
  }

  // ── 2. The website scan's rate limit ────────────────────────────────────
  assert.deepEqual({ ...WEBSITE_SCAN_LIMITS }, { bucket: "website_scan", windowMs: 3_600_000, perAccount: 5, global: 100 });
  await resetLedgers();
  const scan = ROUTES[1];
  const scans = () => effects().filter((e) => e.kind === "scan").length;
  as(REC);
  for (let i = 1; i <= 5; i++) {
    clearEffects();
    assert.equal((await scan.run("")).status, 200, `scan ${i} of 5`);
    assert.equal(scans(), 1);
  }
  clearEffects();
  const over = await scan.run("");
  assert.equal(over.status, 429, "the 6th scan in the hour");
  assert.deepEqual(JSON.parse(over.text), { error: "rate_limited", scope: "account" });
  assert.ok(Number(over.headers.get("retry-after")) > 0, "Retry-After");
  assert.equal(scans(), 0, "nothing crawled, no OpenAI call");
  as(REC2);
  clearEffects();
  assert.equal((await scan.run("")).status, 200, "another account is unaffected");
  as(ADMIN);
  clearEffects();
  assert.equal((await scan.run(`?asUserId=${REC}`)).status, 429, "an admin acting for the limited account is counted on it");
  assert.equal(scans(), 0);
  assert.equal((await scan.run("")).status, 200, "the admin's own account has its own count");
  // The oldest of REC's scans leaves the window (moved one hour + 1 s back).
  const [{ value }] = await rows(sql`SELECT value FROM app_settings WHERE key = 'rate_limit:website_scan'`);
  const ledger = JSON.parse(String(value)) as Record<string, number[]>;
  assert.equal(ledger[REC].length, 5);
  const [{ now_ms }] = await rows(sql`SELECT (extract(epoch from clock_timestamp()) * 1000)::bigint AS now_ms`);
  ledger[REC] = [...ledger[REC]].sort((a, b) => a - b);
  ledger[REC][0] = Number(now_ms) - WEBSITE_SCAN_LIMITS.windowMs - 1000;
  await db.execute(sql`UPDATE app_settings SET value = ${JSON.stringify(ledger)} WHERE key = 'rate_limit:website_scan'`);
  as(REC);
  clearEffects();
  assert.equal((await scan.run("")).status, 200, "the window's end frees one scan");
  assert.equal(scans(), 1);
  clearEffects();
  assert.equal((await scan.run("")).status, 429, "then the limit holds again");
  assert.equal(scans(), 0);
  // A vox session never reaches the counter.
  as(VOX);
  const ledgerBefore = await md5("app_settings");
  assert.equal((await scan.run("")).status, 404);
  assert.equal(await md5("app_settings"), ledgerBefore, "a refused vox scan is not counted");
  console.log("ok: website scan 5 per target account per hour (admins included), 429 with nothing crawled, window end frees one");

  // ── 3. users.site is never NULL on a new account ────────────────────────
  const [col] = await rows(sql`SELECT is_nullable, column_default FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'site'`);
  assert.equal(col.is_nullable, "NO", "users.site is NOT NULL");
  assert.match(String(col.column_default), /^'reception'/, "users.site defaults to 'reception'");
  await assert.rejects(
    db.execute(sql`INSERT INTO users (id, email, password_hash, site) VALUES (${id(0x7aff)}, 'null-site@voxroutes.example.com', 'x', NULL)`),
    (e: unknown) => {
      for (let x = e as { cause?: unknown; code?: string } | undefined; x; x = x.cause as typeof x) if (x.code === "23502") return true;
      return false;
    },
    "a NULL site is refused by the database",
  );
  assert.equal((await rows(sql`SELECT count(*)::int AS n FROM users WHERE email = 'null-site@voxroutes.example.com'`))[0].n, 0);

  // Every insert into users in the app, lib and scripts (tests excluded).
  const walk = (dir: string): string[] =>
    readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && /\.(ts|tsx|mjs|js)$/.test(e.name))
      .map((e) => relative(ROOT, join(e.parentPath ?? (e as unknown as { path: string }).path, e.name)))
      .filter((f) => !f.includes("node_modules") && !f.startsWith("scripts/tests/"));
  const SOURCES = [...walk("app"), ...walk("lib"), ...walk("scripts"), "auth.ts"];
  const inserters = SOURCES.filter((f) => /\.insert\(\s*(?:schema\.)?users\s*\)|insert\s+into\s+"?users"?[\s(]/i.test(readFileSync(join(ROOT, f), "utf8"))).sort();
  assert.deepEqual(inserters, ["lib/auth/provision-tenant.ts", "lib/db/seed.ts", "lib/voice-try/account.ts", "scripts/migrate.mjs"], "the only inserts into users");
  // The vox voice try's fixed account (#669): it writes site "vox" explicitly, never the column default.
  assert.match(readFileSync(join(ROOT, "lib/voice-try/account.ts"), "utf8"), /site: "vox"/, "the try account's insert writes site vox");
  // scripts/migrate.mjs creates the ADMIN_EMAIL admin on reception: its insert
  // omits site, so it takes the column default 'reception' (never NULL), the
  // site its lookup reads.
  const migrateSrc = readFileSync(join(ROOT, "scripts/migrate.mjs"), "utf8");
  assert.match(migrateSrc, /insert into users \(email, password_hash, role, display_name\)/, "the admin bootstrap insert (default site)");
  assert.match(migrateSrc, /from users where site = 'reception' and lower\(email\)/, "the admin bootstrap is a reception account");
  assert.match(readFileSync(join(ROOT, "lib/auth/provision-tenant.ts"), "utf8"), /\n\s+site: input\.site,\n/, "provisionTenant writes input.site");
  assert.match(readFileSync(join(ROOT, "lib/db/seed.ts"), "utf8"), /site: "reception",/, "the seed writes its site");

  // The real sign-up paths write the site they run on.
  const { googleSignIn } = await import("../../lib/auth/google-sign-in");
  const { signupDeps } = await import("../../lib/verification-limits/deps");
  const { signupWithEmail } = await import("../../lib/verification-limits/signup");
  type Site = "reception" | "vox" | "leads";
  const siteOf = async (email: string) => (await rows(sql`SELECT site FROM users WHERE email = ${email}`)).map((r) => r.site);
  const store = (cookies: Record<string, string> = {}) => ({
    get: (k: string) => (k in cookies ? { value: cookies[k] } : undefined),
    delete: (k: string) => void delete cookies[k],
  });
  const PER_HOST = { SITE_HOSTS: HOSTS };
  let ip = 20;
  const emailSignup = (site: Site, email: string) =>
    signupWithEmail(
      { email, locale: "en", ip: `198.51.100.${ip++}` },
      {
        ...signupDeps,
        site: async () => site,
        senderReady: () => true,
        send: async () => ({ ok: true as const }),
        sendOwnerNotice: async () => ({ ok: true as const }),
        log: async () => {},
      },
    );
  const google = (site: Site, email: string) =>
    googleSignIn(
      { account: { provider: "google" }, profile: { email, name: "Mock User", email_verified: true } as { email: string; name: string } },
      store({ signup_plan: "starter", signup_locale: "en" }),
      { site: async () => site, senderReady: () => true, env: PER_HOST },
    );
  for (const site of ["vox", "reception"] as const) {
    const e1 = `email-${site}@voxroutes.example.com`;
    assert.equal((await emailSignup(site, e1)).ok, true, `e-mail sign-up on ${site}`);
    assert.deepEqual(await siteOf(e1), [site], `the e-mail sign-up writes site = ${site}`);
    const e2 = `google-${site}@voxroutes.example.com`;
    assert.equal(await google(site, e2), true, `Google sign-up on ${site}`);
    assert.deepEqual(await siteOf(e2), [site], `the Google sign-up writes site = ${site}`);
  }
  // Leads closed (SITES_LIVE unset): refused, no row.
  assert.equal((await emailSignup("leads", "email-leads-closed@voxroutes.example.com")).ok, false);
  assert.equal(await google("leads", "google-leads-closed@voxroutes.example.com"), false);
  assert.deepEqual(await siteOf("email-leads-closed@voxroutes.example.com"), []);
  assert.deepEqual(await siteOf("google-leads-closed@voxroutes.example.com"), []);
  // Leads open (SITES_LIVE=leads).
  setEnv("SITES_LIVE", "leads");
  assert.equal((await emailSignup("leads", "email-leads@voxroutes.example.com")).ok, true);
  assert.deepEqual(await siteOf("email-leads@voxroutes.example.com"), ["leads"], "the e-mail sign-up writes site = leads");
  assert.equal(await google("leads", "google-leads@voxroutes.example.com"), true);
  assert.deepEqual(await siteOf("google-leads@voxroutes.example.com"), ["leads"], "the Google sign-up writes site = leads");
  setEnv("SITES_LIVE", undefined);
  assert.equal((await rows(sql`SELECT count(*)::int AS n FROM users WHERE site IS NULL`))[0].n, 0);
  console.log("ok: users.site NOT NULL; only provisionTenant / the seed insert users; e-mail + Google sign-ups write vox / reception / leads");

  console.log(`vox-reception-routes-db: ${refusedChecks} refusals (nothing done), ${allowedChecks} unchanged answers`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

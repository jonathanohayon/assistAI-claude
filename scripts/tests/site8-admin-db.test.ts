// SITE8 against a THROWAWAY Postgres, through the real routes and libs:
//   1. the users list (lib/admin/users-list.ts): ?site= keeps one site's
//      accounts; the search is NOT scoped: the same e-mail on three sites
//      returns three rows, each with its site; both filters combine;
//   2. an admin signed in on RECEPTION (Host reception.example.com) acting
//      with ?asUserId= on a VOX account, then on a LEADS account: the test
//      e-mail and the recap confirmation code go out from THAT site's
//      sender, every link they carry is on THAT site's origin; never
//      reception's sender, never a reception link (the admin's own session,
//      GET /api/dashboard/me, is a reception account);
//   3. EMAIL_FROM_VOX unset: the vox e-mail is REFUSED (nothing sent to the
//      account, no fallback to reception's sender), one site alert;
//   4. no cross-site leakage: POST /api/admin/numbers and POST
//      /api/admin/demo-user answer 409 wrong_site for a vox / leads account
//      (nothing written), still work for a reception account;
//   5. the admin payloads describing an account carry its site (PATCH
//      /api/admin/users/[id], GET /api/admin/internal-tenants-status).
// The session (@/auth) and the e-mail SDK (resend) are module doubles; fetch
// is replaced by a recorder that refuses: nothing leaves the process.
// Plain `npm test` skips it. Run it with:  bash scripts/site8-admin-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read from
// the shell. Mock data only (example.com, +1555). Dynamic imports only after
// the env checks.

import assert from "node:assert/strict";

const url = process.env.SITE8_DB_TEST_URL;
if (!url) {
  console.log("skip: SITE8 admin DB part (no SITE8_DB_TEST_URL — see scripts/site8-admin-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|CAMPAIGN_DISPATCH|CLIENT_AGENT|AUTH_URL|NEXTAUTH_URL/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (process.env.RESEND_API_KEY !== "re_site8_mock_key") throw new Error("the e-mail key must be the suite's mock value");
if (!(globalThis as { __site8Hooks?: boolean }).__site8Hooks) throw new Error("module hooks missing: run through scripts/site8-admin-db.sh");
process.env.DATABASE_URL = url;

type SentMail = { from: string; to: string[]; subject: string; text?: string; html?: string };
const g = globalThis as {
  __campgateSession?: { user: { id: string; email?: string } } | null;
  __site8Mail?: SentMail[];
};
const fetched: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  fetched.push(String(input));
  throw new Error("network disabled in site8-admin-db");
}) as typeof fetch;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0x8ad);
const RECEPTION = id(0x801);
const VOX = id(0x802);
const LEADS = id(0x803);
const OTHER_VOX = id(0x804);
const SHARED_EMAIL = "owner@example.com";
const ORIGIN = {
  reception: "https://reception.example.com",
  vox: "https://vox.example.com",
  leads: "https://leads.example.com",
} as const;
const SENDER = {
  reception: "Reception <reception@reception.example.com>",
  vox: "Vox <vox@vox.example.com>",
  leads: "Leads <leads@leads.example.com>",
} as const;
const RECEPTION_HOST = "reception.example.com";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { users, phoneNumbers } = await import("../../lib/db/schema");
  const { adminUsersWhere, parseAdminUsersQuery } = await import("../../lib/admin/users-list");
  const { siteEmailDeps } = await import("../../lib/site-email");
  const { RECEPTION_PUBLIC_ORIGIN } = await import("../../lib/site-url");
  const emailTestRoute = await import("../../app/api/dashboard/notifications/email-test/route");
  const codeRoute = await import("../../app/api/dashboard/notifications/email/code/route");
  const meRoute = await import("../../app/api/dashboard/me/route");
  const numbersRoute = await import("../../app/api/admin/numbers/route");
  const demoRoute = await import("../../app/api/admin/demo-user/route");
  const adminUserRoute = await import("../../app/api/admin/users/[userId]/route");
  const tenantsStatusRoute = await import("../../app/api/admin/internal-tenants-status/route");
  const { getDemoUserId } = await import("../../lib/settings");

  const exec = (q: ReturnType<typeof sql>) => db.execute(q);
  const alerts: string[] = [];
  siteEmailDeps.alert = async (a) => {
    alerts.push(a.key);
    return true;
  };
  siteEmailDeps.log = () => {};

  // ── Setup ────────────────────────────────────────────────────────────
  // The same e-mail on the three sites needs the global e-mail unique gone:
  // dropped here in this throwaway DB only (SITE9 drops it for real; IF
  // EXISTS so the suite stays green once SITE9 is on main).
  await exec(sql`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_unique`);
  await exec(sql`DELETE FROM events`);
  await exec(sql`DELETE FROM users`);
  await exec(sql`INSERT INTO users (id, email, password_hash, role, site, display_name) VALUES
    (${ADMIN}, 'admin@example.com', 'x', 'admin', 'reception', 'Admin'),
    (${RECEPTION}, ${SHARED_EMAIL}, 'x', 'user', 'reception', 'Owner reception'),
    (${VOX}, ${SHARED_EMAIL}, 'x', 'user', 'vox', 'Owner vox'),
    (${LEADS}, ${SHARED_EMAIL}, 'x', 'user', 'leads', 'Owner leads'),
    (${OTHER_VOX}, 'other@example.com', 'x', 'user', 'vox', 'Other vox')`);
  await exec(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, owner_recap_email) VALUES
    (${RECEPTION}, 'x', 'x', 'recap-reception@example.com'),
    (${VOX}, 'x', 'x', 'recap-vox@example.com'),
    (${LEADS}, 'x', 'x', 'recap-leads@example.com')`);
  const resetLimits = () => exec(sql`DELETE FROM app_settings WHERE key LIKE 'rate_limit:%'`);
  console.log("ok: setup (the same e-mail on three sites)");

  // ── 1. The users list ────────────────────────────────────────────────
  const list = async (params: Record<string, string>) =>
    (await db.select({ id: users.id, site: users.site }).from(users).where(adminUsersWhere(parseAdminUsersQuery(params))).orderBy(users.id))
      .map((r) => `${r.site}:${r.id}`);
  assert.deepEqual(await list({ site: "vox" }), [`vox:${VOX}`, `vox:${OTHER_VOX}`]);
  assert.deepEqual(await list({ site: "leads" }), [`leads:${LEADS}`]);
  assert.deepEqual(
    await list({ q: "OWNER@example.com" }),
    [`reception:${RECEPTION}`, `vox:${VOX}`, `leads:${LEADS}`],
    "the search returns the same e-mail on every site, each row with its site",
  );
  assert.deepEqual(await list({ q: "owner@", site: "vox" }), [`vox:${VOX}`], "site + search combine");
  assert.deepEqual(await list({ q: "Owner leads" }), [`leads:${LEADS}`], "the display name is searched too");
  assert.deepEqual(await list({ q: "%" }), [], "a typed % is literal");
  assert.deepEqual(await list({ site: "nope" }), (await list({})), "an unknown site lists every account");
  assert.equal((await list({})).length, 5);
  console.log("ok: 1. the list's site filter and its cross-site search");

  // ── 2. Admin on reception, asUserId = vox / leads ────────────────────
  g.__campgateSession = { user: { id: ADMIN, email: "admin@example.com" } };
  const req = (path: string, init: { method?: string; body?: unknown } = {}) =>
    new NextRequest(`http://${RECEPTION_HOST}${path}`, {
      method: init.method ?? "GET",
      headers: { host: RECEPTION_HOST, "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  // The admin's own session is a RECEPTION account (GET /api/dashboard/me is
  // the session's account only, never ?asUserId).
  const me = await meRoute.GET();
  assert.equal(me.status, 200);
  assert.equal(((await me.json()) as { site: string }).site, "reception", "the admin acts from a reception session");
  const urlsOf = (m: SentMail) => [...`${m.text ?? ""}\n${m.html ?? ""}`.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((x) => x[0]);

  for (const [site, userId, recap] of [
    ["vox", VOX, "recap-vox@example.com"],
    ["leads", LEADS, "recap-leads@example.com"],
  ] as const) {
    await resetLimits();
    g.__site8Mail = [];
    const t = await emailTestRoute.POST(req(`/api/dashboard/notifications/email-test?asUserId=${userId}&locale=fr`, { method: "POST", body: { to: SHARED_EMAIL } }));
    assert.equal(t.status, 200, `${site}: the test e-mail is sent (${JSON.stringify(await t.clone().json())})`);
    const c = await codeRoute.POST(req(`/api/dashboard/notifications/email/code?asUserId=${userId}`, { method: "POST" }));
    assert.equal(c.status, 200, `${site}: the recap code is sent (${JSON.stringify(await c.clone().json())})`);

    const mail = g.__site8Mail;
    assert.deepEqual(mail.map((m) => m.to), [[SHARED_EMAIL], [recap]], `${site}: the account's own addresses only`);
    for (const m of mail) {
      assert.equal(m.from, SENDER[site], `${site}: from ${site}'s sender`);
      assert.notEqual(m.from, SENDER.reception);
      // These two e-mails carry no link today; any link they ever carry must
      // be on the account's site.
      for (const u of urlsOf(m)) {
        assert.ok(u.startsWith(`${ORIGIN[site]}/`) || u === ORIGIN[site], `${site}: link ${u} is on ${ORIGIN[site]}`);
      }
      const body = `${m.subject}\n${m.text ?? ""}\n${m.html ?? ""}`;
      assert.ok(!body.includes(ORIGIN.reception), `${site}: never a reception link`);
      assert.ok(!body.includes(RECEPTION_PUBLIC_ORIGIN), `${site}: never the reception production origin`);
      assert.ok(!body.includes("reception@reception.example.com"), `${site}: never reception's sender address`);
    }
  }
  // The control: the same actions on the reception account use reception's sender.
  await resetLimits();
  g.__site8Mail = [];
  assert.equal((await emailTestRoute.POST(req(`/api/dashboard/notifications/email-test?asUserId=${RECEPTION}`, { method: "POST", body: { to: SHARED_EMAIL } }))).status, 200);
  assert.deepEqual(g.__site8Mail.map((m) => m.from), [SENDER.reception]);
  console.log("ok: 2. admin on reception + asUserId vox / leads → that site's sender and links, never reception's");

  // ── 3. The vox sender unset → refused, no fallback ───────────────────
  const voxFrom = process.env.EMAIL_FROM_VOX;
  delete process.env.EMAIL_FROM_VOX;
  try {
    await resetLimits();
    g.__site8Mail = [];
    alerts.length = 0;
    const codesBefore = await exec(sql`SELECT salt FROM contact_confirmation_codes WHERE user_id = ${VOX}`);
    // The site-aware early check (vox-connect-only PR): 503 not_configured
    // before any work, never a 500.
    const t = await emailTestRoute.POST(req(`/api/dashboard/notifications/email-test?asUserId=${VOX}`, { method: "POST", body: { to: SHARED_EMAIL } }));
    assert.deepEqual([t.status, await t.json()], [503, { error: "not_configured" }]);
    const c = await codeRoute.POST(req(`/api/dashboard/notifications/email/code?asUserId=${VOX}`, { method: "POST" }));
    assert.deepEqual([c.status, await c.json()], [503, { error: "not_configured" }]);
    assert.deepEqual(g.__site8Mail, [], "nothing sent, from any sender");
    assert.deepEqual(alerts, ["site4_email_sender_missing:vox", "site4_email_sender_missing:vox"], "one site alert per refusal (deduplicated per day by the ledger)");
    // Refused before any work: no new code issued, the earlier one untouched.
    assert.deepEqual(await exec(sql`SELECT salt FROM contact_confirmation_codes WHERE user_id = ${VOX}`), codesBefore);
  } finally {
    process.env.EMAIL_FROM_VOX = voxFrom;
  }
  console.log("ok: 3. EMAIL_FROM_VOX unset → refused, never reception's sender");

  // ── 4. No cross-site leakage in the admin actions ────────────────────
  const numberCount = async (userId: string) =>
    (await db.select({ id: phoneNumbers.id }).from(phoneNumbers).where(sql`${phoneNumbers.userId} = ${userId}`)).length;
  for (const [site, userId, phone] of [
    ["vox", VOX, "+15550008002"],
    ["leads", LEADS, "+15550008003"],
  ] as const) {
    const r = await numbersRoute.POST(req("/api/admin/numbers", { method: "POST", body: { userId, phoneNumber: phone, label: "mock" } }));
    assert.equal(r.status, 409, `${site}: a manual number is refused`);
    assert.deepEqual(await r.json(), { error: "wrong_site" });
    assert.equal(await numberCount(userId), 0, `${site}: nothing written`);
    const d = await demoRoute.POST(req("/api/admin/demo-user", { method: "POST", body: { userId } }));
    assert.equal(d.status, 409, `${site}: not the reception home-page demo`);
    assert.deepEqual(await d.json(), { error: "wrong_site" });
    assert.equal(await getDemoUserId(), null, `${site}: the demo setting is untouched`);
  }
  const ok = await numbersRoute.POST(req("/api/admin/numbers", { method: "POST", body: { userId: RECEPTION, phoneNumber: "+15550008001", label: "mock" } }));
  assert.equal(ok.status, 200, "reception: a manual number still works");
  assert.equal(await numberCount(RECEPTION), 1);
  const demoOk = await demoRoute.POST(req("/api/admin/demo-user", { method: "POST", body: { userId: RECEPTION } }));
  assert.equal(demoOk.status, 200, "reception: the demo account still works");
  assert.equal(await getDemoUserId(), RECEPTION);
  console.log("ok: 4. admin number / demo actions follow the account's site rules");

  // ── 5. The admin payloads carry the site ─────────────────────────────
  const patch = await adminUserRoute.PATCH(req(`/api/admin/users/${VOX}`, { method: "PATCH", body: { freeUnlimited: true } }), {
    params: Promise.resolve({ userId: VOX }),
  });
  assert.equal(patch.status, 200);
  assert.equal(((await patch.json()) as { user: { site: string } }).user.site, "vox");
  const status = await tenantsStatusRoute.GET(
    new NextRequest(`http://${RECEPTION_HOST}/api/admin/internal-tenants-status`, { headers: { "x-internal-secret": "site8-mock-internal-secret" } }),
  );
  assert.equal(status.status, 200);
  const tenants = ((await status.json()) as { tenants: { userId: string; email: string; site: string }[] }).tenants;
  assert.deepEqual(
    tenants.filter((t) => t.email === SHARED_EMAIL).map((t) => `${t.site}:${t.userId}`).sort(),
    [`leads:${LEADS}`, `reception:${RECEPTION}`, `vox:${VOX}`].sort(),
    "the same e-mail on three sites, told apart by the site",
  );
  console.log("ok: 5. admin payloads describing an account carry its site");

  assert.deepEqual(fetched, [], "no network call");
  console.log("site8-admin-db: ok");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

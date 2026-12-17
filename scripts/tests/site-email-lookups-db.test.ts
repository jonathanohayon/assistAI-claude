// SITE2: every e-mail → account lookup is (site, email), against a THROWAWAY
// Postgres, through the real code: findUserBySiteEmail, credentials sign-in
// (credentialsAuthorize + its real DB deps), the jwt callback (sessionJwt +
// its real DB deps), the Google signIn callback (injected cookie store; Google is never
// called), the e-mail sign-up, resend-verification and verify-email handlers
// (real deps, fake sender), the per-site rate-limit keys, the 5 INTERNAL_SECRET
// ops routes, the startup admin bootstrap (scripts/migrate.mjs) and the dev
// seed (lib/db/seed.ts).
//
// The same e-mail on 'reception' and 'vox': allowed since SITE9 (migration
// 0071 drops the global users_email_unique; the per-site index
// users_site_email_unique stays).
//
// Plain `npm test` skips it. Run it with:  bash scripts/site-email-lookups-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).
// Asserts the state of THIS tree only (no comparison with main).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";

const url = process.env.SITE_EMAIL_LOOKUPS_DB_URL;
if (!url) {
  console.log("skip: site-email-lookups DB part (no SITE_EMAIL_LOOKUPS_DB_URL — see scripts/site-email-lookups-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
process.env.DATABASE_URL = url;
// VP 17/12: one trial per e-mail fails CLOSED without TRIAL_EMAIL_KEY (a
// verified account's trial is DEFERRED). A run-time key keeps this suite's
// sign-ups on today's fresh trial (no trial_history row exists here).
// Random, never printed.
process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");
// Vox has its own (mock) sender: a vox sign-up / Google sign-up / reset is not
// refused for want of one (that refusal: scripts/tests/signup-sender-db.test.ts).
process.env.EMAIL_FROM_VOX = "Vox <noreply@vox.example.com>";

const ROOT = path.resolve(__dirname, "..", "..");
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const R_BOTH = id(0xb1); // reception, both@example.com, verified, password P
const R_ONLY = id(0xb2); // reception, reception-only@example.com
const V_BOTH = id(0xc1); // vox, both@example.com, UNVERIFIED, password Q
const V_ONLY = id(0xc2); // vox, vox-only@example.com, verified, password P
const V_PENDING = id(0xc3); // vox, pending@example.com, unverified
const P = "mock-pass-reception-1";
const Q = "mock-pass-vox-2";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function main() {
  const bcrypt = (await import("bcryptjs")).default;
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { findUserBySiteEmail } = await import("../../lib/auth/account-lookup");
  const { credentialsAuthorize } = await import("../../lib/auth/credentials-authorize");
  const { credentialsDeps } = await import("../../lib/auth/credentials-deps");
  const { sessionJwt } = await import("../../lib/auth/session-jwt");
  const { sessionJwtDeps } = await import("../../lib/auth/session-jwt-deps");
  const { googleSignIn } = await import("../../lib/auth/google-sign-in");
  const { resendDeps, signupDeps, verifyDeps } = await import("../../lib/verification-limits/deps");
  const { signupWithEmail } = await import("../../lib/verification-limits/signup");
  const { handleResendCode } = await import("../../lib/verification-limits/resend");
  const { handleVerifyCode } = await import("../../lib/verification-limits/verify");
  const { RESEND_COOLDOWN_BUCKET, VERIFY_ADDRESS_BUCKET, signupAddressKey } = await import("../../lib/verification-limits/policy");
  type LogEvent = import("../../lib/logger").LogEvent;
  type Site = import("../../lib/sites").Site;

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  const byId = async (uid: string) => (await rows(sql`SELECT * FROM users WHERE id = ${uid}`))[0];
  const bySite = async (site: string, email: string) => (await rows(sql`SELECT * FROM users WHERE site = ${site} AND email = ${email}`))[0];
  const at = (site: Site) => async () => site;

  // ── Setup: reception rows, then vox rows with the same e-mail ──────────
  const hashP = await bcrypt.hash(P, 4);
  const hashQ = await bcrypt.hash(Q, 4);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site) VALUES
    (${R_BOTH}, 'both@example.com', ${hashP}, 'user', true, 'reception'),
    (${R_ONLY}, 'reception-only@example.com', ${hashP}, 'user', true, 'reception')`);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site) VALUES
    (${V_BOTH}, 'both@example.com', ${hashQ}, 'user', false, 'vox'),
    (${V_ONLY}, 'vox-only@example.com', ${hashP}, 'user', true, 'vox'),
    (${V_PENDING}, 'pending@example.com', ${hashP}, 'user', false, 'vox')`);
  console.log("ok: setup (the same e-mail on reception and vox, allowed since SITE9)");

  // ── 1. findUserBySiteEmail ────────────────────────────────────────────
  assert.equal((await findUserBySiteEmail("reception", "both@example.com"))?.id, R_BOTH);
  assert.equal((await findUserBySiteEmail("vox", "both@example.com"))?.id, V_BOTH);
  assert.equal((await findUserBySiteEmail("reception", "BOTH@Example.com"))?.id, R_BOTH, "case-insensitive");
  assert.equal(await findUserBySiteEmail("reception", "vox-only@example.com"), null, "a vox-only e-mail is not found on reception");
  assert.equal(await findUserBySiteEmail("vox", "reception-only@example.com"), null, "a reception-only e-mail is not found on vox");
  assert.equal(await findUserBySiteEmail("leads", "both@example.com"), null, "nothing on leads");
  const plan = (await rows(sql`EXPLAIN SELECT id FROM users WHERE site = 'vox' AND lower(email) = 'both@example.com'`)).map((r) => String(Object.values(r)[0])).join("\n");
  await db.execute(sql`SET enable_seqscan = off`);
  const planNoSeq = (await rows(sql`EXPLAIN SELECT id FROM users WHERE site = 'vox' AND lower(email) = 'both@example.com'`)).map((r) => String(Object.values(r)[0])).join("\n");
  await db.execute(sql`SET enable_seqscan = on`);
  assert.match(planNoSeq, /users_site_email_unique/, `the lookup can use users_site_email_unique (plan: ${plan})`);
  console.log("ok: findUserBySiteEmail finds the site's row only (index users_site_email_unique)");

  // ── 2. Credentials sign-in ────────────────────────────────────────────
  const logs: LogEvent[] = [];
  const cred = (site: Site) => ({ ...credentialsDeps, site: at(site), log: async (e: LogEvent) => void logs.push(e) });
  const login = (site: Site, email: string, password: string) => credentialsAuthorize({ email, password }, cred(site));
  assert.equal(await credentialsDeps.site(), "reception", "production deps: currentSite() = reception");
  assert.deepEqual(await credentialsAuthorize({ email: "both@example.com", password: P }, { ...credentialsDeps, log: async () => {} }), { id: R_BOTH, email: "both@example.com" }, "production deps sign in the reception account");
  assert.deepEqual(await login("reception", "both@example.com", P), { id: R_BOTH, email: "both@example.com" });
  assert.equal(await login("reception", "both@example.com", Q), null, "the vox password does not open the reception account");
  // #536: the vox both@ account is UNVERIFIED: no password sign-in, even with its own password.
  assert.equal(await login("vox", "both@example.com", Q), null, "unverified: refused like a wrong password");
  assert.equal(await login("vox", "both@example.com", P), null, "the reception password does not open the vox account");
  // A vox-only e-mail on reception: refused exactly as an unknown e-mail.
  logs.length = 0;
  assert.equal(await login("reception", "vox-only@example.com", P), null, "vox-only e-mail refused on reception");
  assert.equal(await login("reception", "nobody@example.com", P), null);
  assert.equal(logs.length, 2);
  const shape = (e: LogEvent) => ({ ...e, metadata: Object.keys((e.metadata ?? {}) as object) });
  assert.deepEqual(shape(logs[0]), shape(logs[1]), "same event as an unknown e-mail (no enumeration difference)");
  assert.equal(logs[0].event, "login_failed");
  assert.equal(logs[0].userId, undefined, "no user id: the vox account is never touched");
  assert.deepEqual(await login("vox", "vox-only@example.com", P), { id: V_ONLY, email: "vox-only@example.com" });
  assert.equal(await login("vox", "reception-only@example.com", P), null, "reception-only e-mail refused on vox");
  console.log("ok: credentials sign-in is per site; another site's e-mail = unknown account");

  // ── 3. jwt callback (sessionJwt) ──────────────────────────────────────
  const google = { provider: "google" };
  const jwtAt = (site: Site) => ({ ...sessionJwtDeps, site: at(site) });
  assert.equal(await sessionJwtDeps.site(), "reception", "production deps: currentSite() = reception");
  const gTok = (email: string) => ({ sub: "google-sub", email, name: "Mock" });
  const recG = await sessionJwt({ token: gTok("both@example.com"), account: google, trigger: "signIn" }, sessionJwtDeps);
  assert.equal(recG?.sub, R_BOTH, "production deps: the reception account");
  assert.equal(Object.keys(recG!).sort().join(","), "email,name,pwfp,sub", "token fields as before SITE2 (no site field)");
  const voxG = await sessionJwt({ token: gTok("both@example.com"), account: google, trigger: "signIn" }, jwtAt("vox"));
  assert.equal(voxG?.sub, V_BOTH, "vox: the vox account");
  assert.ok(await sessionJwt({ token: { ...recG! } }, sessionJwtDeps), "reception token kept on reception");
  assert.equal(await sessionJwt({ token: { ...voxG! } }, sessionJwtDeps), null, "a vox account's token is refused on reception (its row is not on this site)");
  assert.equal(await sessionJwt({ token: { ...recG! } }, jwtAt("vox")), null, "a reception account's token is refused on vox");
  assert.ok(await sessionJwt({ token: { ...voxG! } }, jwtAt("vox")));
  const recC = await sessionJwt({ token: { email: "both@example.com" }, user: { id: R_BOTH }, account: { provider: "credentials" }, trigger: "signIn" }, sessionJwtDeps);
  assert.equal(recC?.sub, R_BOTH);
  assert.equal(await sessionJwt({ token: { email: "both@example.com" }, user: { id: V_BOTH }, account: { provider: "credentials" }, trigger: "signIn" }, sessionJwtDeps), null, "a vox id never signs in on reception");
  assert.equal(await sessionJwt({ token: gTok("vox-only@example.com"), account: google, trigger: "signIn" }, sessionJwtDeps), null, "reception never resolves a vox-only e-mail");
  console.log("ok: jwt callback reads within the site and refuses another site's account");

  // ── 4. Google sign-in linking stays within the site ───────────────────
  const store = (cookies: Record<string, string> = {}) => ({
    get: (n: string) => (n in cookies ? { value: cookies[n] } : undefined),
    delete: (n: string) => void delete cookies[n],
  });
  const profile = (email: string) => ({ email, name: "Mock User", email_verified: true });
  // A vox Google sign-in runs only in per-host auth mode (lib/auth/site-auth.ts
  // siteAuthAvailable): SITE_HOSTS listing reception, AUTH_URL unset.
  const PER_HOST = { SITE_HOSTS: "reception=aitamara.example.com;vox=vox.aitamara.example.com" };
  const rBothBefore = await byId(R_BOTH);
  const vBothBefore = await byId(V_BOTH);
  assert.equal(vBothBefore.email_verified, false);
  // Vox: links (verifies + clears the pre-verification password of) the vox account only.
  assert.equal(await googleSignIn({ account: google, profile: profile("both@example.com") }, store(), { site: at("vox"), env: PER_HOST }), true);
  const vBothAfter = await byId(V_BOTH);
  assert.equal(vBothAfter.email_verified, true, "vox account verified");
  assert.equal(vBothAfter.password_hash, "", "vox pre-verification password cleared");
  assert.deepEqual(await byId(R_BOTH), rBothBefore, "the reception account with the same e-mail is untouched");
  // Reception (production default): a vox-only e-mail is NOT linked; a new reception account is created.
  const vOnlyBefore = await byId(V_ONLY);
  assert.equal(await googleSignIn({ account: google, profile: profile("vox-only@example.com") }, store()), true);
  assert.deepEqual(await byId(V_ONLY), vOnlyBefore, "the vox account is not linked");
  const created = await bySite("reception", "vox-only@example.com");
  assert.ok(created, "a reception account is created (possible since SITE9 dropped users_email_unique)");
  assert.equal(created.email_verified, true);
  // Vox, new e-mail: created on vox.
  assert.equal(await googleSignIn({ account: google, profile: profile("g-new@example.com") }, store(), { site: at("vox"), env: PER_HOST }), true);
  assert.ok(await bySite("vox", "g-new@example.com"), "created with site = vox");
  assert.equal(await bySite("reception", "g-new@example.com"), undefined);
  // Sign-up intent on reception for an e-mail held only on vox: not "exists".
  assert.equal(await googleSignIn({ account: google, profile: profile("g-new@example.com") }, store({ signup_plan: "starter", signup_locale: "en" })), true);
  assert.ok(await bySite("reception", "g-new@example.com"), "reception sign-up creates its own account");
  // …and on vox, where it exists: "exists".
  assert.equal(await googleSignIn({ account: google, profile: profile("g-new@example.com") }, store({ signup_plan: "starter", signup_locale: "en" }), { site: at("vox"), env: PER_HOST }), "/en/connexion?notice=exists");
  console.log("ok: Google links only within the site; new accounts carry the site");

  // ── 5. E-mail sign-up ─────────────────────────────────────────────────
  const notices: string[] = [];
  const signupD = (site: Site) => ({
    ...signupDeps,
    site: at(site),
    send: async () => ({ ok: true as const }),
    sendOwnerNotice: async (to: string) => (notices.push(`${site}:${to}`), { ok: true as const }),
    alert: async () => {},
    log: async () => {},
  });
  const NEUTRAL = (email: string) => ({ ok: true, next: "check_inbox", email });
  const count = async (email: string) => Number((await rows(sql`SELECT count(*)::int AS n FROM users WHERE lower(email) = ${email}`))[0].n);
  let ip = 10;
  const signup = (site: Site, email: string) =>
    signupWithEmail({ email, locale: "en", ip: `198.51.100.${ip++}` }, signupD(site));
  assert.equal(await signupDeps.site(), "reception");
  // Neutral sign-up: an existing account on THIS site → the same outcome, no new row.
  for (const [site, email] of [["reception", "reception-only@example.com"], ["vox", "vox-only@example.com"], ["vox", "both@example.com"]] as const) {
    const n = await count(email);
    assert.deepEqual(await signup(site, email), NEUTRAL(email), `${site} ${email}`);
    assert.equal(await count(email), n, `${site} ${email}: no new row`);
  }
  const before = await count("reception-only@example.com");
  assert.deepEqual(await signup("vox", "reception-only@example.com"), NEUTRAL("reception-only@example.com"));
  assert.equal(await count("reception-only@example.com"), before + 1, "a reception-only e-mail signs up on vox");
  assert.ok(await bySite("vox", "reception-only@example.com"), "created with site = vox");
  assert.deepEqual(await signup("reception", "fresh@example.com"), NEUTRAL("fresh@example.com"));
  assert.ok(await bySite("reception", "fresh@example.com"), "production sign-up writes site = reception");
  // SITE9: the same e-mail (a case variant) signs up on vox too: two rows, one per site.
  assert.deepEqual(await signup("reception", "FRESH@Example.com"), NEUTRAL("fresh@example.com"), "a case variant on the same site: the same outcome");
  assert.equal(await count("fresh@example.com"), 1, "and no second row");
  const sv2 = await signup("vox", "Fresh@Example.COM");
  assert.equal(sv2.ok, true, "the same e-mail (case variant) signs up on vox");
  const freshRows = await rows(sql`SELECT id, site FROM users WHERE lower(email) = 'fresh@example.com' ORDER BY site`);
  assert.deepEqual(freshRows.map((r) => r.site), ["reception", "vox"], "two rows, one per site");
  assert.notEqual(freshRows[0].id, freshRows[1].id);
  assert.deepEqual(await signup("vox", "fresh@example.com"), NEUTRAL("fresh@example.com"), "twice on vox: the same outcome");
  assert.equal(await count("fresh@example.com"), 2, "still two rows");
  // The database refuses a same-site duplicate even past the app's lookup (a race): users_site_email_unique.
  await assert.rejects(
    signupD("vox").provision({ email: "FRESH@example.com", locale: "en", door: "reception", site: "vox" }),
    (e: unknown) => {
      for (let x = e as { cause?: unknown; constraint_name?: string; message?: string } | undefined; x; x = x.cause as typeof x) {
        if (x.constraint_name === "users_site_email_unique" || /users_site_email_unique/.test(x.message ?? "")) return true;
      }
      return false;
    },
    "a same-site case-variant insert is refused by users_site_email_unique",
  );
  assert.equal((await rows(sql`SELECT count(*)::int AS n FROM users WHERE lower(email) = 'fresh@example.com'`))[0].n, 2);
  console.log("ok: e-mail sign-up checks and creates within the site; the same e-mail on two sites = two rows (SITE9)");

  // ── 6. Resend + verify, and the per-site rate-limit keys ──────────────
  const sent: { to: string; code: string }[] = [];
  const resendD = (site: Site) => ({
    ...resendDeps,
    site: at(site),
    send: async (to: string, code: string) => (sent.push({ to, code }), { ok: true as const }),
    log: async () => {},
    defer: () => false,
  });
  const resend = (site: Site, email: string) =>
    handleResendCode({ body: { email }, headers: new Headers({ "x-real-ip": "192.0.2.90" }) }, resendD(site));
  assert.equal(await resendDeps.site(), "reception");
  assert.deepEqual((await resend("reception", "pending@example.com")).body, { ok: true });
  assert.equal(sent.length, 0, "reception: no account for a vox-only e-mail, nothing sent");
  assert.deepEqual((await resend("vox", "pending@example.com")).body, { ok: true });
  assert.equal(sent.length, 1, "vox: the vox account gets a code");
  assert.deepEqual((await resend("vox", "pending@example.com")).body, { ok: true });
  assert.equal(sent.length, 1, "vox: the 60 s cooldown, silently");
  const ledger = async (bucket: string) => {
    const [r] = await rows(sql`SELECT value FROM app_settings WHERE key = ${`rate_limit:${bucket}`}`);
    return Object.keys(JSON.parse(String(r?.value ?? "{}")));
  };
  const cdKeys = await ledger(RESEND_COOLDOWN_BUCKET);
  // The resend cooldown is keyed per site (HMAC of "<site>\n<email>"): only vox's slot.
  assert.deepEqual(cdKeys, [signupAddressKey("vox", "pending@example.com")]);
  assert.notEqual(signupAddressKey("vox", "pending@example.com"), signupAddressKey("reception", "pending@example.com"));

  const verifyD = (site: Site) => ({ ...verifyDeps, site: at(site), log: async () => {} });
  const verify = (site: Site, email: string, code: string, xip: string) =>
    handleVerifyCode({ body: { email, code }, headers: new Headers({ "x-real-ip": xip }) }, verifyD(site));
  const code = sent[0].code;
  assert.equal(await verifyDeps.site(), "reception");
  assert.deepEqual((await verify("reception", "pending@example.com", code, "203.0.113.1")).body, { ok: false, error: "invalid_code" }, "the vox code does not verify on reception");
  assert.equal((await byId(V_PENDING)).email_verified, false);
  const okVox = (await verify("vox", "pending@example.com", code, "203.0.113.2")).body as { ok: boolean; setup?: string };
  assert.equal(okVox.ok, true, "the vox code opens the vox password step");
  assert.match(String(okVox.setup), /^[A-Za-z0-9_-]{43}$/);
  const { setupRowKey } = await import("../../lib/auth/signup-setup");
  const [st] = await rows(sql`SELECT value FROM app_settings WHERE key = ${setupRowKey(okVox.setup!)}`);
  assert.deepEqual(JSON.parse(String(st.value)), { u: V_PENDING, s: "vox" }, "the setup is bound to the vox account and site");
  const vaKeys = await ledger(VERIFY_ADDRESS_BUCKET);
  assert.deepEqual(vaKeys.sort(), [sha("pending@example.com"), sha("vox\npending@example.com")].sort(), "verify per-address keys per site");
  // Per-site caps: 10/h per address; exhaust reception, vox still answers.
  for (let i = 0; i < 9; i++) await verify("reception", "pending@example.com", "000000", `203.0.113.${10 + i}`);
  assert.equal((await verify("reception", "pending@example.com", "000000", "203.0.113.30")).body.error, "rate_limited", "reception address capped");
  assert.equal((await verify("vox", "pending@example.com", "000000", "203.0.113.31")).body.error, "invalid_code", "vox address not capped by reception");
  console.log("ok: resend/verify per site; verify limiter keys byte-identical, resend cooldown keyed per site");

  // ── 7. The 5 INTERNAL_SECRET ops routes ───────────────────────────────
  const SECRET = process.env.INTERNAL_SECRET!;
  const routes = {
    "internal-apply-default-prompt": (await import("../../app/api/admin/internal-apply-default-prompt/route")).POST,
    "internal-restore-admin-google": (await import("../../app/api/admin/internal-restore-admin-google/route")).POST,
    "internal-set-persona": (await import("../../app/api/admin/internal-set-persona/route")).POST,
    "internal-set-subscription": (await import("../../app/api/admin/internal-set-subscription/route")).POST,
    "internal-set-whatsapp": (await import("../../app/api/admin/internal-set-whatsapp/route")).POST,
  };
  const { GET: restoreGet } = await import("../../app/api/admin/internal-restore-admin-google/route");
  const post = (name: string, body: unknown) =>
    new NextRequest(`http://localhost/api/admin/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-secret": SECRET },
      body: JSON.stringify(body),
    });
  // An e-mail held on vox only (no reception row).
  await db.execute(sql`INSERT INTO users (email, password_hash, site) VALUES ('ops-vox-only@example.com', '', 'vox')`);
  for (const [name, handler] of Object.entries(routes)) {
    const extra = name === "internal-set-whatsapp" ? { ownerWhatsapp: "+15550100" } : {};
    const bad = await handler(post(name, { email: "both@example.com", site: "bogus", ...extra }));
    assert.equal(bad.status, 400, `${name}: an unknown site is refused`);
    const noSite = await handler(post(name, { email: "ops-vox-only@example.com", ...extra }));
    assert.equal(noSite.status, 404, `${name}: default site = reception, the vox-only e-mail is not found`);
    assert.match(JSON.stringify(await noSite.json()), /(email|user) introuvable/);
    const onVox = await handler(post(name, { email: "ops-vox-only@example.com", site: "vox", ...extra }));
    // Past the user lookup: the vox account was found (it has no
    // agent_config / there is no Google env / no field to set, which each
    // route then reports in its own way).
    assert.doesNotMatch(JSON.stringify(await onVox.json()), /(email|user) introuvable/, `${name}: site=vox finds the vox account (${onVox.status})`);
  }
  // set-subscription end to end: each site writes its own row only.
  assert.equal((await routes["internal-set-subscription"](post("internal-set-subscription", { email: "both@example.com", status: "active" }))).status, 200);
  assert.equal((await byId(R_BOTH)).subscription_status, "active", "default site: the reception row");
  assert.notEqual((await byId(V_BOTH)).subscription_status, "active", "the vox row untouched");
  assert.equal((await routes["internal-set-subscription"](post("internal-set-subscription", { email: "both@example.com", site: "vox", status: "cancelled" }))).status, 200);
  assert.equal((await byId(V_BOTH)).subscription_status, "cancelled", "site=vox: the vox row");
  assert.equal((await byId(R_BOTH)).subscription_status, "active", "the reception row untouched");
  const get = (q: string) => restoreGet(new NextRequest(`http://localhost/api/admin/internal-restore-admin-google?${q}`, { headers: { "x-internal-secret": SECRET } }));
  assert.equal(((await (await get("email=both@example.com")).json()) as { user: { id: string } }).user.id, R_BOTH);
  assert.equal(((await (await get("email=both@example.com&site=vox")).json()) as { user: { id: string } }).user.id, V_BOTH);
  assert.equal((await get("email=both@example.com&site=nope")).status, 400);
  console.log("ok: the 5 ops routes look up on `site` (default reception), 400 on an unknown site");

  // ── 8. Startup admin bootstrap + dev seed: reception only ─────────────
  const child = (args: string[], env: Record<string, string>) =>
    spawnSync(args[0], args.slice(1), {
      cwd: ROOT,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        LANG: "en_US.UTF-8",
        DB_TEST_CLOCK_OFFSET_MS: process.env.DB_TEST_CLOCK_OFFSET_MS ?? "",
        ...(process.env.NODE_OPTIONS ? { NODE_OPTIONS: process.env.NODE_OPTIONS } : {}),
        DATABASE_URL: url!,
        ...env,
      } as unknown as NodeJS.ProcessEnv,
    });
  const vBeforeBoot = await byId(V_BOTH);
  const boot = child(["node", "scripts/migrate.mjs"], { ADMIN_EMAIL: "Both@Example.com", ADMIN_PASSWORD: "mock-admin-pass-4" });
  assert.equal(boot.status, 0, `migrate.mjs: ${boot.stderr}`);
  const rAfterBoot = await byId(R_BOTH);
  assert.equal(rAfterBoot.role, "admin", "migrate.mjs bootstraps the reception account");
  assert.ok(await bcrypt.compare("mock-admin-pass-4", String(rAfterBoot.password_hash)));
  assert.deepEqual(await byId(V_BOTH), vBeforeBoot, "the vox account with the same e-mail is untouched");
  const seed = child(["npx", "tsx", "lib/db/seed.ts"], { ADMIN_EMAIL: "both@example.com", ADMIN_PASSWORD: "mock-seed-pass-5" });
  assert.equal(seed.status, 0, `seed: ${seed.stderr}`);
  assert.match(seed.stdout, new RegExp(`exists \\(${R_BOTH}\\)`), "the seed finds the reception account");
  assert.ok(await bcrypt.compare("mock-seed-pass-5", String((await byId(R_BOTH)).password_hash)));
  assert.deepEqual(await byId(V_BOTH), vBeforeBoot, "the vox account untouched by the seed");
  console.log("ok: migrate.mjs admin bootstrap and the dev seed act on reception only");

  console.log("site-email-lookups-db: all assertions passed");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

// SITE7: the password reset against a THROWAWAY Postgres, through the real
// code: the request and confirm handlers with their REAL deps (the SQL, the
// DB limiter, bcrypt), only the sender (captured, never sent), the logger and
// the request's site replaced; sessions minted by the real credentials
// sign-in and jwt callback (#461's fingerprint); GET /api/dashboard/me with
// the session test double (module hooks). Plain `npm test` skips it.
// Run it with:  bash scripts/site7-password-reset-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).
// Never prints a token or a hash.

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";

import type { JWT } from "next-auth/jwt";

const url = process.env.SITE7_RESET_DB_URL;
if (!url) {
  console.log("skip: SITE7 password-reset DB part (no SITE7_RESET_DB_URL — see scripts/site7-password-reset-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/site7-password-reset-db.sh");
process.env.DATABASE_URL = url;
// Vox has its own (mock) sender: a vox sign-up / Google sign-up / reset is not
// refused for want of one (that refusal: scripts/tests/signup-sender-db.test.ts).
process.env.EMAIL_FROM_VOX = "Vox <noreply@vox.example.com>";
process.env.AUTH_SECRET = "db-test-secret-not-a-real-one";
process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");
process.env.SITE_HOSTS = "reception=app.example.com;leads=leads.example.com;vox=vox.example.com";

const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const VOX = id(0x701); // vox account with a password
const REC = id(0x702); // reception account
const GOOG = id(0x703); // vox Google-only account (hash "")
const OTHER = id(0x704); // second vox account
const P = "old-pass-123";
const Q = "new-pass-456";

type Site = "reception" | "leads" | "vox";
type Row = Record<string, unknown>;

async function main() {
  const bcrypt = (await import("bcryptjs")).default;
  const { getTableName, sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { credentialsAuthorize } = await import("../../lib/auth/credentials-authorize");
  const { credentialsDeps } = await import("../../lib/auth/credentials-deps");
  const { sessionJwt } = await import("../../lib/auth/session-jwt");
  const { sessionJwtDeps } = await import("../../lib/auth/session-jwt-deps");
  const { handleResetRequest } = await import("../../lib/password-reset/request");
  const { handleResetConfirm } = await import("../../lib/password-reset/confirm");
  const { resetConfirmDeps, resetRequestDeps } = await import("../../lib/password-reset/deps");
  const { RESET_PASSWORD_PATH: R } = await import("../../lib/password-reset/policy");
  const { GET: me } = await import("../../app/api/dashboard/me/route");
  const { provisionTenant, signupAlertDeps } = await import("../../lib/auth/provision-tenant");
  const { trialEmailHash, trialEmailKey } = await import("../../lib/trial-history");
  const { TRIAL_PLAN_KEY } = await import("../../lib/plans");

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  const hashOf = async (uid: string) => String((await rows(sql`SELECT password_hash FROM users WHERE id = ${uid}`))[0].password_hash);
  const resets = async (uid: string) =>
    rows(sql`SELECT token_hash, used_at, round(extract(epoch FROM (expires_at - now())) / 60)::int AS mins_left FROM password_resets WHERE user_id = ${uid} ORDER BY created_at`);
  const sha = (t: string) => createHash("sha256").update(t).digest("hex");

  let ipSeq = 0;
  const freshIp = () => `198.51.100.${++ipSeq}`;
  const sent: { to: string; link: string; site: Site }[] = [];
  const quiet = async () => {};
  const alwaysOk = async () => ({ ok: true as const });

  const request = (site: Site, email: string, opts: { ip?: string; noLimits?: boolean } = {}) =>
    handleResetRequest({ email }, opts.ip ?? freshIp(), {
      ...resetRequestDeps,
      ...(opts.noLimits ? { consume: alwaysOk } : {}),
      site: async () => site,
      send: async (to, link, _locale, s) => {
        sent.push({ to, link, site: s });
        return { ok: true };
      },
      log: quiet,
    });
  const confirm = (site: Site, body: Record<string, unknown>, ip = freshIp()) =>
    handleResetConfirm(body, ip, {
      ...resetConfirmDeps,
      site: async () => site,
      hashPassword: (p) => bcrypt.hash(p, 4),
      log: quiet,
    });
  const tokenOf = (link: string) => link.split("#token=")[1];
  const lastToken = () => tokenOf(sent.at(-1)!.link);

  const credentialsSession = async (site: Site, email: string, password: string): Promise<JWT> => {
    const user = await credentialsAuthorize({ email, password }, { ...credentialsDeps, site: async () => site, log: quiet });
    assert.ok(user, `credentials sign-in ${email}`);
    const t = await sessionJwt({ token: { email }, user, account: { provider: "credentials" }, trigger: "signIn" }, { ...sessionJwtDeps, site: async () => site });
    assert.ok(t);
    return t;
  };
  const canSignIn = async (site: Site, email: string, password: string) =>
    (await credentialsAuthorize({ email, password }, { ...credentialsDeps, site: async () => site, log: quiet })) !== null;
  const valid = async (site: Site, t: JWT) => (await sessionJwt({ token: { ...t } }, { ...sessionJwtDeps, site: async () => site })) !== null;

  const hashP = await bcrypt.hash(P, 4);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale, display_name) VALUES
    (${VOX}, 'vox-owner@example.com', ${hashP}, 'user', true, 'vox', 'en', 'Mock Vox Co'),
    (${REC}, 'rec-owner@example.com', ${hashP}, 'user', true, 'reception', 'fr', ''),
    (${GOOG}, 'vox-google@example.com', '', 'user', true, 'vox', 'fr', ''),
    (${OTHER}, 'vox-other@example.com', ${hashP}, 'user', true, 'vox', 'fr', '')`);

  // ── 1. The request: the same 200; a hashed token only for this site's account
  {
    const known = await request("vox", "Vox-Owner@Example.com");
    const unknown = await request("vox", "nobody@example.com");
    const otherSite = await request("vox", "rec-owner@example.com");
    assert.deepEqual(known, { status: 200, body: { ok: true } });
    assert.deepEqual(unknown, known, "unknown address: the same answer");
    assert.deepEqual(otherSite, known, "another site's account: the same answer");
    assert.equal(sent.length, 1, "one e-mail, for the vox account only");
    assert.equal(sent[0].to, "vox-owner@example.com");
    assert.equal(sent[0].site, "vox");
    assert.ok(sent[0].link.startsWith(`https://vox.example.com${R.vox("en")}#token=`), "the link is on vox's origin");
    const token = lastToken();
    const r = await resets(VOX);
    assert.equal(r.length, 1, "one row");
    assert.equal(r[0].token_hash, sha(token), "the stored value is the sha256 of the link's token");
    assert.equal(r[0].used_at, null);
    assert.ok([29, 30].includes(Number(r[0].mins_left)), "expires in 30 minutes (database clock)");
    assert.equal((await rows(sql`SELECT count(*)::int AS n FROM password_resets WHERE token_hash = ${token}`))[0].n, 0, "the raw token is stored nowhere");
    assert.equal((await rows(sql`SELECT count(*)::int AS n FROM password_resets WHERE user_id IN (${REC}, ${GOOG}, ${OTHER})`))[0].n, 0, "no row for anyone else");
    console.log("ok: request: same 200 for known / unknown / other-site; one hashed 30-min token, link on vox");
  }

  // ── 2. The confirm: the gate cases, then valid → older sessions refused ─
  {
    const token = lastToken();
    const before = await hashOf(VOX);
    const s1 = await credentialsSession("vox", "vox-owner@example.com", P);
    const s2 = await credentialsSession("vox", "vox-owner@example.com", P);
    assert.ok((await valid("vox", s1)) && (await valid("vox", s2)), "precondition: two live sessions");
    const INVALID = { status: 400, body: { ok: false, error: "invalid_token" } };
    // (1) no token, (2) a wrong token: refused, nothing written.
    assert.deepEqual(await confirm("vox", { newPassword: Q }), INVALID);
    assert.deepEqual(await confirm("vox", { token: "A".repeat(43), newPassword: Q }), INVALID);
    // (4) the new password omitted: refused, the stored hash kept, the token NOT used up.
    assert.deepEqual(await confirm("vox", { token }), { status: 400, body: { ok: false, error: "too_short" } });
    assert.deepEqual(await confirm("vox", { token, newPassword: "short" }), { status: 400, body: { ok: false, error: "too_short" } });
    assert.equal(await hashOf(VOX), before, "refusals wrote nothing");
    assert.equal((await resets(VOX))[0].used_at, null, "the token is still unused");
    assert.ok((await valid("vox", s1)) && (await valid("vox", s2)), "refusals ended no session");
    // (3) valid → set.
    assert.deepEqual(await confirm("vox", { token, newPassword: Q }), { status: 200, body: { ok: true, signInRequired: true } });
    assert.notEqual(await hashOf(VOX), before, "the password changed");
    assert.notEqual((await resets(VOX))[0].used_at, null, "the token is used");
    assert.equal(await valid("vox", s1), false, "a session issued BEFORE the reset is refused (#461)");
    assert.equal(await valid("vox", s2), false, "every older session");
    assert.ok(await canSignIn("vox", "vox-owner@example.com", Q), "the new password signs in");
    assert.equal(await canSignIn("vox", "vox-owner@example.com", P), false, "the old one is refused");
    // Single use.
    const after = await hashOf(VOX);
    assert.deepEqual(await confirm("vox", { token, newPassword: "third-pass-789" }), INVALID, "used token: the same generic error");
    assert.equal(await hashOf(VOX), after);
    console.log("ok: confirm: no / wrong token and missing password refused (nothing written); valid → set, used, older sessions refused; reuse refused");
  }

  // ── 3. A new request replaces the previous token ──────────────────────
  {
    await request("vox", "vox-other@example.com", { noLimits: true });
    const first = lastToken();
    await request("vox", "vox-other@example.com", { noLimits: true });
    const second = lastToken();
    assert.notEqual(first, second);
    const r = await resets(OTHER);
    assert.equal(r.length, 1, "one row: the active token was replaced, not added");
    assert.equal(r[0].token_hash, sha(second));
    const before = await hashOf(OTHER);
    assert.deepEqual(await confirm("vox", { token: first, newPassword: Q }), { status: 400, body: { ok: false, error: "invalid_token" } }, "the previous link is dead");
    assert.equal(await hashOf(OTHER), before);
    // Expired: the same generic error.
    await db.execute(sql`UPDATE password_resets SET expires_at = now() - interval '1 second' WHERE user_id = ${OTHER}`);
    assert.deepEqual(await confirm("vox", { token: second, newPassword: Q }), { status: 400, body: { ok: false, error: "invalid_token" } }, "expired");
    assert.equal(await hashOf(OTHER), before, "expired: nothing written");
    assert.equal((await resets(OTHER))[0].used_at, null, "expired: not marked used either");
    // A request after expiry issues a fresh one (the expired row is replaced).
    await request("vox", "vox-other@example.com", { noLimits: true });
    assert.equal((await resets(OTHER)).length, 1);
    assert.equal((await confirm("vox", { token: lastToken(), newPassword: Q })).status, 200);
    console.log("ok: a new request replaces the active token (old link dead); expired → the generic error, nothing written");
  }

  // ── 4. Another site's token is refused on this site ───────────────────
  {
    await request("reception", "rec-owner@example.com");
    const recToken = lastToken();
    assert.ok(sent.at(-1)!.link.startsWith(`https://app.example.com${R.reception}#token=`), "reception's origin");
    const before = await hashOf(REC);
    for (const site of ["vox", "leads"] as const) {
      assert.deepEqual(await confirm(site, { token: recToken, newPassword: Q }), { status: 400, body: { ok: false, error: "invalid_token" } }, `${site}: refused`);
    }
    assert.equal(await hashOf(REC), before, "nothing written");
    assert.equal((await resets(REC))[0].used_at, null, "the token is not burned by the wrong site");
    assert.equal((await confirm("reception", { token: recToken, newPassword: Q })).status, 200, "its own site accepts it");
    assert.ok(await canSignIn("reception", "rec-owner@example.com", Q));
    console.log("ok: a reception token on vox / leads → the generic error, not burned; reception accepts it");
  }

  // ── 5. A Google-only account sets a first password ────────────────────
  {
    const google = await sessionJwt(
      { token: { email: "vox-google@example.com" }, user: { id: "google-sub" }, account: { provider: "google" }, trigger: "signIn" },
      { ...sessionJwtDeps, site: async () => "vox" },
    );
    assert.ok(google && (await valid("vox", google)), "precondition: a Google session");
    assert.equal(await canSignIn("vox", "vox-google@example.com", Q), false, "no password yet");
    await request("vox", "vox-google@example.com");
    assert.equal(sent.at(-1)!.to, "vox-google@example.com", "a Google-only account gets the link");
    assert.equal((await confirm("vox", { token: lastToken(), newPassword: Q })).status, 200);
    assert.notEqual(await hashOf(GOOG), "");
    assert.ok(await canSignIn("vox", "vox-google@example.com", Q), "it signs in with the new password");
    assert.equal(await valid("vox", google!), false, "the older Google session ends too (the hash changed)");
    console.log("ok: Google-only account: first password through reset; older session refused");
  }

  // ── 5b. Neutral sign-up: a completed reset marks the account VERIFIED ──
  {
    const UNV = "00000000-0000-4000-8000-00000000f0a1";
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale) VALUES
      (${UNV}, 'vox-unverified@example.com', ${hashP}, 'user', false, 'vox', 'fr')`);
    await request("vox", "vox-unverified@example.com");
    assert.equal(sent.at(-1)!.to, "vox-unverified@example.com");
    assert.equal((await confirm("vox", { token: lastToken(), newPassword: Q })).status, 200);
    const [u] = await rows(sql`SELECT email_verified FROM users WHERE id = ${UNV}`);
    assert.equal(u.email_verified, true, "the link proved the inbox: verified");

    // An already verified row: the reset changes the password hash and NOTHING else.
    const rowBut = async (id: string) =>
      JSON.stringify((await rows(sql`SELECT to_jsonb(u) - 'password_hash' AS r FROM users u WHERE id = ${id}`))[0].r);
    const VER = "00000000-0000-4000-8000-00000000f0a3";
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale, display_name) VALUES
      (${VER}, 'vox-verified-reset@example.com', ${hashP}, 'user', true, 'vox', 'en', 'Mock Verified Co')`);
    const before = await rowBut(VER);
    const hashBefore = await hashOf(VER);
    await request("vox", "vox-verified-reset@example.com");
    assert.equal((await confirm("vox", { token: lastToken(), newPassword: "mock-other-pass-7" })).status, 200);
    assert.notEqual(await hashOf(VER), hashBefore, "the password changed");
    assert.equal(await rowBut(VER), before, "every other column of a verified row is unchanged");
    // A refused confirm (bad token) does not verify anyone.
    const UNV2 = "00000000-0000-4000-8000-00000000f0a2";
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale) VALUES
      (${UNV2}, 'vox-unverified-2@example.com', ${hashP}, 'user', false, 'vox', 'fr')`);
    assert.deepEqual(await confirm("vox", { token: "C".repeat(43), newPassword: Q }), { status: 400, body: { ok: false, error: "invalid_token" } });
    assert.equal((await rows(sql`SELECT email_verified FROM users WHERE id = ${UNV2}`))[0].email_verified, false);
    console.log("ok: a completed reset marks the row verified; on a verified row it changes the password only; a refused one verifies nobody");
  }

  // ── 5c. An account not verified yet: the same step as at sign-up ───────
  {
    const alerts: string[] = [];
    const realAlert = signupAlertDeps.alert;
    signupAlertDeps.alert = async (a) => void alerts.push(a.key);
    const signUp = async (email: string) => {
      await provisionTenant({ email, displayName: "", plan: TRIAL_PLAN_KEY, locale: "fr", emailVerified: false, passwordHash: "", door: null, site: "vox" });
      const uid = String((await rows(sql`SELECT id FROM users WHERE email = ${email} AND site = 'vox'`))[0].id);
      // Three days before the reset.
      await db.execute(sql`UPDATE users SET trial_ends_at = trial_ends_at - interval '3 days' WHERE id = ${uid}`);
      return uid;
    };
    const reset = async (email: string, newPassword = Q) => {
      await request("vox", email, { noLimits: true });
      const token = lastToken();
      assert.equal((await confirm("vox", { token, newPassword })).status, 200, email);
      return token;
    };
    const trial = async (uid: string) =>
      (await rows(sql`SELECT u.email_verified, u.subscription_status, u.trial_reused_at IS NOT NULL AS reused,
          round(extract(epoch FROM (u.trial_ends_at - now())) / 86400)::int AS days,
          (SELECT count(*)::int FROM account_product_trials t WHERE t.user_id = u.id AND t.ends_at > now()) AS running
        FROM users u WHERE u.id = ${uid}`))[0];

    // The code was lost: in, with ONE trial from today, and one alert.
    const lost = await signUp("vox-lost-code@example.com");
    const used = await reset("vox-lost-code@example.com");
    assert.ok(await canSignIn("vox", "vox-lost-code@example.com", Q));
    assert.deepEqual(await trial(lost), { email_verified: true, subscription_status: "trialing", reused: false, days: 14, running: 1 });
    assert.deepEqual(alerts, [`trial_signup:${lost}`], "one alert");
    // The same link again, then a second reset later: no other trial.
    assert.equal((await confirm("vox", { token: used, newPassword: "third-pass-789" })).status, 400);
    await db.execute(sql`UPDATE users SET trial_ends_at = trial_ends_at - interval '5 days' WHERE id = ${lost}`);
    await reset("vox-lost-code@example.com", "fourth-pass-789");
    assert.equal((await trial(lost)).days, 9, "verified: the trial isn't started again");
    assert.equal(alerts.length, 1);

    // The address already had a trial: in, no new one.
    const again = await signUp("vox-again@example.com");
    await db.execute(sql`INSERT INTO trial_history (email_hash, site) VALUES (${trialEmailHash(trialEmailKey()!, "vox-again@example.com")}, 'vox')`);
    await reset("vox-again@example.com");
    assert.ok(await canSignIn("vox", "vox-again@example.com", Q));
    assert.deepEqual(await trial(again), { email_verified: true, subscription_status: "trial_paused", reused: true, days: 0, running: 0 });

    // Two resets at once with one link: one trial, one alert.
    const twice = await signUp("vox-twice@example.com");
    await request("vox", "vox-twice@example.com", { noLimits: true });
    const link = lastToken();
    alerts.length = 0;
    const both = await Promise.all(["race-pass-a1", "race-pass-b2"].map((newPassword) => confirm("vox", { token: link, newPassword })));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
    assert.deepEqual(await trial(twice), { email_verified: true, subscription_status: "trialing", reused: false, days: 14, running: 1 });
    assert.equal(alerts.length, 1);

    // The account holds something: ONLY its password (and "verified") changes.
    const holds: [string, (uid: string) => ReturnType<typeof sql>][] = [
      ["call", (u) => sql`INSERT INTO calls (user_id) VALUES (${u})`],
      ["agent", (u) => sql`INSERT INTO connectors (user_id, name, mode) VALUES (${u}, 'Mock', 'lead')`],
      ["deleted agent", (u) => sql`INSERT INTO connectors (user_id, name, mode, deleted_at) VALUES (${u}, 'Mock', 'lead', now())`],
      ["number", (u) => sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${u}, '+15005550009')`],
      ["contact", (u) => sql`INSERT INTO client_visits (user_id, event_id, client_phone, starts_at) VALUES (${u}, 'mock', '+15005550010', now())`],
      ["order", (u) => sql`INSERT INTO payment_orders (user_id, plan_key, period, currency, coin, expected_amount, expires_at) VALUES (${u}, 'premium', 'monthly', 'EUR', '3', 1, now())`],
      ["paid until", (u) => sql`UPDATE users SET paid_until = now() + interval '20 days' WHERE id = ${u}`],
      ["active plan", (u) => sql`UPDATE users SET subscription_status = 'active' WHERE id = ${u}`],
      ["card", (u) => sql`UPDATE users SET card_last4 = '0000' WHERE id = ${u}`],
      ["calendar", (u) => sql`UPDATE users SET google_refresh_token = 'mock' WHERE id = ${u}`],
      ["sheet", (u) => sql`UPDATE users SET google_sheet_id = 'mock' WHERE id = ${u}`],
      ["connected agent", (u) => sql`UPDATE agent_configs SET tools_config = '{"clientAgent":{"enabled":true}}'::jsonb WHERE user_id = ${u}`],
      ["admin", (u) => sql`UPDATE users SET role = 'admin' WHERE id = ${u}`],
    ];
    const all = async (uid: string) =>
      JSON.stringify([
        (await rows(sql`SELECT to_jsonb(u) - 'password_hash' - 'email_verified' AS r FROM users u WHERE id = ${uid}`))[0].r,
        await rows(sql`SELECT to_jsonb(a) AS r FROM agent_configs a WHERE user_id = ${uid}`),
        await rows(sql`SELECT to_jsonb(t) AS r FROM account_product_trials t WHERE user_id = ${uid}`),
      ]);
    for (const [i, [what, write]] of holds.entries()) {
      const email = `vox-holds-${i}@example.com`;
      const uid = await signUp(email);
      await db.execute(write(uid));
      alerts.length = 0;
      const before = await all(uid);
      await reset(email);
      assert.equal(await all(uid), before, `${what}: nothing else moved, the trial's dates neither`);
      assert.equal((await trial(uid)).email_verified, true, `${what}: verified`);
      assert.ok(await canSignIn("vox", email, Q), `${what}: in`);
      assert.deepEqual(alerts, [], `${what}: no new trial, no alert`);
    }
    // Every table keyed by user_id counts, but the sign-up's own.
    const { IN_USE_TABLES } = await import("../../lib/auth/account-in-use");
    const keyed = (await rows(sql`SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'user_id'`)).map((r) => String(r.t));
    const own = ["account_product_trials", "agent_configs", "email_verifications", "events", "password_resets", "product_notify_requests"];
    assert.deepEqual(IN_USE_TABLES.map((t) => getTableName(t)).sort(), keyed.filter((t) => !own.includes(t)).sort());

    // A check that can't be read: nothing is written, and the link still works.
    const stuck = await signUp("vox-stuck@example.com");
    await request("vox", "vox-stuck@example.com", { noLimits: true });
    const stuckToken = lastToken();
    const stuckBefore = await all(stuck);
    await db.execute(sql`ALTER TABLE client_visits RENAME TO client_visits_away`);
    await assert.rejects(confirm("vox", { token: stuckToken, newPassword: Q }));
    await db.execute(sql`ALTER TABLE client_visits_away RENAME TO client_visits`);
    assert.equal(await all(stuck), stuckBefore);
    assert.equal((await trial(stuck)).email_verified, false);
    assert.equal((await confirm("vox", { token: stuckToken, newPassword: Q })).status, 200);
    assert.equal((await trial(stuck)).days, 14);
    signupAlertDeps.alert = realAlert;
    console.log(`ok: a reset before verification: the sign-up's own step, one trial; ${holds.length} kinds of accounts in use only get their password`);
  }

  // ── 6. Single use under concurrency ───────────────────────────────────
  {
    await request("vox", "vox-owner@example.com", { noLimits: true });
    const token = lastToken();
    const pws = ["race-pass-1", "race-pass-2", "race-pass-3", "race-pass-4", "race-pass-5", "race-pass-6"];
    const results = await Promise.all(pws.map((newPassword) => confirm("vox", { token, newPassword })));
    const winners = results.map((r, i) => (r.status === 200 ? i : -1)).filter((i) => i >= 0);
    assert.equal(winners.length, 1, `exactly one confirm wins (${results.map((r) => r.status).join(",")})`);
    assert.ok(results.every((r, i) => i === winners[0] || (r.status === 400 && (r.body as { error: string }).error === "invalid_token")), "the rest: the generic error");
    assert.ok(await canSignIn("vox", "vox-owner@example.com", pws[winners[0]]), "the winner's password is the one set");
    for (const [i, p] of pws.entries()) if (i !== winners[0]) assert.equal(await canSignIn("vox", "vox-owner@example.com", p), false);
    assert.equal((await rows(sql`SELECT count(*)::int AS n FROM password_resets WHERE user_id = ${VOX} AND used_at IS NULL`))[0].n, 0);
    console.log(`ok: ${pws.length} concurrent confirms of one token: exactly one wins`);
  }

  // ── 7. The rate limits, in the shared DB limiter ──────────────────────
  {
    const n0 = sent.length;
    const ip = freshIp();
    assert.equal((await request("vox", "vox-other@example.com", { ip })).status, 200);
    assert.equal((await request("vox", "vox-other@example.com", { ip: freshIp() })).status, 200, "a double tap: the same 200");
    assert.equal(sent.length, n0 + 1, "…and one e-mail (60 s cooldown per (site, address))");
    const spray = freshIp();
    const st: number[] = [];
    for (let i = 0; i < 11; i++) st.push((await request("vox", `spray${i}@example.com`, { ip: spray })).status);
    assert.deepEqual(st, [...Array(10).fill(200), 429], "10 per hour per IP");
    const cst: number[] = [];
    const cip = freshIp();
    for (let i = 0; i < 21; i++) cst.push((await confirm("vox", { token: "B".repeat(43), newPassword: Q }, cip)).status);
    assert.deepEqual(cst, [...Array(20).fill(400), 429], "confirm: 20 per hour per IP");
    console.log("ok: DB limiter: cooldown silent, 10/h per IP on request, 20/h per IP on confirm");
  }

  // ── 8. GET /api/dashboard/me: the session's own account ───────────────
  {
    g.__campgateSession = null;
    assert.equal((await me(new Request("http://test.local/api/dashboard/me")))!.status, 401, "signed out");
    g.__campgateSession = { user: { id: VOX } };
    const res = (await me(new Request("http://test.local/api/dashboard/me")))!;
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const body = (await res.json()) as Record<string, unknown>;
    assert.deepEqual(
      Object.keys(body).sort(),
      ["displayName", "email", "emailVerified", "hasPassword", "locale", "products", "site", "subscription"],
      "exactly the documented keys",
    );
    assert.equal(body.displayName, "Mock Vox Co");
    assert.equal(body.email, "vox-owner@example.com");
    assert.equal(body.site, "vox");
    assert.equal(body.locale, "en");
    assert.equal(body.hasPassword, true);
    assert.deepEqual(Object.keys(body.subscription as object).sort(), ["plan", "status", "trialEndsAt"]);
    assert.deepEqual(Object.keys(body.products as object).sort(), ["addons", "base", "entries", "notifyRequested", "source", "trials"]);
    const dump = JSON.stringify(body);
    assert.ok(!dump.includes(await hashOf(VOX)) && !/password_?hash/i.test(dump), "never the hash");
    // A Google-only account reads hasPassword false.
    await db.execute(sql`UPDATE users SET password_hash = '' WHERE id = ${OTHER}`);
    g.__campgateSession = { user: { id: OTHER } };
    assert.equal(((await (await me(new Request("http://test.local/api/dashboard/me")))!.json()) as { hasPassword: boolean }).hasPassword, false);
    // An account that no longer exists.
    g.__campgateSession = { user: { id: id(0x7ff) } };
    assert.equal((await me(new Request("http://test.local/api/dashboard/me")))!.status, 404);
    g.__campgateSession = null;
    console.log("ok: GET /api/dashboard/me: own account only, documented keys, never the hash; 401 / 404");
  }

  // ── SITE9: the same e-mail on reception and vox; a reset reaches only its site's row
  {
    const REC_TWIN = id(0x705);
    const INVALID = { status: 400, body: { ok: false, error: "invalid_token" } };
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale) VALUES
      (${REC_TWIN}, 'Vox-Owner@Example.com', ${hashP}, 'user', true, 'reception', 'fr')`);
    const voxHash = await hashOf(VOX);
    const voxResets = (await resets(VOX)).length;
    const before = sent.length;
    assert.equal((await request("reception", "vox-owner@example.com", { noLimits: true })).status, 200);
    assert.equal(sent.length, before + 1, "one e-mail");
    assert.equal(sent.at(-1)!.site, "reception");
    assert.ok(sent.at(-1)!.link.startsWith("https://app.example.com"), "the link is on reception's origin");
    assert.equal((await resets(REC_TWIN)).length, 1, "the token belongs to the reception row");
    assert.equal((await resets(VOX)).length, voxResets, "no token for the vox row with the same e-mail");
    const token = lastToken();
    assert.deepEqual(await confirm("vox", { token, newPassword: "mock-reset-pass-9" }), INVALID, "the reception token on vox = the generic error");
    assert.deepEqual(await confirm("reception", { token, newPassword: "mock-reset-pass-9" }), { status: 200, body: { ok: true, signInRequired: true } });
    assert.equal(await hashOf(VOX), voxHash, "the vox row's password is untouched");
    assert.ok(await canSignIn("reception", "vox-owner@example.com", "mock-reset-pass-9"), "reception signs in with the new password");
    assert.equal(await canSignIn("vox", "vox-owner@example.com", "mock-reset-pass-9"), false, "vox does not");
    console.log("ok: SITE9: the same e-mail on two sites; the reset reaches only the requesting site's row");
  }

  console.log("site7-password-reset-db: all assertions passed");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

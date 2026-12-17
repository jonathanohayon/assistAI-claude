// A site that cannot send its verification e-mail creates no account, against
// a THROWAWAY Postgres through the real wiring (lib/verification-limits/deps.ts,
// lib/password-reset/deps.ts, the Google signIn callback with an injected
// cookie store: Google is never called). Only the senders are fakes, and the
// admin alert runs the REAL alertAdmins (real ledger dedup) with fake
// recipients / transport: nothing is ever sent.
//   - vox e-mail sign-up, EMAIL_FROM_VOX unset → signup_unavailable; every
//     table byte-identical (md5) but events and the alert ledger (no users
//     row, trial, agent_configs, product / trial rows, rate-limit slot... no
//     "New trial signup" alert); two attempts → ONE admin alert;
//   - Google sign-up on vox, unset → the vox sign-up page with
//     ?notice=signup_unavailable, no row;
//   - resend + reset request on vox, unset → the neutral 200 { ok: true },
//     email_verifications / password_resets / limiter rows identical;
//   - reception, vox unset → sign-up, resend, reset work as today;
//   - EMAIL_FROM_VOX set → the SAME e-mail signs up (no "exists"), Google too.
// Plain `npm test` skips it. Run with: bash scripts/signup-sender-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const url = process.env.SIGNUP_SENDER_DB_URL;
if (!url) {
  console.log("SKIPPED signup-sender-db (set SIGNUP_SENDER_DB_URL — see scripts/signup-sender-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
process.env.DATABASE_URL = url;
// VP 17/12: one trial per e-mail fails CLOSED without TRIAL_EMAIL_KEY (a
// verified account's trial is DEFERRED). A run-time key keeps this suite's
// sign-ups on today's fresh trial (no trial_history row exists here).
// Random, never printed.
process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");
process.env.AUTH_SECRET = "mock-auth-secret-signup-sender-db";

const VOX_FROM = "Vox Tamara <noreply@vox.example.com>";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { alertAdmins } = await import("../../lib/alerts");
  const { siteEmailDeps } = await import("../../lib/site-email");
  const { resendDeps, signupDeps } = await import("../../lib/verification-limits/deps");
  const { handleResendCode } = await import("../../lib/verification-limits/resend");
  const { signupWithEmail } = await import("../../lib/verification-limits/signup");
  const { resetRequestDeps } = await import("../../lib/password-reset/deps");
  const { handleResetRequest } = await import("../../lib/password-reset/request");
  const { googleSignIn } = await import("../../lib/auth/google-sign-in");
  type Site = "reception" | "vox" | "leads";

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };

  // The admin alert: the real alertAdmins (ledger dedup), fake transport, a
  // daytime clock (a "warning" is held in quiet hours) on today's UTC date.
  const alertMails: { to: string; subject: string; body: string }[] = [];
  const day = new Date().toISOString().slice(0, 10);
  const noon = Date.parse(`${day}T10:00:00Z`);
  siteEmailDeps.alert = (a) =>
    alertAdmins(a, {
      emailRecipients: async () => ["admin@example.com"],
      whatsappRecipients: async () => [],
      sendEmail: async (to, m) => {
        alertMails.push({ to, ...m });
        return { ok: true };
      },
      sendWhatsApp: async () => false,
      now: () => noon,
    });
  siteEmailDeps.log = () => {};

  const sent: string[] = [];
  const fakeSend = async (to: string) => {
    sent.push(to);
    return { ok: true };
  };
  const quiet = async () => {};
  const notices: string[] = [];
  const fakeNotice = async (to: string) => {
    notices.push(to);
    return { ok: true };
  };
  const at = (site: Site) => async () => site;
  const signup = (site: Site, email: string, ip: string) =>
    signupWithEmail({ email, locale: "en", ip }, { ...signupDeps, site: at(site), send: fakeSend, sendOwnerNotice: fakeNotice, log: quiet });
  const resend = (site: Site, email: string) =>
    handleResendCode({ body: { email }, headers: new Headers({ "x-real-ip": "192.0.2.80" }) }, { ...resendDeps, site: at(site), send: fakeSend, log: quiet, defer: () => false });
  const reset = (site: Site, email: string, ip: string) =>
    handleResetRequest({ email }, ip, { ...resetRequestDeps, site: at(site), send: async (to) => fakeSend(to), log: quiet, defer: () => false });
  const store = (cookies: Record<string, string>) => ({
    get: (n: string) => (n in cookies ? { value: cookies[n] } : undefined),
    delete: (n: string) => {
      delete cookies[n];
    },
  });
  const google = (site: Site, email: string) =>
    googleSignIn(
      { account: { provider: "google" }, profile: { email, name: "Mock User", email_verified: true } as never },
      store({ signup_plan: "starter", signup_locale: "en", signup_door: "connect" }),
      // A non-reception Google sign-in runs only in per-host auth mode
      // (lib/auth/site-auth.ts siteAuthAvailable).
      { site: at(site), env: { SITE_HOSTS: "reception=app.example.com;leads=leads.example.com;vox=vox.example.com" } },
    );

  // md5 of every public table's rows, but events (logs) and the alert ledger
  // row of app_settings (the limiter's rows ARE included).
  const tables = (await rows(sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'events' ORDER BY 1`)).map((r) => String(r.table_name));
  for (const t of ["users", "agent_configs", "account_product_trials", "email_verifications", "password_resets", "app_settings"]) {
    assert.ok(tables.includes(t), `table ${t} exists`);
  }
  // `limiter: false` also leaves out the rate-limit rows: the sign-up is
  // counted BEFORE the check, as today (it caps probing from one IP).
  const snapshot = async (opts: { limiter: boolean }) => {
    const out: Record<string, string> = {};
    for (const t of tables) {
      const where =
        t !== "app_settings"
          ? sql.raw("")
          : sql.raw(opts.limiter ? `WHERE key <> 'admin_alert_ledger'` : `WHERE key <> 'admin_alert_ledger' AND key NOT LIKE 'rate_limit:%'`);
      const [r] = await rows(sql`SELECT count(*)::int AS n, md5(coalesce(string_agg(x::text, E'\n' ORDER BY x::text), '')) AS h FROM (SELECT * FROM ${sql.identifier(t)} ${where}) x`);
      out[t] = `${r.n}:${r.h}`;
    }
    return out;
  };
  const ledgerKeys = async () => {
    const [r] = await rows(sql`SELECT value FROM app_settings WHERE key = 'admin_alert_ledger'`);
    return r ? Object.keys(JSON.parse(String(r.value))).sort() : [];
  };
  const userCount = async (site: Site, email: string) =>
    Number((await rows(sql`SELECT count(*)::int AS n FROM users WHERE site = ${site} AND lower(email) = ${email}`))[0].n);

  // Mock accounts: an unverified vox account (resend / reset targets) and a reception one.
  assert.equal((await signup("reception", "rec-owner@example.com", "198.51.100.1")).ok, true);
  process.env.EMAIL_FROM_VOX = VOX_FROM;
  assert.equal((await signup("vox", "vox-owner@example.com", "198.51.100.2")).ok, true);
  delete process.env.EMAIL_FROM_VOX;
  await db.execute(sql`DELETE FROM app_settings WHERE key = 'admin_alert_ledger'`);
  await db.execute(sql`UPDATE email_verifications SET created_at = created_at - interval '2 minutes'`);
  sent.length = 0;
  alertMails.length = 0;

  // ── 1. vox e-mail sign-up, sender unset: no account, one alert for two ─
  const before = await snapshot({ limiter: false });
  assert.deepEqual(await signup("vox", "new-visitor@example.com", "203.0.113.10"), { ok: false, error: "signup_unavailable" });
  assert.deepEqual(await signup("vox", "other-visitor@example.com", "203.0.113.11"), { ok: false, error: "signup_unavailable" });
  assert.deepEqual(await snapshot({ limiter: false }), before, "every table byte-identical but the limiter's count (users, agent_configs, trials, products, verifications...)");
  assert.equal(sent.length, 0, "no verification e-mail");
  assert.deepEqual(await ledgerKeys(), [`signup_sender_missing:vox:${day}`], "ONE alert key; no \"New trial signup\"");
  assert.equal(alertMails.length, 1, "two attempts → one admin alert");
  assert.ok(alertMails[0].body.startsWith("vox sign-up attempted but EMAIL_FROM_VOX is unset"));
  assert.doesNotMatch(alertMails[0].subject + alertMails[0].body, /visitor|203\.0\.113/, "no visitor address / IP");
  // Neutral sign-up: the check runs BEFORE the lookup, so an EXISTING vox
  // account gets the very same answer as a new address, and no owner notice.
  await db.execute(sql`UPDATE users SET email_verified = true WHERE site = 'vox' AND email = 'vox-owner@example.com'`);
  const beforeExisting = await snapshot({ limiter: false });
  assert.deepEqual(await signup("vox", "vox-owner@example.com", "203.0.113.12"), { ok: false, error: "signup_unavailable" });
  assert.deepEqual(await snapshot({ limiter: false }), beforeExisting, "existing: nothing written");
  assert.deepEqual(notices, [], "existing: no owner notice while vox sign-up is closed");
  await db.execute(sql`UPDATE users SET email_verified = false WHERE site = 'vox' AND email = 'vox-owner@example.com'`);
  console.log("ok: 1. vox e-mail sign-up, EMAIL_FROM_VOX unset → signup_unavailable for a NEW and an EXISTING address alike, every table identical, one alert for two attempts");

  // ── 2. Google sign-up on vox, unset ────────────────────────────────────
  assert.equal(await google("vox", "g-visitor@example.com"), "/en/inscription?notice=signup_unavailable");
  assert.equal(await google("vox", "g-visitor@example.com"), "/en/inscription?notice=signup_unavailable");
  assert.deepEqual(await snapshot({ limiter: false }), before, "Google: no row anywhere");
  assert.equal(alertMails.length, 1, "still the one alert of the day");
  console.log("ok: 2. Google sign-up on vox, unset → /en/inscription?notice=signup_unavailable, no row, no new alert");

  // ── 3. resend + reset on vox, unset: neutral 200, nothing written ─────
  const neutral = { status: 200, body: { ok: true } };
  const before3 = await snapshot({ limiter: true });
  assert.deepEqual(await resend("vox", "vox-owner@example.com"), neutral);
  assert.deepEqual(await resend("vox", "nobody@example.com"), neutral);
  assert.deepEqual(await reset("vox", "vox-owner@example.com", "203.0.113.20"), neutral);
  assert.deepEqual(await reset("vox", "nobody@example.com", "203.0.113.21"), neutral);
  assert.deepEqual(await snapshot({ limiter: true }), before3, "no verification row, no reset token, no limiter / cooldown slot");
  assert.equal(sent.length, 0);
  assert.equal(alertMails.length, 1, "same key: no second alert");
  console.log("ok: 3. resend + reset request on vox, unset → the neutral 200 { ok: true }, email_verifications / password_resets / limiter identical");

  // ── 4. Reception, vox unset: as today ──────────────────────────────────
  assert.equal((await signup("reception", "rec-new@example.com", "198.51.100.3")).ok, true);
  assert.equal(await userCount("reception", "rec-new@example.com"), 1);
  assert.deepEqual(sent, ["rec-new@example.com"]);
  await db.execute(sql`UPDATE email_verifications SET created_at = created_at - interval '2 minutes'`);
  assert.deepEqual(await resend("reception", "rec-new@example.com"), neutral);
  assert.deepEqual(sent, ["rec-new@example.com", "rec-new@example.com"], "reception resend sent");
  assert.deepEqual(await reset("reception", "rec-owner@example.com", "198.51.100.4"), neutral);
  assert.equal(sent.length, 3, "reception reset sent");
  assert.equal(Number((await rows(sql`SELECT count(*)::int AS n FROM password_resets pr JOIN users u ON u.id = pr.user_id WHERE u.email = 'rec-owner@example.com'`))[0].n), 1, "reception token written");
  assert.equal(await google("reception", "rec-google@example.com"), true, "reception Google sign-up");
  assert.equal(await userCount("reception", "rec-google@example.com"), 1);
  console.log("ok: 4. reception with EMAIL_FROM_VOX unset: e-mail + Google sign-up, resend, reset as today");

  // ── 5. The vox sender set: the SAME e-mails go through ────────────────
  process.env.EMAIL_FROM_VOX = VOX_FROM;
  sent.length = 0;
  const again = await signup("vox", "new-visitor@example.com", "203.0.113.13");
  assert.equal(again.ok, true, "the refused e-mail signs up (no \"exists\")");
  assert.equal(await userCount("vox", "new-visitor@example.com"), 1);
  assert.deepEqual(sent, ["new-visitor@example.com"]);
  assert.equal(await google("vox", "g-visitor@example.com"), true, "Google on vox signs up");
  assert.equal(await userCount("vox", "g-visitor@example.com"), 1);
  delete process.env.EMAIL_FROM_VOX;
  console.log("ok: 5. EMAIL_FROM_VOX set → the same e-mail and the same Google account sign up on vox");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

// The neutral sign-up with the PASSWORD AT VERIFICATION, on a THROWAWAY
// Postgres, with the real wiring (lib/verification-limits/deps.ts: real
// limiter, real provisioning, real codes, real setup / activation, the real
// admin-alert ledger with a fake transport, a REAL Auth.js callback for the
// session cookie). Only the senders and the logger are replaced: nothing is
// ever sent. Mock data only (example.com, documentation IPs).
//   1. every layout (new / verified / Google / unverified / legacy) answers
//      the SAME outcome before any lookup; a new account holds NO password,
//      no alert at sign-up; no row and no code for an existing address; a
//      legacy row's password is wiped;
//   2. the owner notice at most once per address per day (HMAC key);
//   3. timing: a new and an existing address do the same work before the
//      answer (dep calls traced, no lookup on the response path);
//   4. the whole flow: sign-up → code → abandon → sign-up again (immediately,
//      after the TTL) → a fresh code (the old one void) → verify → setup (no
//      cookie, still unverified) → set-password → verified + password +
//      session cookie + next; a reused / expired / other-site setup →
//      invalid_setup; too_short; the 5-a-day cap holds;
//   5. an abandoned flow leaves an unverified, passwordless account that
//      cannot sign in; password sign-in on an unverified account is the
//      generic refusal; the pre-registration attack is closed;
//   6. a LEGACY row (unverified + a password + a live session) reused by a
//      sign-up: the password gone, the session ended, then the new flow;
//   7. the account's life starts at verification: an old row (old trial
//      clock, a modified config, no alert) → a full trial from now, the seed
//      config, exactly one "New trial signup" alert;
//   8. a Google sign-up: verified at once, no code, no password step;
//   9. the one-time session token: single use, this site, verified only, stale refused.
// Skipped in a plain `npm test`. Run with: bash scripts/neutral-signup-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const url = process.env.NEUTRAL_SIGNUP_DB_URL;
if (!url) {
  console.log("SKIPPED neutral-signup-db (set NEUTRAL_SIGNUP_DB_URL — see scripts/neutral-signup-db.sh)");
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
process.env.AUTH_SECRET ??= "neutral-signup-mock-auth-secret";

async function main() {
  const { sql } = await import("drizzle-orm");
  const bcrypt = (await import("bcryptjs")).default;
  const { db } = await import("../../lib/db");
  const { signupDeps, verifyDeps, setPasswordDeps } = await import("../../lib/verification-limits/deps");
  const { signupWithEmail } = await import("../../lib/verification-limits/signup");
  const { handleVerifyCode } = await import("../../lib/verification-limits/verify");
  const { handleSetPassword } = await import("../../lib/verification-limits/set-password");
  const P = await import("../../lib/verification-limits/policy");
  const { CODE_TTL_MINUTES } = await import("../../lib/verify-code");
  const S = await import("../../lib/auth/signup-session");
  const SU = await import("../../lib/auth/signup-setup");
  const { agentConfigSeed } = await import("../../lib/auth/provision-tenant");
  const { credentialsAuthorize } = await import("../../lib/auth/credentials-authorize");
  const { credentialsDeps } = await import("../../lib/auth/credentials-deps");
  const { sessionJwt } = await import("../../lib/auth/session-jwt");
  const { sessionJwtDeps } = await import("../../lib/auth/session-jwt-deps");
  const { googleSignIn } = await import("../../lib/auth/google-sign-in");
  const { TRIAL_PLAN_KEY } = await import("../../lib/plans");
  const { Auth, skipCSRFCheck } = await import("@auth/core");
  const Credentials = (await import("@auth/core/providers/credentials")).default;
  type Site = "reception" | "vox" | "leads";

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  const codes = new Map<string, string[]>();
  const notices: Array<{ to: string; googleOnly: boolean }> = [];
  const quiet = async () => {};
  const signupD = {
    ...signupDeps,
    send: async (to: string, code: string) => (codes.set(to, [...(codes.get(to) ?? []), code]), { ok: true }),
    sendOwnerNotice: async (to: string, _l: string | null, _s: Site, googleOnly: boolean) => (notices.push({ to, googleOnly }), { ok: true }),
    log: quiet,
  };
  let ipN = 0;
  const nextIp = () => `198.51.100.${(ipN++ % 250) + 1}`;
  const signup = (email: string, site: Site = "reception") =>
    signupWithEmail({ email, locale: "fr", ip: nextIp() }, { ...signupD, site: async () => site });
  const lastCode = (email: string) => codes.get(email)?.at(-1) ?? "";
  const resetLimits = () => db.execute(sql`DELETE FROM app_settings WHERE key IN (${`rate_limit:${P.SIGNUP_BUCKET}`}, 'rate_limit:verif_verify_ip', 'rate_limit:verif_verify_address', 'rate_limit:verif_verify_global')`);
  const userOf = async (email: string, site: Site = "reception") => (await rows(sql`SELECT * FROM users WHERE site = ${site} AND lower(email) = ${email}`))[0];
  const verify = (email: string, code: string, site: Site = "reception") =>
    handleVerifyCode({ body: { email, code }, headers: new Headers({ "x-real-ip": nextIp() }) }, { ...verifyDeps, site: async () => site, log: quiet });
  const alertKeys = async () => {
    const [r] = await rows(sql`SELECT value FROM app_settings WHERE key = 'admin_alert_ledger'`);
    return r ? Object.keys(JSON.parse(String(r.value))) : [];
  };
  const signupAlerts = async (id: unknown) => (await alertKeys()).filter((k) => k === `trial_signup:${id}`).length;
  const canSignIn = async (email: string, password: string, site: Site = "reception") =>
    (await credentialsAuthorize({ email, password }, { ...credentialsDeps, site: async () => site, log: quiet })) !== null;

  // The session provider exactly as auth.ts declares it, with production's jwt callback.
  const authCallback = (token: string, site: Site = "reception") =>
    Auth(
      new Request(`http://localhost:3000/api/admin/auth/callback/${S.SIGNUP_SESSION_PROVIDER}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token, callbackUrl: "/onboarding" }),
      }),
      {
        basePath: "/api/admin/auth",
        secret: process.env.AUTH_SECRET,
        trustHost: true,
        skipCSRFCheck: skipCSRFCheck as never,
        session: { strategy: "jwt", maxAge: 3600 },
        pages: { signIn: "/login", error: "/login" },
        providers: [
          Credentials({
            id: S.SIGNUP_SESSION_PROVIDER,
            name: S.SIGNUP_SESSION_PROVIDER,
            credentials: { token: {} },
            authorize: async (creds) => S.consumeSignupSessionToken(creds?.token, site),
          }),
        ],
        callbacks: { jwt: (p) => sessionJwt(p as never, { ...sessionJwtDeps, site: async () => site }) },
      },
    );
  const sessionCookie = (r: Response) => r.headers.getSetCookie().find((c) => /^(__Secure-)?authjs\.session-token=/.test(c)) ?? null;
  // set-password with the production deps, its session started through the REAL Auth.js callback.
  const cookies: string[] = [];
  const setPassword = (setup: unknown, password: string, site: Site = "reception") =>
    handleSetPassword(
      { body: { setup, password }, headers: new Headers({ "x-real-ip": nextIp() }) },
      {
        ...setPasswordDeps,
        site: async () => site,
        hashPassword: (p) => bcrypt.hash(p, 4),
        startSession: (userId, s) =>
          S.startSignupSession(userId, s, async (_provider, { token }) => {
            const r = await authCallback(token, s);
            const c = sessionCookie(r);
            if (c) cookies.push(c);
            return r.headers.get("location") ?? "";
          }),
        log: quiet,
      },
    );

  // ── 1. Every layout: the same outcome; the effects ──────────────────────
  const insertUser = async (email: string, o: { verified: boolean; hash: string; daysOld?: number }) => {
    const [r] = await rows(sql`INSERT INTO users (email, password_hash, email_verified, site, locale, created_at)
      VALUES (${email}, ${o.hash}, ${o.verified}, 'reception', 'he', now() - make_interval(days => ${o.daysOld ?? 1}))
      RETURNING id`);
    return String(r.id);
  };
  const strangerHash = await bcrypt.hash("stranger-pass-1", 4);
  await insertUser("verified@example.com", { verified: true, hash: strangerHash });
  await insertUser("google@example.com", { verified: true, hash: "" });
  await insertUser("pending@example.com", { verified: false, hash: "" });
  await insertUser("legacy@example.com", { verified: false, hash: strangerHash });
  const shapes = new Set<string>();
  for (const email of ["new@example.com", "verified@example.com", "google@example.com", "pending@example.com", "legacy@example.com"]) {
    await resetLimits();
    const before = Number((await rows(sql`SELECT count(*)::int AS n FROM users`))[0].n);
    const out = await signup(email.toUpperCase());
    shapes.add(JSON.stringify(out).replace(email, "<typed>"));
    assert.deepEqual(out, { ok: true, next: "check_inbox", email }, email);
    const after = Number((await rows(sql`SELECT count(*)::int AS n FROM users`))[0].n);
    const u = await userOf(email);
    if (email === "new@example.com") {
      assert.equal(after, before + 1);
      assert.equal(u.password_hash, "", "a new account holds NO password");
      assert.equal(u.email_verified, false);
      assert.equal(codes.get(email)?.length, 1);
      assert.equal(await signupAlerts(u.id), 0, "no 'New trial signup' alert at sign-up");
    } else if (email === "verified@example.com" || email === "google@example.com") {
      assert.equal(after, before, `${email}: no row`);
      assert.equal(codes.get(email), undefined, `${email}: no code`);
      assert.deepEqual(notices.at(-1), { to: email, googleOnly: email === "google@example.com" });
    } else {
      assert.equal(after, before, `${email}: the row is reused`);
      assert.equal(codes.get(email)?.length, 1, `${email}: a fresh code`);
      assert.equal(u.password_hash, "", `${email}: no password on the row`);
    }
  }
  assert.equal(shapes.size, 1, [...shapes].join(" | "));
  console.log("ok 1. new / verified / Google / unverified / legacy → one outcome; new = no password, no alert; legacy wiped");

  // ── 2. The owner notice: once per address per day ───────────────────────
  notices.length = 0;
  for (let i = 0; i < 3; i++) {
    await resetLimits();
    await signup("google@example.com");
  }
  assert.deepEqual(notices, [], "already sent today (section 1)");
  const noticeKey = `rate_limit:${P.OWNER_NOTICE_BUCKET}`;
  const [nr] = await rows(sql`SELECT value FROM app_settings WHERE key = ${noticeKey}`);
  const moved = Object.fromEntries(Object.entries(JSON.parse(String(nr.value)) as Record<string, number[]>).map(([k, ts]) => [k, ts.map((t) => t - 25 * 3_600_000)]));
  await db.execute(sql`UPDATE app_settings SET value = ${JSON.stringify(moved)} WHERE key = ${noticeKey}`);
  await signup("google@example.com");
  await signup("google@example.com");
  assert.deepEqual(notices, [{ to: "google@example.com", googleOnly: true }], "the next day: exactly one more, Google wording");
  for (const k of Object.keys(moved)) assert.ok(!k.includes("@") && /^[A-Za-z0-9_-]{43}$/.test(k), "HMAC keys");
  console.log("ok 2. owner notice at most once per address per day (HMAC-keyed ledger)");

  // ── 3. Timing: the answer comes before the lookup ───────────────────────
  // Compares the WORK on the response path, not milliseconds (a wall-clock
  // window flaked under machine load). Every dep is wrapped by a recorder;
  // defer records the task and does not run it (production: after()). The
  // property: a new and an existing address make the SAME dep calls before
  // the answer, and none of them touches the address (no findUser /
  // provision / createCode / send / sendOwnerNotice) — so the response time
  // cannot depend on whether the address exists.
  {
    const ADDRESS_WORK = ["findUser", "provision", "createCode", "send", "sendOwnerNotice", "wipeUnverifiedPassword"];
    const traced = () => {
      const calls: string[] = [];
      const tasks: Array<() => Promise<void>> = [];
      const d = Object.fromEntries(
        Object.entries(signupD).map(([k, v]) => [k, typeof v === "function" ? (...a: unknown[]) => (calls.push(k), (v as (...x: unknown[]) => unknown)(...a)) : v]),
      ) as typeof signupD;
      d.defer = (task) => (calls.push("defer"), tasks.push(task), true);
      return { calls, tasks, d };
    };
    const responsePath = async (email: string) => {
      await resetLimits();
      const t = traced();
      const out = await signupWithEmail({ email, locale: "fr", ip: nextIp() }, t.d);
      assert.deepEqual(out, { ok: true, next: "check_inbox", email }, email);
      return t;
    };
    let n = 0;
    const traces = new Set<string>();
    for (let i = 0; i < 3; i++) {
      for (const email of [`timing-new-${n++}@example.com`, "verified@example.com", "google@example.com", "pending@example.com"]) {
        const t = await responsePath(email);
        assert.deepEqual(t.calls, ["consume", "site", "defer"], `${email}: the response path is the limiter, the site, the deferral`);
        assert.ok(!t.calls.some((c) => ADDRESS_WORK.includes(c)), `${email}: no address work before the answer`);
        assert.equal(t.tasks.length, 1, `${email}: one deferred task`);
        traces.add(JSON.stringify(t.calls));
      }
    }
    assert.equal(traces.size, 1, `the same work before the answer: ${[...traces].join(" | ")}`);
    assert.equal(await userOf("timing-new-1@example.com"), undefined, "nothing was looked up or created on the response path");
    // The address work exists: it is the deferred task (run here, it looks the address up and provisions).
    const later = await responsePath("timing-deferred@example.com");
    await later.tasks[0]();
    assert.deepEqual(later.calls.slice(3, 5), ["findUser", "provision"], "the lookup and the branch run in the deferred task");
    assert.ok(await userOf("timing-deferred@example.com"), "the deferred task created the account");
  }
  console.log("ok 3. a new and an existing address do the same work before the answer (no lookup on the response path)");

  // ── 4. The whole flow, with an abandon ──────────────────────────────────
  {
    const E = "flow@example.com";
    await resetLimits();
    await signup(E);
    const first = lastCode(E);
    // Abandon; sign up again at once: the 60 s cooldown, the first code still valid.
    await signup(E);
    assert.equal(codes.get(E)!.length, 1, "immediately: nothing sent");
    // After the TTL: a FRESH code on the same row; the old one is void.
    await db.execute(sql`UPDATE email_verifications SET created_at = created_at - make_interval(mins => ${CODE_TTL_MINUTES + 1}),
      expires_at = expires_at - make_interval(mins => ${CODE_TTL_MINUTES + 1}) WHERE user_id = (SELECT id FROM users WHERE email = ${E})`);
    await signup(E);
    assert.equal(codes.get(E)!.length, 2, "after the TTL: a fresh code");
    assert.equal(Number((await rows(sql`SELECT count(*)::int AS n FROM users WHERE email = ${E}`))[0].n), 1, "one row");
    const fresh = lastCode(E);
    assert.deepEqual((await verify(E, first)).body, { ok: false, error: "invalid_code" }, "the old code is void");
    // verify → setup, NO cookie, still unverified, code consumed.
    const v = await verify(E, fresh);
    assert.equal(v.status, 200);
    const setup = (v.body as { setup?: string }).setup!;
    assert.ok(SU.isSetupShaped(setup), "a 43-char base64url setup");
    assert.deepEqual(Object.keys(v.body).sort(), ["ok", "setup"]);
    assert.equal((await userOf(E)).email_verified, false, "not verified by the code");
    assert.equal((await userOf(E)).password_hash, "", "no password yet");
    assert.deepEqual((await verify(E, fresh)).body, { ok: false, error: "invalid_code" }, "the code is consumed");
    assert.equal((await rows(sql`SELECT count(*)::int AS n FROM app_settings WHERE key LIKE ${`%${setup}%`} OR value LIKE ${`%${setup}%`}`))[0].n, 0, "the setup is stored only as a hash");
    // too_short: nothing consumed.
    assert.deepEqual((await setPassword(setup, "short")).body, { ok: false, error: "too_short" });
    // Another site's request: the generic refusal (and the setup is not burned: it is bound to its site).
    assert.deepEqual((await setPassword(setup, "flow-pass-123", "vox")).body, { ok: false, error: "invalid_setup" });
    cookies.length = 0;
    const done = await setPassword(setup, "flow-pass-123");
    assert.deepEqual([done.status, done.body], [200, { ok: true, next: "/onboarding" }]);
    const u = await userOf(E);
    assert.equal(u.email_verified, true, "verified at the password step");
    assert.ok(await bcrypt.compare("flow-pass-123", String(u.password_hash)), "the chosen password");
    assert.equal(cookies.length, 1, "the session cookie is set");
    assert.ok(await canSignIn(E, "flow-pass-123"), "signs in with it");
    assert.deepEqual((await setPassword(setup, "other-pass-123")).body, { ok: false, error: "invalid_setup" }, "a used setup");
    // An expired setup.
    await signup("late@example.com");
    const lv = await verify("late@example.com", lastCode("late@example.com"));
    const lateSetup = (lv.body as { setup: string }).setup;
    await db.execute(sql`UPDATE app_settings SET updated_at = now() - make_interval(mins => ${SU.SETUP_TTL_MINUTES + 1}) WHERE starts_with(key, ${SU.SETUP_PREFIX})`);
    assert.deepEqual((await setPassword(lateSetup, "late-pass-123")).body, { ok: false, error: "invalid_setup" }, "expired");
    assert.equal((await userOf("late@example.com")).email_verified, false);
    assert.equal(SU.SETUP_TTL_MINUTES, 10);
    // The cap of 5 codes a day holds across sign-ups.
    for (let i = 0; i < 8; i++) {
      await db.execute(sql`UPDATE email_verifications SET created_at = created_at - interval '2 minutes' WHERE user_id = (SELECT id FROM users WHERE email = 'late@example.com')`);
      await resetLimits();
      await signup("late@example.com");
    }
    assert.equal(codes.get("late@example.com")!.length, P.CODES_ISSUED_PER_ADDRESS_PER_DAY, "≤ 5 codes a day");
    console.log("ok 4. sign-up → abandon → sign-up again → fresh code (old void) → setup (no cookie, unverified) → set-password → verified + password + cookie + next; used / expired / other-site setup → invalid_setup; too_short; cap");
  }

  // ── 5. Abandoned flows and unverified sign-in ───────────────────────────
  {
    assert.equal(await canSignIn("late@example.com", ""), false);
    assert.equal(await canSignIn("pending@example.com", "anything-123"), false, "abandoned: unverified, passwordless, cannot sign in");
    // An unverified row holding a password (set by hand here) still cannot sign in, even with it: generic, one compare.
    const id = await insertUser("hand-set@example.com", { verified: false, hash: await bcrypt.hash("known-pass-1", 4) });
    const events: string[] = [];
    const hashes: string[] = [];
    const r = await credentialsAuthorize(
      { email: "hand-set@example.com", password: "known-pass-1" },
      {
        ...credentialsDeps,
        site: async () => "reception",
        compare: async (p, h) => (hashes.push(h), bcrypt.compare(p, h)),
        log: async (e) => void events.push(e.event),
      },
    );
    assert.equal(r, null, "the right password of an unverified account: refused");
    assert.equal(hashes.length, 1, "one compare");
    assert.notEqual(hashes[0], (await userOf("hand-set@example.com")).password_hash, "never against its own hash");
    assert.ok(events.includes("login_unverified"));
    assert.ok(id);
    // Pre-registration: a stranger signs up the victim's address → the row holds NO password; the inbox owner chooses it.
    await resetLimits();
    await signup("victim@example.com");
    assert.equal((await userOf("victim@example.com")).password_hash, "", "the stranger's sign-up holds no password");
    const vv = await verify("victim@example.com", lastCode("victim@example.com"));
    await setPassword((vv.body as { setup: string }).setup, "victim-own-pass-1");
    assert.ok(await canSignIn("victim@example.com", "victim-own-pass-1"), "the inbox owner's password");
    console.log("ok 5. abandoned = unverified + passwordless, no sign-in; unverified sign-in → generic, one compare; pre-registration closed");
  }

  // ── 6. A LEGACY row: unverified + a password + a live session ───────────
  {
    const E = "legacy-live@example.com";
    const id = await insertUser(E, { verified: false, hash: await bcrypt.hash("legacy-pass-1", 4) });
    // The session that row could hold under the old flow (its token bound to the hash).
    const token = await sessionJwt(
      { token: { email: E }, user: { id }, account: { provider: "credentials" }, trigger: "signIn" },
      { ...sessionJwtDeps, site: async () => "reception" },
    );
    assert.ok(token && (await sessionJwt({ token: { ...token } }, { ...sessionJwtDeps, site: async () => "reception" })), "precondition: a live session");
    await resetLimits();
    await signup(E);
    assert.equal((await userOf(E)).password_hash, "", "the legacy password is wiped");
    assert.equal(await canSignIn(E, "legacy-pass-1"), false, "the old password: the generic refusal");
    assert.equal(await sessionJwt({ token: { ...token! } }, { ...sessionJwtDeps, site: async () => "reception" }), null, "the old session ends (fingerprint)");
    const v = await verify(E, lastCode(E));
    const r = await setPassword((v.body as { setup: string }).setup, "legacy-new-pass-1");
    assert.equal(r.status, 200);
    assert.ok(await canSignIn(E, "legacy-new-pass-1"), "the new password signs in");
    assert.equal(await signupAlerts(id), 1, "one signup alert, at verification");
    console.log("ok 6. legacy row: password wiped, old session ended, then code → setup → new password → signed in");
  }

  // ── 7. Life starts at verification ──────────────────────────────────────
  {
    const E = "old-trial@example.com";
    await resetLimits();
    await signup(E);
    const u0 = await userOf(E);
    assert.equal(await signupAlerts(u0.id), 0, "no alert at sign-up");
    // Days later, with pre-verification writes everywhere.
    await db.execute(sql`UPDATE users SET created_at = now() - interval '9 days', trial_ends_at = now() - interval '2 days',
      display_name = 'Mock Co', developer_mode = true, time_zone = 'Europe/Paris', subscription_status = 'trial_paused',
      trial_warning_sent_at = now() - interval '3 days' WHERE id = ${u0.id}`);
    await db.execute(sql`UPDATE agent_configs SET instructions = 'tampered', greeting_instructions = 'tampered' WHERE user_id = ${u0.id}`);
    await db.execute(sql`UPDATE email_verifications SET created_at = created_at - interval '2 minutes' WHERE user_id = ${u0.id}`);
    await signup(E);
    const v = await verify(E, lastCode(E));
    const r = await setPassword((v.body as { setup: string }).setup, "old-trial-pass-1");
    assert.equal(r.status, 200);
    const u = await userOf(E);
    const [t] = await rows(sql`SELECT round(extract(epoch from (trial_ends_at - now())) / 86400)::int AS days FROM users WHERE id = ${u0.id}`);
    assert.equal(Number(t.days), 14, "a FULL trial from today");
    assert.deepEqual(
      [u.display_name, u.developer_mode, u.time_zone, u.subscription_status, u.subscription_plan, u.trial_warning_sent_at],
      ["", false, null, "trialing", TRIAL_PLAN_KEY, null],
      "the users row back to its seed",
    );
    const [cfg] = await rows(sql`SELECT instructions, greeting_instructions, primary_language FROM agent_configs WHERE user_id = ${u0.id}`);
    const seed = await agentConfigSeed("reception", TRIAL_PLAN_KEY, String(u.locale));
    assert.deepEqual([cfg.instructions, cfg.greeting_instructions, cfg.primary_language], [seed.instructions, seed.greetingInstructions, seed.primaryLanguage], "the seed config");
    assert.equal(Number((await rows(sql`SELECT count(*)::int AS n FROM agent_configs WHERE user_id = ${u0.id}`))[0].n), 1);
    assert.equal(await signupAlerts(u0.id), 1, "exactly one 'New trial signup' alert, now");
    console.log("ok 7. verification restarts the trial clock, resets the row and the config to the seed, fires the one signup alert");
  }

  // ── 8. A Google sign-up: verified at once, no code, no password step ────
  {
    const store = { get: (n: string) => ({ signup_plan: { value: "premium" }, signup_locale: { value: "en" } } as Record<string, { value: string }>)[n], delete: () => {} };
    assert.equal(await googleSignIn({ account: { provider: "google" }, profile: { email: "g-new@example.com", name: "G" } }, store, { site: async () => "reception" }), true);
    const g = await userOf("g-new@example.com");
    assert.deepEqual([g.email_verified, g.password_hash], [true, ""]);
    assert.equal(Number((await rows(sql`SELECT count(*)::int AS n FROM email_verifications WHERE user_id = ${g.id}`))[0].n), 0, "no code");
    assert.equal(await signupAlerts(g.id), 1, "its alert at birth (it is verified)");
    console.log("ok 8. Google sign-up: verified, no code, no password step");

    // 8b. A Google LINK on an old UNVERIFIED row IS a verification: the same reset.
    const old = await insertUser("g-link-old@example.com", { verified: false, hash: strangerHash, daysOld: 9 });
    await db.execute(sql`UPDATE users SET trial_ends_at = now() - interval '2 days', display_name = 'Mock Co', developer_mode = true,
      subscription_status = 'trial_paused' WHERE id = ${old}`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions) VALUES (${old}, 'tampered', 'tampered')`);
    await db.execute(sql`INSERT INTO account_product_trials (user_id, product, started_at, ends_at, minutes_included)
      VALUES (${old}, 'sales', now() - interval '9 days', now() - interval '2 days', 30)`);
    assert.equal(await signupAlerts(old), 0);
    const login = { get: () => undefined, delete: () => {} };
    assert.equal(await googleSignIn({ account: { provider: "google" }, profile: { email: "g-link-old@example.com", name: "G" } }, login, { site: async () => "reception" }), true);
    const l = await userOf("g-link-old@example.com");
    const [lt] = await rows(sql`SELECT round(extract(epoch from (trial_ends_at - now())) / 86400)::int AS days FROM users WHERE id = ${old}`);
    assert.equal(Number(lt.days), 14, "a FULL trial from today");
    assert.deepEqual([l.email_verified, l.password_hash, l.display_name, l.developer_mode, l.subscription_status], [true, "", "", false, "trialing"], "verified, no password, the seed row");
    const [lc] = await rows(sql`SELECT instructions, greeting_instructions FROM agent_configs WHERE user_id = ${old}`);
    const lseed = await agentConfigSeed("reception", TRIAL_PLAN_KEY, String(l.locale));
    assert.deepEqual([lc.instructions, lc.greeting_instructions], [lseed.instructions, lseed.greetingInstructions], "the seed config");
    assert.equal(Number((await rows(sql`SELECT count(*)::int AS n FROM account_product_trials WHERE user_id = ${old} AND ends_at < now()`))[0].n), 0, "no stale per-product trial");
    assert.equal(await signupAlerts(old), 1, "exactly one alert, now");
    // A second Google login: nothing reset again, no second alert.
    const afterFirst = JSON.stringify(await userOf("g-link-old@example.com"));
    await googleSignIn({ account: { provider: "google" }, profile: { email: "g-link-old@example.com", name: "G" } }, login, { site: async () => "reception" });
    assert.equal(JSON.stringify(await userOf("g-link-old@example.com")), afterFirst);
    assert.equal(await signupAlerts(old), 1);

    // 8c. An already VERIFIED row linking Google: nothing reset, no alert.
    const vrow = await insertUser("g-link-verified@example.com", { verified: true, hash: strangerHash, daysOld: 9 });
    await db.execute(sql`UPDATE users SET trial_ends_at = now() - interval '2 days', display_name = 'Kept Co' WHERE id = ${vrow}`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions) VALUES (${vrow}, 'kept', 'kept')`);
    const vBefore = JSON.stringify(await userOf("g-link-verified@example.com"));
    const cBefore = JSON.stringify(await rows(sql`SELECT * FROM agent_configs WHERE user_id = ${vrow}`));
    assert.equal(await googleSignIn({ account: { provider: "google" }, profile: { email: "g-link-verified@example.com", name: "G" } }, login, { site: async () => "reception" }), true);
    assert.equal(JSON.stringify(await userOf("g-link-verified@example.com")), vBefore, "byte-identical row");
    assert.equal(JSON.stringify(await rows(sql`SELECT * FROM agent_configs WHERE user_id = ${vrow}`)), cBefore, "config untouched");
    assert.equal(await signupAlerts(vrow), 0, "no alert");
    console.log("ok 8b. a Google link on a 9-day-old unverified row: full trial from today, seed, one alert; a verified row: byte-identical, no alert");
  }

  // ── 9. The one-time session token ───────────────────────────────────────
  {
    const verifiedId = String((await userOf("verified@example.com")).id);
    const unverifiedId = String((await userOf("pending@example.com")).id);
    const token = await S.issueSignupSessionToken(verifiedId, "reception");
    const ok = await authCallback(token);
    assert.ok(sessionCookie(ok), "a session cookie");
    assert.match(sessionCookie(ok)!, /HttpOnly/i);
    assert.equal(sessionCookie(await authCallback(token)), null, "single use");
    const t2 = await S.issueSignupSessionToken(verifiedId, "reception");
    assert.equal(sessionCookie(await authCallback(t2, "vox")), null, "another site");
    const t3 = await S.issueSignupSessionToken(unverifiedId, "reception");
    assert.equal(sessionCookie(await authCallback(t3)), null, "unverified");
    const t4 = await S.issueSignupSessionToken(verifiedId, "reception");
    await db.execute(sql`UPDATE app_settings SET updated_at = now() - make_interval(secs => ${S.SIGNUP_SESSION_TOKEN_TTL_SEC + 1}) WHERE starts_with(key, ${S.SIGNUP_SESSION_PREFIX})`);
    assert.equal(sessionCookie(await authCallback(t4)), null, "stale");
    for (const bad of ["", "x", "A".repeat(43)]) assert.equal(await S.consumeSignupSessionToken(bad, "reception"), null);
    console.log("ok 9. the one-time session token: single use, this site, verified only, stale refused");
  }

  // ── 10. The stored events of a whole sign-up, through the real logger ─────
  {
    const { logEvent } = await import("../../lib/logger");
    const { handleResendCode } = await import("../../lib/verification-limits/resend");
    const { resendDeps } = await import("../../lib/verification-limits/deps");
    for (const site of ["reception", "vox"] as const) {
      for (const [n, email] of ["line-ana@example.com", "line-josé@example.com", "line-ana@localhost", "line-zoé@localhost"].entries()) {
        await resetLimits();
        await db.execute(sql`DELETE FROM events`);
        const queued: Array<() => Promise<void>> = [];
        const defer = (task: () => Promise<void>) => (queued.push(task), true);
        const out = await signupWithEmail({ email, locale: "fr", ip: nextIp() }, { ...signupD, log: logEvent, senderReady: () => true, site: async () => site });
        assert.deepEqual(out, { ok: true, next: "check_inbox", email }, `${site} ${n}`);
        // The resend, its cooldown over; its mail refused with a text that quotes the address.
        const u = await userOf(email, site);
        await db.execute(sql`UPDATE email_verifications SET created_at = now() - interval '5 minutes' WHERE user_id = ${String(u.id)}`);
        const send = async (to: string) => ({ ok: false, error: `Invalid to field: ${to}` });
        assert.equal((await handleResendCode({ body: { email }, headers: new Headers({ "x-real-ip": nextIp() }) }, { ...resendDeps, log: logEvent, defer, send, senderReady: () => true, site: async () => site })).status, 200);
        for (const task of queued) await task();
        const stored = await rows(sql`SELECT event, message, user_id, row_to_json(events)::text AS whole FROM events ORDER BY created_at`);
        const names = stored.map((e) => e.event);
        assert.ok(names.includes("verification_email_sent") && names.includes("verification_email_failed"), `${site} ${n}: ${names}`);
        for (const e of stored) {
          assert.ok(!/line-|localhost|example\.com|@/.test(String(e.whole)), String(e.whole));
          assert.equal(e.user_id, u.id);
        }
        assert.equal(stored.find((e) => e.event === "verification_email_sent")!.message, "Code envoyé");
      }
    }
    // The rest of the way: the code, the password, the sign-in.
    for (const site of ["reception", "vox"] as const) {
      const email = "way-josé@example.com";
      await resetLimits();
      await signupWithEmail({ email, locale: "fr", ip: nextIp() }, { ...signupD, senderReady: () => true, site: async () => site });
      const v = await verify(email, lastCode(email), site);
      assert.equal(v.status, 200);
      assert.equal((await setPassword((v.body as { setup: string }).setup, "a-good-long-pass-9", site)).status, 200);
      assert.equal(await canSignIn(email, "a-good-long-pass-9", site), true);
      assert.equal(await canSignIn(email, "another-pass", site), false);
    }
    console.log("ok 10. the stored events of a sign-up carry no address; sign-up and sign-in work on reception and vox");
  }

  console.log("ALL NEUTRAL-SIGNUP-DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

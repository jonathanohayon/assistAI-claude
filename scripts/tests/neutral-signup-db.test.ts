// The neutral sign-up on a THROWAWAY Postgres, with the real wiring
// (lib/verification-limits/deps.ts signupDeps: real limiter, real bcrypt,
// real provisioning, real fullyDeleteUser, the real admin-alert ledger with a
// fake transport). Only the senders and the logger are replaced: nothing is
// ever sent. Mock data only (example.com, documentation IPs).
//   1. every layout (new / verified / Google-only / unverified young / old /
//      old owning a number, a connector, a paid order, a call) answers the
//      SAME outcome and hashes the password once; no row and no code for an
//      existing address; an old unverified row that owns nothing is replaced;
//      one that owns something is kept, with ONE admin alert;
//   2. the owner notice at most once per address per day (HMAC key), Google wording;
//   3. timing: a new and an existing address answer in the same class;
//   4. the session of a correct code: the one-time token through a REAL
//      Auth.js callback sets the session cookie; single use, this site only,
//      a verified account only, stale refused.
// Skipped in a plain `npm test`. Run with: bash scripts/neutral-signup-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read.

import assert from "node:assert/strict";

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
process.env.AUTH_SECRET ??= "neutral-signup-mock-auth-secret";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { alertAdmins } = await import("../../lib/alerts");
  const { signupDeps } = await import("../../lib/verification-limits/deps");
  const { signupWithEmail, unverifiedOwnerAlert } = await import("../../lib/verification-limits/signup");
  const P = await import("../../lib/verification-limits/policy");
  const { CODE_TTL_MINUTES } = await import("../../lib/verify-code");
  const S = await import("../../lib/auth/signup-session");
  type Site = "reception" | "vox" | "leads";

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  const codesSent: string[] = [];
  const notices: Array<{ to: string; googleOnly: boolean; site: Site }> = [];
  const alertMails: string[] = [];
  let hashes = 0;
  const noon = Date.parse(`${new Date().toISOString().slice(0, 10)}T10:00:00Z`);
  const deps = {
    ...signupDeps,
    hashPassword: async (p: string) => {
      hashes++;
      return signupDeps.hashPassword(p);
    },
    send: async (to: string) => (codesSent.push(to), { ok: true }),
    sendOwnerNotice: async (to: string, _l: string | null, site: Site, googleOnly: boolean) => (notices.push({ to, googleOnly, site }), { ok: true }),
    // The real ledger dedup, a fake transport, a daytime clock (a "warning" waits out quiet hours).
    alert: (a: Parameters<typeof alertAdmins>[0]) =>
      alertAdmins(a, {
        emailRecipients: async () => ["admin@example.com"],
        whatsappRecipients: async () => [],
        sendEmail: async (_to, m) => (alertMails.push(`${m.subject}\n${m.body}`), { ok: true }),
        sendWhatsApp: async () => false,
        now: () => noon,
      }),
    log: async () => {},
  };
  let ipN = 0;
  const signup = (email: string, password = "mock-password-123") =>
    signupWithEmail({ email, password, locale: "fr", ip: `198.51.100.${(ipN++ % 250) + 1}` }, deps);
  // Only the sign-up's per-IP / hourly counter: the owner-notice and code caps stay.
  const resetLimits = () => db.execute(sql`DELETE FROM app_settings WHERE key = ${`rate_limit:${P.SIGNUP_BUCKET}`}`);
  const userOf = async (email: string) => (await rows(sql`SELECT * FROM users WHERE site = 'reception' AND lower(email) = ${email}`))[0];
  const codesOf = async (id: unknown) => Number((await rows(sql`SELECT count(*)::int AS n FROM email_verifications WHERE user_id = ${id}`))[0].n);
  const insertUser = async (email: string, o: { verified: boolean; hash?: string; ageMin: number }) => {
    const [r] = await rows(sql`INSERT INTO users (email, password_hash, email_verified, site, locale, created_at)
      VALUES (${email}, ${o.hash ?? "$2b$04$mockmockmockmockmockmuQ0fT6ljCEHqXbX8Sd4D1Y0kVxzWQ1y"}, ${o.verified}, 'reception', 'he',
              now() - make_interval(mins => ${o.ageMin}))
      RETURNING id`);
    return String(r.id);
  };

  // ── 1. Every layout: the same outcome, one hash, the right effect ───────
  const OLD = CODE_TTL_MINUTES + 5;
  const ids: Record<string, string> = {
    verified: await insertUser("verified@example.com", { verified: true, ageMin: 60 * 24 }),
    google: await insertUser("google@example.com", { verified: true, hash: "", ageMin: 60 * 24 }),
    young: await insertUser("young@example.com", { verified: false, ageMin: CODE_TTL_MINUTES - 5 }),
    old: await insertUser("old@example.com", { verified: false, ageMin: OLD }),
    oldPending: await insertUser("old-pending-order@example.com", { verified: false, ageMin: OLD }),
    ownsNumber: await insertUser("owns-number@example.com", { verified: false, ageMin: OLD }),
    ownsConnector: await insertUser("owns-connector@example.com", { verified: false, ageMin: OLD }),
    ownsPaidOrder: await insertUser("owns-paid-order@example.com", { verified: false, ageMin: OLD }),
    ownsCall: await insertUser("owns-call@example.com", { verified: false, ageMin: OLD }),
  };
  await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${ids.ownsNumber}, '+15550000001')`);
  await db.execute(sql`INSERT INTO connectors (user_id, name, mode) VALUES (${ids.ownsConnector}, 'Mock agent', 'voice')`);
  for (const [id, status] of [[ids.ownsPaidOrder, "paid"], [ids.oldPending, "pending"]] as const) {
    await db.execute(sql`INSERT INTO payment_orders (user_id, plan_key, period, currency, coin, expected_amount, status, expires_at)
      VALUES (${id}, 'essential', 'monthly', 'EUR', '3', 49, ${status}, now() + interval '1 hour')`);
  }
  await db.execute(sql`INSERT INTO calls (user_id) VALUES (${ids.ownsCall})`);
  const snapshotOf = async (email: string) => JSON.stringify(await userOf(email));
  const kept: Record<string, string> = {};
  for (const e of ["verified", "google", "young", "owns-number", "owns-connector", "owns-paid-order", "owns-call"]) kept[e] = await snapshotOf(`${e}@example.com`);

  const outcomes = new Map<string, string>();
  for (const email of [
    "new@example.com",
    "verified@example.com",
    "google@example.com",
    "young@example.com",
    "old@example.com",
    "old-pending-order@example.com",
    "owns-number@example.com",
    "owns-connector@example.com",
    "owns-paid-order@example.com",
    "owns-call@example.com",
  ]) {
    await resetLimits();
    hashes = 0;
    codesSent.length = 0;
    notices.length = 0;
    const usersBefore = Number((await rows(sql`SELECT count(*)::int AS n FROM users`))[0].n);
    const out = await signup(email.toUpperCase());
    outcomes.set(email, JSON.stringify(out).replace(email, "<typed>"));
    assert.deepEqual(out, { ok: true, next: "check_inbox", email }, email);
    assert.equal(hashes, 1, `${email}: exactly one password hash`);
    const usersAfter = Number((await rows(sql`SELECT count(*)::int AS n FROM users`))[0].n);
    const u = await userOf(email);
    const name = email.split("@")[0];
    if (email === "new@example.com") {
      assert.equal(usersAfter, usersBefore + 1);
      assert.equal(u.email_verified, false);
      assert.equal(await codesOf(u.id), 1);
      assert.deepEqual(codesSent, [email]);
    } else if (name === "verified" || name === "google") {
      assert.equal(usersAfter, usersBefore, `${email}: no row`);
      assert.equal(await snapshotOf(email), kept[name], `${email}: row unchanged`);
      assert.equal(await codesOf(u.id), 0, `${email}: no code`);
      assert.deepEqual(codesSent, [], `${email}: no code e-mail`);
      assert.deepEqual(notices, [{ to: email, googleOnly: name === "google", site: "reception" }], `${email}: the owner notice`);
    } else if (name === "young") {
      assert.equal(await snapshotOf(email), kept.young, "young unverified: left alone");
      assert.equal(await codesOf(u.id), 0, "no new code");
      assert.deepEqual([codesSent, notices], [[], []]);
    } else if (name === "old" || name === "old-pending-order") {
      assert.equal(usersAfter, usersBefore, `${email}: one row replaced by one`);
      assert.notEqual(String(u.id), name === "old" ? ids.old : ids.oldPending, `${email}: a NEW row`);
      assert.equal((await rows(sql`SELECT count(*)::int AS n FROM users WHERE id = ${name === "old" ? ids.old : ids.oldPending}`))[0].n, 0, "the old row is deleted");
      assert.equal(u.email_verified, false);
      assert.equal(await codesOf(u.id), 1);
      assert.deepEqual(codesSent, [email], `${email}: a code for the new row`);
    } else {
      assert.equal(await snapshotOf(email), kept[name], `${email}: an owner is NOT deleted`);
      assert.deepEqual([codesSent, notices], [[], []], `${email}: nothing sent`);
    }
  }
  assert.equal(new Set(outcomes.values()).size, 1, `one outcome shape: ${[...new Set(outcomes.values())].join(" | ")}`);
  // ONE admin alert per owning account, even on a second attempt.
  const ownerKeys = ["ownsNumber", "ownsConnector", "ownsPaidOrder", "ownsCall"].map((k) => unverifiedOwnerAlert(ids[k]).key);
  const ledger = async () => {
    const [r] = await rows(sql`SELECT value FROM app_settings WHERE key = 'admin_alert_ledger'`);
    return r ? Object.keys(JSON.parse(String(r.value))) : [];
  };
  for (const k of ownerKeys) assert.ok((await ledger()).includes(k), `alert ${k}`);
  const mailsAfterFirst = alertMails.filter((m) => m.startsWith("Compte non vérifié")).length;
  assert.equal(mailsAfterFirst, 4, "one alert per owning account");
  await resetLimits();
  await signup("owns-number@example.com");
  assert.equal(alertMails.filter((m) => m.startsWith("Compte non vérifié")).length, 4, "a second attempt: no second alert");
  for (const m of alertMails) assert.doesNotMatch(m, /owns-|@example\.com|198\.51\.100/, "the alert names the account id only");
  console.log("ok 1. new / verified / Google / unverified young / old / old with a pending order / owns a number, a connector, a paid order, a call → one outcome, one hash; no row or code for an existing address; old replaced; owners kept with one alert");

  // ── 2. The owner notice: once per address per day ───────────────────────
  notices.length = 0;
  for (let i = 0; i < 3; i++) {
    await resetLimits();
    await signup("google@example.com");
  }
  assert.deepEqual(notices, [], "already sent today (section 1): none more");
  // A day later (the ledger's timestamps moved back 25 h): one more.
  const [nr] = await rows(sql`SELECT value FROM app_settings WHERE key = ${`rate_limit:${P.OWNER_NOTICE_BUCKET}`}`);
  const moved = Object.fromEntries(Object.entries(JSON.parse(String(nr.value)) as Record<string, number[]>).map(([k, ts]) => [k, ts.map((t) => t - 25 * 3_600_000)]));
  await db.execute(sql`UPDATE app_settings SET value = ${JSON.stringify(moved)} WHERE key = ${`rate_limit:${P.OWNER_NOTICE_BUCKET}`}`);
  await signup("google@example.com");
  await signup("google@example.com");
  assert.deepEqual(notices, [{ to: "google@example.com", googleOnly: true, site: "reception" }], "the next day: exactly one more, Google wording");
  const keys = Object.keys(JSON.parse(String((await rows(sql`SELECT value FROM app_settings WHERE key = ${`rate_limit:${P.OWNER_NOTICE_BUCKET}`}`))[0].value)));
  assert.ok(keys.includes(P.signupAddressKey("reception", "google@example.com")!), "HMAC key");
  for (const k of keys) assert.ok(!k.includes("@") && /^[A-Za-z0-9_-]{43}$/.test(k));
  console.log("ok 2. owner notice at most once per address per day (HMAC-keyed ledger), Google wording");

  // ── 3. Timing: a new and an existing address, the same class ────────────
  const time = async (email: () => string) => {
    const ts: number[] = [];
    for (let i = 0; i < 5; i++) {
      await resetLimits();
      const t0 = performance.now();
      await signup(email());
      ts.push(performance.now() - t0);
    }
    return ts.sort((a, b) => a - b)[2];
  };
  let n = 0;
  await time(() => `warm-${n++}@example.com`);
  const tNew = await time(() => `timing-new-${n++}@example.com`);
  const tExisting = await time(() => "verified@example.com");
  console.log(`   median ms: new ${tNew.toFixed(1)}, existing ${tExisting.toFixed(1)}`);
  assert.ok(tExisting > 0.5 * tNew && tExisting < 2 * tNew, "no obvious timing gap (the password hash dominates both)");
  console.log("ok 3. a new and an existing address answer in the same timing class");

  // ── 4. The session of a correct code: the one-time token ────────────────
  {
    const { Auth, skipCSRFCheck } = await import("@auth/core");
    const Credentials = (await import("@auth/core/providers/credentials")).default;
    const { sessionJwt } = await import("../../lib/auth/session-jwt");
    const { sessionJwtDeps } = await import("../../lib/auth/session-jwt-deps");
    const verifiedId = String((await userOf("verified@example.com")).id);
    const unverifiedId = String((await userOf("young@example.com")).id);
    // The provider exactly as auth.ts declares it, the jwt callback of
    // production, on the reception site.
    const callback = (token: string, site: Site = "reception") =>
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

    const token = await S.issueSignupSessionToken(verifiedId, "reception");
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal((await rows(sql`SELECT count(*)::int AS n FROM app_settings WHERE value LIKE ${`%${token}%`} OR key LIKE ${`%${token}%`}`))[0].n, 0, "the token itself is stored nowhere");
    const ok = await callback(token);
    const cookie = sessionCookie(ok);
    assert.ok(cookie, `a session cookie (status ${ok.status}, ${ok.headers.get("location")})`);
    assert.match(cookie!, /HttpOnly/i);
    assert.match(String(ok.headers.get("location")), /\/onboarding$/);
    // Single use.
    const again = await callback(token);
    assert.equal(sessionCookie(again), null, "a used token signs nobody in");
    assert.match(String(again.headers.get("location")), /error=CredentialsSignin/);
    // Another site's request.
    const t2 = await S.issueSignupSessionToken(verifiedId, "reception");
    assert.equal(sessionCookie(await callback(t2, "vox")), null, "a reception token on vox: refused");
    assert.equal(await S.consumeSignupSessionToken(t2, "reception"), null, "and it was spent");
    // An UNVERIFIED account never gets a session from a token.
    const t3 = await S.issueSignupSessionToken(unverifiedId, "reception");
    assert.equal(sessionCookie(await callback(t3)), null, "unverified: refused");
    // Stale (older than the TTL, database clock).
    const t4 = await S.issueSignupSessionToken(verifiedId, "reception");
    await db.execute(sql`UPDATE app_settings SET updated_at = now() - make_interval(secs => ${S.SIGNUP_SESSION_TOKEN_TTL_SEC + 1}) WHERE starts_with(key, ${S.SIGNUP_SESSION_PREFIX})`);
    assert.equal(sessionCookie(await callback(t4)), null, "stale: refused");
    // Guessed / malformed tokens.
    for (const bad of ["", "x", "A".repeat(43), `${token}x`]) assert.equal(await S.consumeSignupSessionToken(bad, "reception"), null);
    // startSignupSession: true only when Auth.js accepted.
    assert.equal(await S.startSignupSession(verifiedId, "reception", async () => "http://localhost:3000/onboarding"), true);
    assert.equal(await S.startSignupSession(verifiedId, "reception", async () => "http://localhost:3000/login?error=CredentialsSignin"), false);
    assert.equal(await S.startSignupSession(verifiedId, "reception", async () => ({ ok: false, error: "auth_unavailable" })), false);
    assert.equal(
      await S.startSignupSession(verifiedId, "reception", async () => {
        throw new Error("CredentialsSignin");
      }),
      false,
    );
    console.log("ok 4. the one-time token: a real Auth.js callback sets the session cookie; single use, this site, verified only, stale refused");
  }

  console.log("ALL NEUTRAL-SIGNUP-DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

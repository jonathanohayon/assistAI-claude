// Pre-account-takeover guard against a THROWAWAY Postgres, through the real
// code: the Google signIn callback (injected cookie store; Google is never
// called), credentials sign-in (credentialsAuthorize + its real DB deps), the
// email sign-up, POST /api/dashboard/set-password and GET
// /api/dashboard/events (session = test double, module hooks).
// Plain `npm test` skips it. Run it with:  bash scripts/google-link-password-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const url = process.env.GOOGLE_LINK_PASSWORD_DB_URL;
if (!url) {
  console.log("skip: google-link-password DB part (no GOOGLE_LINK_PASSWORD_DB_URL — see scripts/google-link-password-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/google-link-password-db.sh");
process.env.DATABASE_URL = url;
// VP 17/12: one trial per e-mail fails CLOSED without TRIAL_EMAIL_KEY (a
// verified account's trial is DEFERRED). A run-time key keeps this suite's
// sign-ups on today's fresh trial (no trial_history row exists here).
// Random, never printed.
process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");
// The sign-in guess limiter keys its counters with an HMAC derived from
// AUTH_SECRET; without one every sign-in is refused (fail closed).
process.env.AUTH_SECRET = "db-test-secret-not-a-real-one";

const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const UNVERIFIED = id(0xa1);
const VERIFIED = id(0xa2);
const P = "attacker-pass-123";
const Q = "owner-new-pass-456";

async function main() {
  const bcrypt = (await import("bcryptjs")).default;
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { credentialsAuthorize } = await import("../../lib/auth/credentials-authorize");
  const { credentialsDeps } = await import("../../lib/auth/credentials-deps");
  const { googleSignIn } = await import("../../lib/auth/google-sign-in");
  const { signupDeps } = await import("../../lib/verification-limits/deps");
  const { signupWithEmail } = await import("../../lib/verification-limits/signup");
  const { POST: setPassword } = await import("../../app/api/dashboard/set-password/route");
  const { GET: getEvents } = await import("../../app/api/dashboard/events/route");

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  const userRow = async (email: string) => {
    const [r] = await rows(sql`SELECT * FROM users WHERE email = ${email}`);
    return r;
  };
  const store = (cookies: Record<string, string> = {}) => ({
    get: (n: string) => (n in cookies ? { value: cookies[n] } : undefined),
    delete: (n: string) => {
      delete cookies[n];
    },
  });
  const google = { provider: "google" };
  const profile = (email: string) => ({ email, name: "Mock User", email_verified: true });
  const login = (email: string, password: string) => credentialsAuthorize({ email, password }, credentialsDeps);

  const hashP = await bcrypt.hash(P, 4);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES
    (${UNVERIFIED}, 'victim@example.com', ${hashP}, 'user', false),
    (${VERIFIED}, 'owner@example.com', ${hashP}, 'user', true)`);

  // ── 1. Unverified account with password P + Google login ───────────────
  // #536: an UNVERIFIED account never signs in with a password, P included.
  assert.equal(await login("victim@example.com", P), null, "before the link, P is refused (unverified)");
  assert.ok(await bcrypt.compare(P, String((await userRow("victim@example.com")).password_hash)), "precondition: the row holds P");
  const before = await userRow("victim@example.com");
  assert.equal(await googleSignIn({ account: google, profile: profile("victim@example.com") }, store()), true, "Google login signs in");
  const after = await userRow("victim@example.com");
  assert.equal(after.email_verified, true, "verified");
  assert.equal(after.password_hash, "", "password hash cleared (no-password sentinel)");
  // #536: the link IS the verification: the row is reset to its sign-up seed
  // (proven in neutral-signup-db); its identity is untouched.
  const ident = (r: Row) => [r.id, r.email, r.site, r.locale, r.door, String(r.created_at)];
  assert.deepEqual(ident(after), ident(before), "id / email / site / locale / door / created_at unchanged");
  assert.equal(after.subscription_status, "trialing");
  assert.equal(await login("victim@example.com", P), null, "credentials sign-in with P refused");
  const [ev] = await rows(sql`SELECT * FROM events WHERE event = 'google_link_cleared_password'`);
  assert.ok(ev, "event logged");
  assert.equal(ev.user_id, UNVERIFIED);
  assert.equal(ev.source, "auth");
  const evText = JSON.stringify({ message: ev.message, metadata: ev.metadata });
  assert.ok(!evText.includes("@") && !evText.includes("victim"), `event has no PII: ${evText}`);
  assert.ok(!evText.includes(hashP.slice(7)), "event has no hash");
  console.log("ok: unverified + Google → verified, hash cleared, P refused, event without PII");

  // The legitimate owner still signs in with Google (second time: no new event).
  assert.equal(await googleSignIn({ account: google, profile: profile("victim@example.com") }, store()), true, "Google login again");
  assert.equal((await rows(sql`SELECT count(*)::int AS n FROM events WHERE event = 'google_link_cleared_password'`))[0].n, 1);

  // …and can set a password from settings (no current password asked; the
  // session is the proof of identity).
  const post = async (as: string | null, body: unknown) => {
    g.__campgateSession = as ? { user: { id: as } } : null;
    const req = new NextRequest("http://localhost/api/dashboard/set-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await setPassword(req))!;
  };
  assert.equal((await post(null, { password: Q })).status, 401, "signed out: refused");
  assert.equal((await userRow("victim@example.com")).password_hash, "", "signed out: nothing written");
  assert.equal((await post(UNVERIFIED, { password: "short" })).status, 400);
  assert.equal((await post(UNVERIFIED, { password: Q })).status, 200, "signed-in owner with no password sets one");
  assert.ok(await login("victim@example.com", Q), "the new password works");
  assert.equal(await login("victim@example.com", P), null, "P still refused");
  assert.ok(await bcrypt.compare(P, String((await userRow("owner@example.com")).password_hash)), "another account untouched");
  console.log("ok: owner signs in with Google again and sets a password from settings");

  // The tenant's events view never renders an email from this event.
  g.__campgateSession = { user: { id: UNVERIFIED } };
  const evRes = await getEvents(new NextRequest("http://localhost/api/dashboard/events?source=auth"));
  assert.equal(evRes.status, 200);
  const evBody = await evRes.text();
  assert.ok(evBody.includes("google_link_cleared_password"), "the event is listed");
  assert.ok(!evBody.includes("victim@example.com"), "no email in the events view");
  console.log("ok: events view lists the event without the email");

  // ── 2. Verified account + Google login: password untouched ────────────
  const vBefore = await userRow("owner@example.com");
  assert.equal(await googleSignIn({ account: google, profile: profile("owner@example.com") }, store()), true);
  assert.deepEqual(await userRow("owner@example.com"), vBefore, "verified row unchanged");
  assert.ok(await login("owner@example.com", P), "P still works on the verified account");
  console.log("ok: verified + Google → password untouched");

  // ── 3. No account + Google → new tenant, as today ─────────────────────
  assert.equal(await googleSignIn({ account: google, profile: profile("newcomer@example.com") }, store({ signup_plan: "nope" })), true);
  const created = await userRow("newcomer@example.com");
  assert.ok(created, "new tenant created");
  assert.equal(created.email_verified, true);
  assert.equal(created.password_hash, "");
  assert.equal(await login("newcomer@example.com", "anything-123"), null, "Google-only account: credentials refused");
  console.log("ok: no account + Google → new verified tenant without password");

  // ── 4. Sign-up intent on an existing account → "exists", row unchanged ─
  for (const email of ["owner@example.com", "victim@example.com"]) {
    const r = await userRow(email);
    assert.equal(
      await googleSignIn({ account: google, profile: profile(email) }, store({ signup_plan: "starter", signup_locale: "en" })),
      "/en/login?notice=exists",
    );
    assert.deepEqual(await userRow(email), r, `${email}: row unchanged`);
  }
  // An UNVERIFIED account + Google SIGN-UP intent: refused, nothing verified or cleared.
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES (${id(0xa3)}, 'pending@example.com', ${hashP}, 'user', false)`);
  const pending = await userRow("pending@example.com");
  assert.equal(await googleSignIn({ account: google, profile: profile("pending@example.com") }, store({ signup_plan: "starter" })), "/fr/login?notice=exists");
  assert.deepEqual(await userRow("pending@example.com"), pending, "unverified + sign-up intent: row unchanged");
  console.log("ok: sign-up intent on an existing account → exists, nothing changed");

  // ── 5. Reverse path: password sign-up on an existing account ──────────
  const notices: Array<{ to: string; googleOnly: boolean }> = [];
  const signupD = {
    ...signupDeps,
    send: async () => ({ ok: true as const }),
    sendOwnerNotice: async (to: string, _l: string | null, _s: string, googleOnly: boolean) => (notices.push({ to, googleOnly }), { ok: true as const }),
    alert: async () => {},
    log: async () => {},
  };
  const cases = [
    ["owner@example.com", false], // password account
    ["newcomer@example.com", true], // Google-created
    ["victim@example.com", false], // Google-linked, password set later from settings
  ] as const;
  let ip = 10;
  for (const [email, googleOnly] of cases) {
    const r = await userRow(email);
    const n = (await rows(sql`SELECT count(*)::int AS n FROM users`))[0].n;
    const out = await signupWithEmail({ email: email.toUpperCase(), locale: "en", ip: `198.51.100.${ip++}` }, signupD);
    assert.deepEqual(out, { ok: true, next: "check_inbox", email }, `${email}: the neutral answer`);
    assert.deepEqual(notices.at(-1), { to: email, googleOnly }, `${email}: the owner notice${googleOnly ? " (Google wording)" : ""}`);
    assert.deepEqual(await userRow(email), r, `${email}: row unchanged`);
    assert.equal((await rows(sql`SELECT count(*)::int AS n FROM users`))[0].n, n, "no second account");
  }
  // A Google-linked account whose password was cleared (sentinel ""): the neutral answer, Google wording.
  await db.execute(sql`UPDATE users SET password_hash = '' WHERE id = ${UNVERIFIED}`);
  const out = await signupWithEmail({ email: "victim@example.com", locale: "en", ip: "198.51.100.99" }, signupD);
  assert.deepEqual(out, { ok: true, next: "check_inbox", email: "victim@example.com" });
  assert.equal((await userRow("victim@example.com")).password_hash, "", "cleared hash not overwritten by a sign-up");
  // Even a sign-up racing past the lookup cannot overwrite: the insert hits the unique email.
  await assert.rejects(
    signupDeps.provision({ email: "victim@example.com", locale: "en", door: "reception", site: "reception" }),
    "a direct insert on an existing email fails",
  );
  assert.equal((await userRow("victim@example.com")).password_hash, "", "still not overwritten");
  console.log("ok: password sign-up on an existing account: the neutral answer + the owner notice, nothing overwritten");

  // ── 6. Credentials sign-in on an empty hash never throws ──────────────
  await assert.doesNotReject(login("victim@example.com", P));
  assert.equal(await login("victim@example.com", ""), null);
  assert.equal(await login("nobody@example.com", P), null);
  console.log("google-link-password-db: all assertions passed");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

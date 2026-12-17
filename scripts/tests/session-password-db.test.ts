// A password clear / set / change ends every older session, against a
// THROWAWAY Postgres, through the real code: credentials sign-in
// (credentialsAuthorize + its real deps), the Google signIn callback (#457;
// injected cookie store, Google is never called), the real jwt callback
// (sessionJwt + its real DB reads) driven with tokens minted earlier, and
// POST /api/dashboard/set-password (session = test double, module hooks; its
// server-side update() is routed to the real jwt callback on the caller's
// token). Plain `npm test` skips it. Run it with:  bash scripts/session-password-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import type { JWT } from "next-auth/jwt";

const url = process.env.SESSION_PASSWORD_DB_URL;
if (!url) {
  console.log("skip: session-password DB part (no SESSION_PASSWORD_DB_URL — see scripts/session-password-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/session-password-db.sh");
process.env.DATABASE_URL = url;
// VP 17/12: one trial per e-mail fails CLOSED without TRIAL_EMAIL_KEY (a
// verified account's trial is DEFERRED). A run-time key keeps this suite's
// sign-ups on today's fresh trial (no trial_history row exists here).
// Random, never printed.
process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");
process.env.AUTH_SECRET = "db-test-secret-not-a-real-one";

const g = globalThis as {
  __campgateSession?: { user: { id: string } } | null;
  __campgateUpdate?: (data: unknown) => Promise<unknown>;
};
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const VICTIM = id(0xb1); // pre-registered by an "attacker", owner links Google
const OWNER = id(0xb2); // verified password account
const GOOGLE_ONLY = id(0xb3);
const BURST = id(0xb4);
const P = "attacker-pass-123";
const Q = "owner-new-pass-456";
const R = "owner-third-pass-789";

async function main() {
  const bcrypt = (await import("bcryptjs")).default;
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { credentialsAuthorize } = await import("../../lib/auth/credentials-authorize");
  const { credentialsDeps } = await import("../../lib/auth/credentials-deps");
  const { googleSignIn } = await import("../../lib/auth/google-sign-in");
  const { sessionJwt } = await import("../../lib/auth/session-jwt");
  const { sessionJwtDeps } = await import("../../lib/auth/session-jwt-deps");
  const { POST: setPassword } = await import("../../app/api/dashboard/set-password/route");

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  const hashOf = async (uid: string) => String((await rows(sql`SELECT password_hash FROM users WHERE id = ${uid}`))[0].password_hash);
  const store = () => {
    const c: Record<string, string> = {};
    return { get: (n: string) => (n in c ? { value: c[n] } : undefined), delete: (n: string) => void delete c[n] };
  };

  // The two ways Auth.js mints a token, then "the next request".
  const credentialsSession = async (email: string, password: string): Promise<JWT> => {
    const user = await credentialsAuthorize({ email, password }, credentialsDeps);
    assert.ok(user, `credentials sign-in ${email}`);
    const t = await sessionJwt({ token: { email }, user, account: { provider: "credentials" }, trigger: "signIn" }, sessionJwtDeps);
    assert.ok(t);
    return t;
  };
  const googleSession = async (email: string): Promise<JWT> => {
    const ok = await googleSignIn({ account: { provider: "google" }, profile: { email, name: "Mock", email_verified: true } as never }, store());
    assert.equal(ok, true, `Google sign-in ${email}`);
    const t = await sessionJwt({ token: { email }, user: { id: "google-sub" }, account: { provider: "google" }, trigger: "signIn" }, sessionJwtDeps);
    assert.ok(t);
    return t;
  };
  const valid = async (t: JWT) => (await sessionJwt({ token: { ...t } }, sessionJwtDeps)) !== null;

  // set-password as the holder of token `t` (null = signed out). The route's
  // update() runs the real jwt callback on that token, like Auth.js does.
  const post = async (t: JWT | null, body: unknown) => {
    let reissued: JWT | null | undefined;
    // auth() = the real jwt callback on the cookie's token, as Auth.js runs it.
    const live = t ? await sessionJwt({ token: { ...t } }, sessionJwtDeps) : null;
    g.__campgateSession = live ? { user: { id: String(live.sub) } } : null;
    g.__campgateUpdate = async (data) => {
      reissued = t ? await sessionJwt({ token: { ...t }, trigger: "update", session: data }, sessionJwtDeps) : null;
      return reissued ? { user: { id: reissued.sub } } : null;
    };
    const req = new NextRequest("http://localhost/api/dashboard/set-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const res = (await setPassword(req))!;
    return { status: res.status, json: (await res.json()) as Record<string, unknown>, reissued };
  };

  const hashP = await bcrypt.hash(P, 4);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES
    (${VICTIM}, 'victim@example.com', ${hashP}, 'user', false),
    (${OWNER}, 'owner@example.com', ${hashP}, 'user', true),
    (${GOOGLE_ONLY}, 'google-only@example.com', '', 'user', true),
    (${BURST}, 'burst@example.com', ${hashP}, 'user', true)`);

  // ── 1. The #457 hole: attacker's session dies when the owner links Google
  {
    // #536: credentials sign-in now refuses an unverified account, so the
    // attacker's session is the one the OLD flow minted (auto sign-in after
    // sign-up): built directly from the row, exactly as Auth.js would.
    assert.equal(await credentialsAuthorize({ email: "victim@example.com", password: P }, credentialsDeps), null, "#536: no password sign-in while unverified");
    const attacker = (await sessionJwt(
      { token: { email: "victim@example.com" }, user: { id: VICTIM }, account: { provider: "credentials" }, trigger: "signIn" },
      sessionJwtDeps,
    ))!;
    assert.ok(await valid(attacker), "a legacy attacker session (precondition)");
    const owner = await googleSession("victim@example.com");
    assert.equal(await hashOf(VICTIM), "", "#457: the Google link cleared the password");
    assert.equal(await valid(attacker), false, "the attacker's older session is refused on its next request");
    assert.equal((await post(attacker, { password: "attacker-pass-999" })).status, 401, "…so it cannot call set-password");
    assert.equal(await hashOf(VICTIM), "", "nothing written");
    assert.ok(await valid(owner), "the owner's Google session is valid");
    assert.ok(await valid(await googleSession("victim@example.com")), "#457 Google login still works end to end (again)");
    assert.equal(await credentialsAuthorize({ email: "victim@example.com", password: P }, credentialsDeps), null, "P still refused");
    console.log("ok: Google link clears the password and ends the attacker's session");
  }

  // ── 2. Google-only account: valid until a password is SET ─────────────
  {
    const caller = await googleSession("google-only@example.com");
    const otherTab = await googleSession("google-only@example.com");
    for (let i = 0; i < 3; i++) assert.ok(await valid(otherTab), "Google-only session stays valid");
    const r = await post(caller, { password: Q });
    assert.equal(r.status, 200, "no password: no current password asked");
    assert.equal(r.json.sessionKept, true, "the caller's token is re-issued");
    assert.ok(r.reissued && (await valid(r.reissued)), "the caller stays signed in");
    assert.equal(await valid(caller), false, "the caller's pre-change token itself no longer passes");
    assert.equal(await valid(otherTab), false, "another session minted before the set is refused");
    assert.ok(await valid(await credentialsSession("google-only@example.com", Q)), "the new password signs in");
    console.log("ok: Google-only: set without current, caller kept, older sessions refused");
  }

  // ── 3. Password account: current password required (the gate cases) ──
  {
    const caller = await credentialsSession("owner@example.com", P);
    const older = await credentialsSession("owner@example.com", P);
    const before = await hashOf(OWNER);
    // Missing current → 403, nothing written, sessions untouched.
    let r = await post(caller, { password: Q });
    assert.deepEqual([r.status, r.json], [403, { error: "current_password_required" }]);
    r = await post(caller, { password: Q, currentPassword: "" });
    assert.deepEqual([r.status, r.json], [403, { error: "current_password_required" }]);
    r = await post(caller, { password: Q, currentPassword: 12345678 });
    assert.deepEqual([r.status, r.json], [403, { error: "current_password_required" }], "non-string current");
    // Wrong current → 403.
    r = await post(caller, { password: Q, currentPassword: "not-the-password" });
    assert.deepEqual([r.status, r.json], [403, { error: "current_password_invalid" }]);
    // Omitting the new password keeps the stored value.
    r = await post(caller, { currentPassword: P });
    assert.deepEqual([r.status, r.json], [400, { error: "too_short" }]);
    assert.equal(await hashOf(OWNER), before, "refusals wrote nothing");
    assert.ok((await valid(caller)) && (await valid(older)), "refusals ended no session");
    // Correct current → 200.
    r = await post(caller, { password: Q, currentPassword: P });
    assert.equal(r.status, 200);
    assert.equal(r.json.sessionKept, true);
    assert.notEqual(await hashOf(OWNER), before);
    assert.ok(r.reissued && (await valid(r.reissued)), "the caller stays signed in");
    assert.equal(await valid(older), false, "a session issued BEFORE the change is refused");
    assert.equal(await credentialsAuthorize({ email: "owner@example.com", password: P }, credentialsDeps), null, "old password refused");
    // Change again from the re-issued session: needs the NEW current.
    const caller2 = r.reissued!;
    assert.equal((await post(caller2, { password: R, currentPassword: P })).status, 403, "the old password is no longer the current one");
    r = await post(caller2, { password: R, currentPassword: Q });
    assert.equal(r.status, 200);
    assert.ok(r.reissued && (await valid(r.reissued)));
    assert.equal(await valid(caller2), false);
    // Another user's password is out of reach: the route only ever writes
    // the session's own user (a body userId is ignored).
    const victimHash = await hashOf(VICTIM);
    r = await post(r.reissued!, { password: "someone-else-1", currentPassword: R, userId: VICTIM });
    assert.equal(r.status, 200);
    assert.equal(await hashOf(VICTIM), victimHash, "another user's row untouched");
    assert.ok(await credentialsAuthorize({ email: "owner@example.com", password: "someone-else-1" }, credentialsDeps), "it changed the caller's own");
    // Signed out → 401.
    assert.equal((await post(null, { password: Q, currentPassword: R })).status, 401);
    console.log("ok: set-password gate: missing / wrong current → 403, correct → 200, own user only, signed out → 401");
  }

  // ── 4. Any writer (incl. migrate.mjs's ADMIN_PASSWORD rotation, a manual
  //       reset) ends older sessions: the check is at read time ─────────
  {
    const s = await credentialsSession("burst@example.com", P);
    await db.execute(sql`UPDATE users SET password_hash = ${await bcrypt.hash(Q, 4)} WHERE id = ${BURST}`);
    assert.equal(await valid(s), false, "a direct UPDATE of password_hash ends the session");
    await db.execute(sql`UPDATE users SET password_hash = ${hashP} WHERE id = ${BURST}`);
    const s2 = await credentialsSession("burst@example.com", P);
    // A pre-deploy session (no pwfp claim) is refused once.
    assert.equal(await valid({ sub: BURST, email: "burst@example.com" }), false, "token without pwfp: refused");
    // Rate limit on current-password guesses (10 per 15 min per account).
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await post(s2, { password: Q, currentPassword: `guess-${i}-xx` })).status);
    assert.deepEqual(statuses, [...Array(10).fill(403), 429], "the 11th guess is rate-limited");
    assert.equal((await post(s2, { password: Q, currentPassword: P })).status, 429, "even the right one, until the window ends");
    assert.equal(await hashOf(BURST), hashP, "nothing written");
    // Deleted account → session refused.
    await db.execute(sql`DELETE FROM users WHERE id = ${BURST}`);
    assert.equal(await valid(s2), false, "deleted account: refused");
    console.log("ok: direct writes end sessions; no-pwfp refused; guesses rate-limited; deleted account refused");
  }

  // ── 5. No hash / token in any event ───────────────────────────────────
  {
    const evs = (await rows(sql`SELECT row_to_json(e)::text AS t FROM events e`)).map((r) => String(r.t));
    for (const e of evs) {
      assert.doesNotMatch(e, /\$2[aby]\$/, "no bcrypt hash in events");
      assert.ok(!e.includes(P) && !e.includes(Q) && !e.includes(R), "no password in events");
    }
    assert.ok(evs.some((e) => e.includes('"password_set_refused"')), "refusal logged");
  }
  console.log("session-password-db: all assertions passed");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

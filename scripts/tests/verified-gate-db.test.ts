// Never a silent lock (lib/api/verified-gate.ts), against a THROWAWAY Postgres,
// with the neutral sign-up's flow (#536):
//   1. an UNVERIFIED account holding a session (the old flow's auto sign-in,
//      the only way one ever got a session) reads its own data
//      (GET /api/dashboard/me: 200) but a write (POST /api/dashboard/agent-url,
//      POST /api/onboarding/provision) gets 403 { error: "email_unverified" }
//      and nothing is written;
//   2. the way forward is the NEW path, none of it behind the gate: sign up
//      again with the address (signupWithEmail) → a FRESH code → the real
//      POST /api/auth/verify-code → a setup → the real
//      POST /api/auth/set-password → verified, with a password, { next };
//   3. the same writes then pass the gate.
// The removed routes (verify-email, resend-verification, cancel-signup) are
// never used. Session: the @/auth double of scripts/tests/fixtures/
// campaigns-plan-gate/ (its signIn throws: set-password still answers 200 and
// the double's session stands for the cookie). Mock data only (example.com,
// documentation IPs). Skipped in a plain `npm test`.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const url = process.env.VERIFIED_GATE_DB_URL;
if (!url) {
  console.log("SKIPPED verified-gate-db (set VERIFIED_GATE_DB_URL — see scripts/verified-gate-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
process.env.DATABASE_URL = url;
// VP 17/12: one trial per e-mail fails CLOSED without TRIAL_EMAIL_KEY (a
// verified account's trial is DEFERRED). A run-time key keeps this suite's
// sign-ups on today's fresh trial (no trial_history row exists here).
// Random, never printed.
process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");
// The sign-up code is keyed per address under AUTH_SECRET (mock value).
process.env.AUTH_SECRET ??= "verified-gate-mock-auth-secret";
for (const k of Object.keys(process.env)) if (/^(RESEND|EMAIL_FROM|TWILIO|LIVEKIT|OPENAI)/i.test(k)) delete process.env[k];
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { signupDeps } = await import("../../lib/verification-limits/deps");
  const { signupWithEmail } = await import("../../lib/verification-limits/signup");
  const agentUrl = await import("../../app/api/dashboard/agent-url/route");
  const provision = await import("../../app/api/onboarding/provision/route");
  const me = await import("../../app/api/dashboard/me/route");
  const verifyCode = await import("../../app/api/auth/verify-code/route");
  const setPassword = await import("../../app/api/auth/set-password/route");
  const { getAgentTokenStatus } = await import("../../lib/agent-tokens");

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };
  const req = (path: string, method: string, body?: unknown) =>
    new NextRequest(`https://example.test${path}`, {
      method,
      headers: { "content-type": "application/json", "x-real-ip": "203.0.113.20" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const answer = async (res: Response) => ({ status: res.status, body: (await res.json()) as Record<string, unknown> });
  const REFUSED = { status: 403, body: { error: "email_unverified" } };

  // 1. A real sign-up: unverified, no password; the old flow's session on it.
  const email = "gate-signup@example.com";
  const codes = new Map<string, string[]>();
  const signupD = {
    ...signupDeps,
    send: async (to: string, code: string) => (codes.set(to, [...(codes.get(to) ?? []), code]), { ok: true }),
    sendOwnerNotice: async () => ({ ok: true }),
    log: async () => {},
  };
  const signed = await signupWithEmail({ email, locale: "en", ip: "198.51.100.20" }, signupD);
  assert.deepEqual(signed, { ok: true, next: "check_inbox", email });
  const [u] = await rows(sql`SELECT id, email_verified, password_hash FROM users WHERE email = ${email}`);
  assert.deepEqual([u.email_verified, u.password_hash], [false, ""], "unverified, no password");
  const uid = String(u.id);
  g.__campgateSession = { user: { id: uid, email } };

  const read = await me.GET(new Request("https://example.test/api/dashboard/me"));
  assert.equal(read.status, 200, "the unverified account still reads its own data");

  assert.deepEqual(await answer(await agentUrl.POST()), REFUSED, "agent-url: refused while unverified");
  assert.deepEqual(await answer(await provision.POST(req("/api/onboarding/provision", "POST", {}))), REFUSED, "provision: refused while unverified");
  assert.equal((await getAgentTokenStatus(uid)).exists, false, "no token written");
  assert.equal((await rows(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE user_id = ${uid}`))[0].n, 0, "no number written");

  // 2. The way forward: sign up again (a while later) → a FRESH code → verify-code → setup → set-password.
  const first = codes.get(email)?.[0];
  assert.ok(first, "the first code was sent");
  await db.execute(sql`UPDATE email_verifications SET created_at = created_at - interval '20 minutes', expires_at = expires_at - interval '20 minutes' WHERE user_id = ${uid}`);
  assert.deepEqual(await signupWithEmail({ email, locale: "en", ip: "198.51.100.21" }, signupD), { ok: true, next: "check_inbox", email });
  assert.equal(codes.get(email)!.length, 2, "a fresh code on the same row");
  assert.equal((await rows(sql`SELECT count(*)::int AS n FROM users WHERE email = ${email}`))[0].n, 1);
  const fresh = codes.get(email)![1];
  const v = await answer(await verifyCode.POST(req("/api/auth/verify-code", "POST", { email, code: fresh })));
  assert.equal(v.status, 200, `verify-code works for the unverified account (${JSON.stringify(v)})`);
  assert.deepEqual(Object.keys(v.body).sort(), ["ok", "setup"]);
  assert.equal((await rows(sql`SELECT email_verified FROM users WHERE id = ${uid}`))[0].email_verified, false, "the code alone does not verify");
  assert.deepEqual(await answer(await agentUrl.POST()), REFUSED, "still gated before the password step");
  const sp = await answer(await setPassword.POST(req("/api/auth/set-password", "POST", { setup: v.body.setup, password: "gate-new-pass-1" })));
  assert.deepEqual(sp, { status: 200, body: { ok: true, next: "/onboarding" } }, "set-password verifies and answers next");
  const [after] = await rows(sql`SELECT email_verified, password_hash FROM users WHERE id = ${uid}`);
  assert.equal(after.email_verified, true);
  assert.notEqual(after.password_hash, "", "the chosen password is set");

  // 3. Verified: the same session passes the gate.
  const made = await answer(await agentUrl.POST());
  assert.equal(made.status, 200, `agent-url passes once verified (${JSON.stringify(made)})`);
  assert.equal(typeof made.body.token, "string");
  assert.equal((await getAgentTokenStatus(uid)).exists, true, "the token is written");
  const prov = await answer(await provision.POST(req("/api/onboarding/provision", "POST", {})));
  assert.notDeepEqual(prov, REFUSED, "provision passes the gate once verified");

  console.log("ALL VERIFIED-GATE DB TESTS PASSED");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

// Never a silent lock (lib/api/verified-gate.ts), against a THROWAWAY Postgres:
//   1. a real sign-up (signupWithEmail, a fake sender that keeps the code) is
//      unverified: it reads its own data (GET /api/dashboard/me: 200) but a
//      write (POST /api/dashboard/agent-url, POST /api/onboarding/provision)
//      gets 403 { error: "email_unverified" } and nothing is written;
//   2. the real POST /api/auth/verify-email (not behind the gate) verifies it
//      with the code, while the session is the unverified one;
//   3. the same writes then pass the gate (the token is created).
// Session: the @/auth double of scripts/tests/fixtures/campaigns-plan-gate/
// (loaded by scripts/verified-gate-db.sh). Mock data only (example.com,
// documentation IPs). Skipped in a plain `npm test`.
import assert from "node:assert/strict";

const url = process.env.VERIFIED_GATE_DB_URL;
if (!url) {
  console.log("SKIPPED verified-gate-db (set VERIFIED_GATE_DB_URL — see scripts/verified-gate-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
process.env.DATABASE_URL = url;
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
  const verify = await import("../../app/api/auth/verify-email/route");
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

  // 1. A real sign-up: unverified.
  const email = "gate-signup@example.com";
  const codes = new Map<string, string>();
  const signed = await signupWithEmail(
    { email, password: "longenough-mock", locale: "en", ip: "198.51.100.20" },
    { ...signupDeps, send: async (to: string, code: string) => (codes.set(to, code), { ok: true }), log: async () => {} },
  );
  assert.equal(signed.ok, true, `sign-up (${JSON.stringify(signed)})`);
  const [u] = await rows(sql`SELECT id, email_verified FROM users WHERE email = ${email}`);
  assert.equal(u.email_verified, false, "a fresh credentials sign-up is unverified");
  const uid = String(u.id);
  g.__campgateSession = { user: { id: uid, email } };

  const read = await me.GET(new Request("https://example.test/api/dashboard/me"));
  assert.equal(read.status, 200, "the unverified account still reads its own data");

  assert.deepEqual(await answer(await agentUrl.POST()), REFUSED, "agent-url: refused while unverified");
  assert.deepEqual(await answer(await provision.POST(req("/api/onboarding/provision", "POST", {}))), REFUSED, "provision: refused while unverified");
  assert.equal((await getAgentTokenStatus(uid)).exists, false, "no token written");
  assert.equal((await rows(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE user_id = ${uid}`))[0].n, 0, "no number written");

  // 2. The verification itself is outside the gate (same unverified session).
  const code = codes.get(email);
  assert.ok(code, "the fake sender kept the code");
  const v = await answer(await verify.POST(req("/api/auth/verify-email", "POST", { email, code })));
  assert.deepEqual(v, { status: 200, body: { ok: true } }, "verify-email works for the unverified account");
  assert.equal((await rows(sql`SELECT email_verified FROM users WHERE id = ${uid}`))[0].email_verified, true);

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

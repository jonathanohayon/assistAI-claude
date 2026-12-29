// POST /api/auth/verify-code (neutral sign-up) with its real wiring (lib/verification-limits/
// deps.ts verifyDeps) against a THROWAWAY Postgres: real limiter (row lock
// under concurrency), real users / email_verifications rows, real bcrypt.
// Only the event logger and the session start are replaced (to inspect
// them; the real one-time token is in neutral-signup-db.test.ts); accounts are created
// through the real signup action with a fake sender that keeps the code, so
// nothing is ever sent. Skipped in a plain `npm test`. Run with:
//   bash scripts/verify-email-db.sh
// (local Postgres on 127.0.0.1:<free port>, sets VERIFY_EMAIL_DB_URL).
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read.
// Mock data only (example.com, documentation IP ranges).

import assert from "node:assert/strict";

const url = process.env.VERIFY_EMAIL_DB_URL;
if (!url) {
  console.log("SKIPPED verify-email-db (set VERIFY_EMAIL_DB_URL — see scripts/verify-email-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
process.env.DATABASE_URL = url;
for (const k of Object.keys(process.env)) if (/^(RESEND|EMAIL_FROM)/i.test(k)) delete process.env[k];
process.env.AUTH_SECRET = "mock-auth-secret-verify-email-db";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { signupDeps, verifyDeps } = await import("../../lib/verification-limits/deps");
  const { signupWithEmail } = await import("../../lib/verification-limits/signup");
  const { handleVerifyCode } = await import("../../lib/verification-limits/verify");
  const { CODE_LENGTH, CODE_TTL_MINUTES, MAX_ATTEMPTS, codeCompare } = await import("../../lib/verify-code");
  // Count every bcrypt compare (the verify path's timing contract: exactly one).
  const realCompare = codeCompare.compare;
  let compares = 0;
  codeCompare.compare = async (a, b) => {
    compares++;
    return realCompare(a, b);
  };
  const P = await import("../../lib/verification-limits/policy");
  type LogEvent = import("../../lib/logger").LogEvent;

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  const codes = new Map<string, string>();
  const logs: LogEvent[] = [];
  const signupD = {
    ...signupDeps,
    send: async (to: string, code: string) => {
      codes.set(to, code);
      return { ok: true };
    },
    sendOwnerNotice: async () => ({ ok: true }),
    alert: async () => {},
    log: async () => {},
  };
  const sessions: string[] = [];
  const deps = {
    ...verifyDeps,
    issueSetup: async (userId: string) => {
      sessions.push(userId);
      return `mock-setup-${userId}`;
    },
    log: async (ev: LogEvent) => void logs.push(ev),
  };
  const resetLimits = async () => {
    await db.execute(sql`DELETE FROM app_settings WHERE key LIKE 'rate_limit:%'`);
  };
  const verify = (email: string, code: string, ip = "203.0.113.10") =>
    handleVerifyCode({ body: { email, code }, headers: new Headers({ "x-real-ip": ip }) }, deps);
  const bytes = (r: { status: number; body: unknown; retryAfterSec?: number }) =>
    JSON.stringify([r.status, r.body, r.retryAfterSec ?? null]);
  const wrongFor = (code: string) => (code === "000000" ? "000001" : "000000");
  const idOf = async (email: string) => String((await rows(sql`SELECT id FROM users WHERE email = ${email}`))[0].id);
  const isVerified = async (email: string) =>
    (await rows(sql`SELECT email_verified FROM users WHERE email = ${email}`))[0].email_verified === true;

  // Mock accounts, created through the real signup action.
  const addrs = ["unverified@example.com", "verified@example.com", "expired@example.com", "nocode@example.com", "timing@example.com", "void@example.com"];
  for (const [i, a] of addrs.entries()) {
    await resetLimits();
    const s = await signupWithEmail({ email: a, locale: "en", ip: `198.51.100.${i + 1}` }, signupD);
    assert.equal(s.ok, true, a);
    assert.match(codes.get(a)!, new RegExp(`^\\d{${CODE_LENGTH}}$`), `${a}: a ${CODE_LENGTH}-digit code`);
  }
  assert.equal(CODE_LENGTH, 6);
  // The TTL: expires_at = created_at + CODE_TTL_MINUTES, on the database clock.
  for (const r of await rows(sql`SELECT extract(epoch from (expires_at - created_at))::int AS ttl FROM email_verifications`)) {
    assert.equal(Number(r.ttl), CODE_TTL_MINUTES * 60);
  }
  assert.equal(CODE_TTL_MINUTES, 15);
  await resetLimits();
  const vid = await idOf("verified@example.com");
  assert.equal(bytes(await verify("verified@example.com", codes.get("verified@example.com")!)), JSON.stringify([200, { ok: true, setup: `mock-setup-${vid}` }, null]));
  assert.equal(await isVerified("verified@example.com"), false, "the code does not verify (the password step does)");
  await db.execute(sql`UPDATE users SET email_verified = true WHERE email = 'verified@example.com'`);
  assert.deepEqual(sessions, [await idOf("verified@example.com")]);
  sessions.length = 0;
  await db.execute(sql`UPDATE email_verifications SET expires_at = now() - interval '1 minute'
    WHERE user_id = (SELECT id FROM users WHERE email = 'expired@example.com')`);
  await db.execute(sql`UPDATE email_verifications SET consumed_at = now()
    WHERE user_id = (SELECT id FROM users WHERE email = 'nocode@example.com')`);

  // ── Neutral answer ────────────────────────────────────────────────────────
  await resetLimits();
  const invalid = JSON.stringify([400, { ok: false, error: "invalid_code" }, null]);
  const neutral: Array<[string, string, string]> = [
    ["unknown address", "nobody@example.com", "123456"],
    ["existing VERIFIED, its own latest code", "verified@example.com", codes.get("verified@example.com")!],
    ["malformed code", "unverified@example.com", "12a456"],
    ["no address", "", "123456"],
    ["malformed address", "unverified\0@example.com", codes.get("unverified@example.com")!],
    ["existing unverified, wrong code", "unverified@example.com", wrongFor(codes.get("unverified@example.com")!)],
    ["existing verified, wrong code", "verified@example.com", wrongFor(codes.get("verified@example.com")!)],
    ["existing unverified, expired code", "expired@example.com", codes.get("expired@example.com")!],
    ["existing unverified, no active code", "nocode@example.com", codes.get("nocode@example.com")!],
  ];
  for (const [label, email, code] of neutral) {
    compares = 0;
    assert.equal(bytes(await verify(email, code, `192.0.2.${neutral.findIndex((n) => n[0] === label) + 1}`)), invalid, label);
    assert.equal(compares, 1, `${label}: exactly one bcrypt compare`);
  }
  assert.deepEqual(sessions, [], "no session from any failure");
  assert.equal(await isVerified("expired@example.com"), false);
  assert.equal(await isVerified("nocode@example.com"), false);
  console.log("neutral answers identical on a real database");

  // ── Success: only the unverified account the code was issued for ────────
  await resetLimits();
  // Another account's code never opens this one.
  assert.equal(bytes(await verify("unverified@example.com", codes.get("timing@example.com")!)), invalid);
  compares = 0;
  const ok = await verify("unverified@example.com", codes.get("unverified@example.com")!);
  const uid = await idOf("unverified@example.com");
  assert.equal(bytes(ok), JSON.stringify([200, { ok: true, setup: `mock-setup-${uid}` }, null]));
  assert.equal(compares, 1);
  assert.equal(await isVerified("unverified@example.com"), false, "still unverified: the password step verifies");
  assert.deepEqual(sessions, [uid], "a setup for that account only");
  // Resubmitting the same code: consumed → invalid_code, no second setup.
  assert.equal(bytes(await verify("unverified@example.com", codes.get("unverified@example.com")!)), invalid);
  assert.equal(sessions.length, 1);
  console.log("success: the right code → a setup for its own unverified account only (no verification, no session); an already verified account → invalid_code");

  // ── Every refusal takes the same steps: as many writes, one compare ──────
  {
    await resetLimits();
    const { verifyEmailCode } = await import("../../lib/verify-code");
    const code = "424242";
    const { default: bcrypt } = await import("bcryptjs");
    const hash = await bcrypt.hash(code, 10);
    // Each writing transaction takes one transaction id.
    const xid = async () => Number((await rows(sql`SELECT pg_current_xact_id()::text AS x`))[0].x);
    const states: Array<[string, { attempts: number; ttl: number; verified?: boolean } | null]> = [
      ["no account", null],
      ["verified account", { attempts: 0, ttl: 15, verified: true }],
      ["a code waiting", { attempts: 0, ttl: 15 }],
      ["last try", { attempts: MAX_ATTEMPTS - 1, ttl: 15 }],
      ["no try left", { attempts: MAX_ATTEMPTS, ttl: 15 }],
      ["expired", { attempts: 0, ttl: -1 }],
    ];
    const steps: Record<string, [number, number]> = {};
    for (const [i, [label, st]] of states.entries()) {
      const email = `steps-${i}@example.com`;
      if (st) {
        await db.execute(sql`INSERT INTO users (email, password_hash, email_verified) VALUES (${email}, '', ${st.verified ?? false})`);
        await db.execute(sql`INSERT INTO email_verifications (user_id, code_hash, expires_at, attempts)
          SELECT id, ${hash}, now() + make_interval(mins => ${st.ttl}), ${st.attempts} FROM users WHERE email = ${email}`);
      }
      const later: (() => Promise<void>)[] = [];
      const d = {
        ...deps,
        defer: (t: () => Promise<void>) => later.push(t) > 0,
        verifyCode: (id: string | null, c: string) => verifyEmailCode(id, c, async (t) => void later.push(t)),
      };
      compares = 0;
      const before = await xid();
      const r = await handleVerifyCode({ body: { email, code: "111111" }, headers: new Headers({ "x-real-ip": `192.0.2.${40 + i}` }) }, d);
      steps[label] = [(await xid()) - before - 1, compares];
      assert.equal(bytes(r), invalid, label);
      for (const t of later) await t();
      if (!st) continue;
      const [row] = await rows(sql`SELECT attempts, consumed_at IS NOT NULL AS used FROM email_verifications
        WHERE user_id = (SELECT id FROM users WHERE email = ${email})`);
      assert.deepEqual(
        [Number(row.attempts), row.used],
        { "verified account": [0, false], "a code waiting": [1, false], "last try": [MAX_ATTEMPTS, true], "no try left": [MAX_ATTEMPTS, true], expired: [0, true] }[label],
        `${label}: the code after it`,
      );
    }
    // Three limits, then the check.
    for (const [label, s] of Object.entries(steps)) assert.deepEqual(s, [4, 1], `${label}: ${JSON.stringify(steps)}`);
    console.log("every refusal: the same number of writes, one compare");
  }

  // ── The limit is the count written before the answer, not the later void ──
  {
    const { verifyEmailCode } = await import("../../lib/verify-code");
    const { default: bcrypt } = await import("bcryptjs");
    const code = "424242";
    const hash = await bcrypt.hash(code, 10);
    const waiting = async (email: string) => {
      const [u] = await rows(sql`INSERT INTO users (email, password_hash) VALUES (${email}, '') RETURNING id`);
      await db.execute(sql`INSERT INTO email_verifications (user_id, code_hash, expires_at) VALUES (${u.id}, ${hash}, now() + interval '15 minutes')`);
      return String(u.id);
    };
    const row = async (id: string) => {
      const [r] = await rows(sql`SELECT attempts, consumed_at IS NOT NULL AS used FROM email_verifications WHERE user_id = ${id}`);
      return [Number(r.attempts), r.used];
    };
    const counting = codeCompare.compare;
    let real = 0; // compares against the account's own code
    codeCompare.compare = (a, b) => {
      if (b === hash) real++;
      return counting(a, b);
    };
    const never: (() => Promise<void>)[] = [];
    const hold = async (t: () => Promise<void>) => void never.push(t);

    // The void is not written yet, or never (the program stopped): the right code is refused.
    const one = await waiting("limit-one@example.com");
    for (let i = 0; i < MAX_ATTEMPTS; i++) assert.equal((await verifyEmailCode(one, "111111", hold)).ok, false);
    assert.equal(never.length, 1);
    assert.deepEqual(await row(one), [MAX_ATTEMPTS, false], "five tries counted, the void not written");
    assert.deepEqual(await verifyEmailCode(one, code, hold), { ok: false, reason: "no_code" }, "6th try, the right code");
    assert.equal(real, MAX_ATTEMPTS, "the 6th try is never compared with the code");
    assert.deepEqual(await row(one), [MAX_ATTEMPTS, true], "and it voids the code itself");
    await never[0](); // the late void changes nothing
    assert.deepEqual(await row(one), [MAX_ATTEMPTS, true]);

    // Together: 20 at once, then at the last try left; no void written by any of them.
    real = 0;
    const many = await waiting("limit-many@example.com");
    await Promise.all(Array.from({ length: 20 }, () => verifyEmailCode(many, "111111", hold)));
    assert.equal(real, MAX_ATTEMPTS, "20 together: five compared");
    assert.equal((await verifyEmailCode(many, code, hold)).ok, false);
    real = 0;
    const last = await waiting("limit-last@example.com");
    for (let i = 0; i < MAX_ATTEMPTS - 1; i++) await verifyEmailCode(last, "111111", hold);
    const end = await Promise.all(["111111", code, code, code, code, code].map((c) => verifyEmailCode(last, c, hold)));
    assert.equal(real, MAX_ATTEMPTS, "one try left, six together: one compared");
    assert.ok(end.filter((r) => r.ok).length <= 1);
    codeCompare.compare = counting;
    console.log("the limit holds before, during and without the void");
  }

  // ── 5 wrong tries VOID the code ───────────────────────────────────────────
  await resetLimits();
  const voidCode = codes.get("void@example.com")!;
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    compares = 0;
    assert.equal(bytes(await verify("void@example.com", wrongFor(voidCode), `192.0.2.${60 + i}`)), invalid);
    assert.equal(compares, 1);
  }
  const [vrow] = await rows(sql`SELECT attempts, consumed_at FROM email_verifications
    WHERE user_id = (SELECT id FROM users WHERE email = 'void@example.com') ORDER BY created_at DESC LIMIT 1`);
  assert.equal(Number(vrow.attempts), MAX_ATTEMPTS);
  assert.ok(vrow.consumed_at, "the 5th wrong try voids the code");
  compares = 0;
  assert.equal(bytes(await verify("void@example.com", voidCode, "192.0.2.70")), invalid, "even the right code, once voided");
  assert.equal(compares, 1);
  assert.equal(await isVerified("void@example.com"), false);
  console.log("5 wrong tries void the code (the right one is refused after)");

  // ── Concurrent guesses on one code: never more than MAX_ATTEMPTS compares on it ─
  await resetLimits();
  const fresh = await signupWithEmail({ email: "race-code@example.com", locale: "en", ip: "198.51.100.90" }, signupD);
  assert.equal(fresh.ok, true);
  await resetLimits();
  const raceCode = codes.get("race-code@example.com")!;
  await Promise.all(Array.from({ length: 10 }, (_, i) => verify("race-code@example.com", wrongFor(raceCode), `192.0.2.${100 + i}`)));
  const [rrow] = await rows(sql`SELECT attempts, consumed_at FROM email_verifications
    WHERE user_id = (SELECT id FROM users WHERE email = 'race-code@example.com') ORDER BY created_at DESC LIMIT 1`);
  assert.equal(Number(rrow.attempts), MAX_ATTEMPTS, "10 parallel wrong tries reserve exactly 5");
  assert.ok(rrow.consumed_at);
  console.log("concurrent wrong tries: exactly 5 reserved, the code voided");

  // ── Real limiter: per address, per IP, global, concurrency ────────────────
  await resetLimits();
  const LIMITED = JSON.stringify([429, { ok: false, error: "rate_limited" }]);
  const isLimited = (r: { status: number; body: unknown; retryAfterSec?: number }) =>
    JSON.stringify([r.status, r.body]) === LIMITED && (r.retryAfterSec ?? 0) > 0;
  // 30 parallel tries on one address from 30 IPs → exactly 10 pass the limits.
  let par = await Promise.all(Array.from({ length: 30 }, (_, i) => verify("nobody@example.com", "111111", `192.0.2.${i + 1}`)));
  assert.equal(par.filter((r) => bytes(r) === invalid).length, P.VERIFY_PER_ADDRESS_PER_HOUR);
  assert.equal(par.filter(isLimited).length, 30 - P.VERIFY_PER_ADDRESS_PER_HOUR);
  // An existing address gets the same 429 once over the limit.
  await resetLimits();
  for (let i = 0; i < P.VERIFY_PER_ADDRESS_PER_HOUR; i++) await verify("timing@example.com", "111111", `192.0.2.${i + 1}`);
  const overExisting = await verify("timing@example.com", codes.get("timing@example.com")!, "192.0.2.150");
  assert.ok(isLimited(overExisting));
  assert.equal(await isVerified("timing@example.com"), false, "the right code is refused once over the limit");
  // 30 parallel tries from one IP on 30 addresses → exactly 10 pass the limits.
  await resetLimits();
  par = await Promise.all(Array.from({ length: 30 }, (_, i) => verify(`burst-${i}@example.com`, "111111", "198.51.100.77")));
  assert.equal(par.filter((r) => bytes(r) === invalid).length, P.VERIFY_PER_IP_PER_HOUR);
  assert.equal(par.filter(isLimited).length, 30 - P.VERIFY_PER_IP_PER_HOUR);
  // Global ceiling: fresh IP, fresh address → refused.
  await resetLimits();
  await db.execute(sql`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (${`rate_limit:${P.VERIFY_GLOBAL_BUCKET}`}, ${JSON.stringify({ all: Array(P.VERIFY_GLOBAL_PER_HOUR).fill(Date.now()) })}, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  assert.ok(isLimited(await verify("fresh@example.com", "111111", "203.0.113.200")));
  console.log("real limiter: per address, per IP (concurrent), global");

  // ── No address or IP in clear in limiter rows or logs ─────────────────────
  await resetLimits();
  for (const a of addrs) await verify(a, "111111", "203.0.113.55");
  const stored = await rows(sql`SELECT key, value FROM app_settings WHERE key LIKE 'rate_limit:verif_verify%'`);
  assert.equal(stored.length, 3);
  for (const s of stored) assert.doesNotMatch(String(s.value), /@|example|203\.0\.113|198\.51\.100|192\.0\.2/, String(s.key));
  assert.ok(logs.length > 0);
  assert.doesNotMatch(JSON.stringify(logs), /@|example\.com/);
  console.log("no address in limiter rows or logs");

  // ── Timing: unknown vs existing address, both pay one bcrypt compare ──────
  const time = async (email: string) => {
    const ts: number[] = [];
    for (let i = 0; i < 7; i++) {
      await resetLimits();
      const t0 = performance.now();
      await verify(email, "111111", "203.0.113.66");
      ts.push(performance.now() - t0);
    }
    return ts.sort((a, b) => a - b)[3];
  };
  await time("nobody@example.com"); // warm-up (dummy hash, connections)
  const tUnknown = await time("nobody@example.com");
  const tExisting = await time("timing@example.com");
  console.log(`median ms: unknown ${tUnknown.toFixed(1)}, existing ${tExisting.toFixed(1)}`);
  assert.ok(tUnknown > 0.5 * tExisting && tUnknown < 2 * tExisting, "no obvious timing gap");

  console.log("ALL VERIFY-EMAIL-DB (verify-code) TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

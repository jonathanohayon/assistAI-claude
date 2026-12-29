// The neutral sign-up's caps and answers (lib/verification-limits/{policy,
// issue,resend,signup}.ts): POST /api/auth/resend-code and the sign-up server
// action. In-memory limiter built on the real decision (decideRateLimit) with
// a fake clock; fake senders, so no e-mail is ever sent. Mock data only
// (example.com). The real-Postgres part is scripts/tests/verification-limits-db.test.ts
// and scripts/tests/neutral-signup-db.test.ts.
// Run with:  npx tsx scripts/tests/verification-limits.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import type { LogEvent } from "../../lib/logger";
import { decideRateLimit, type RateLimitLedger } from "../../lib/rate-limit-db-core";
import { siteEmailDeps } from "../../lib/site-email";
import { issueSignupCode } from "../../lib/verification-limits/issue";
import {
  CODES_ISSUED_BUCKET,
  CODES_ISSUED_PER_ADDRESS_PER_DAY,
  limiterKey,
  OWNER_NOTICE_BUCKET,
  RESEND_GLOBAL_PER_HOUR,
  RESEND_IP_BUCKET,
  RESEND_PER_IP_PER_HOUR,
  SIGNUP_GLOBAL_PER_HOUR,
  SIGNUP_PER_IP_PER_HOUR,
  signupAddressKey,
  VERIFICATION_ERRORS,
} from "../../lib/verification-limits/policy";
import { handleResendCode, type ResendDeps } from "../../lib/verification-limits/resend";
import { signupWithEmail, type SignupDeps, type SignupExisting } from "../../lib/verification-limits/signup";
import { PATTERN } from "../tenant-bundle-match.mjs";

// Never a real admin alert from this suite.
const siteAlerts: string[] = [];
siteEmailDeps.alert = async (a) => {
  siteAlerts.push(a.key);
  return true;
};
siteEmailDeps.log = () => {};

const ENV = { AUTH_SECRET: "test-secret-for-the-neutral-signup-suite" };
const SUPPLIER = new RegExp((PATTERN as RegExp).source, "i");
const neutral = (body: unknown) => {
  const s = JSON.stringify(body);
  assert.doesNotMatch(s, SUPPLIER, s);
  assert.doesNotMatch(s, /resend|_API_KEY|process\.env|exception|provider/i, s);
};
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** One fake world shared by the sign-up and resend: limiter, code store (cooldown + gate), senders. */
function world() {
  const ledgers = new Map<string, RateLimitLedger>();
  const clock = { now: 1_000_000_000 };
  const consume: ResendDeps["consume"] = async ({ bucket, accountId, windowMs, perAccount, global }) => {
    const { result, next } = decideRateLimit(ledgers.get(bucket) ?? {}, accountId, clock.now, { windowMs, perAccount, global });
    ledgers.set(bucket, next);
    return result;
  };
  const lastCodeAt = new Map<string, number>();
  const codesSent: Array<{ to: string; code: string }> = [];
  const notices: Array<{ to: string; googleOnly: boolean; locale: string | null }> = [];
  const logs: LogEvent[] = [];
  const queued: Array<() => Promise<void>> = [];
  const state = { sendFails: false };
  const createCode: ResendDeps["createCode"] = async (userId, options) => {
    const last = lastCodeAt.get(userId);
    if (!options.skipCooldown && last !== undefined && clock.now - last < MIN) return { ok: false, reason: "cooldown" };
    if (options.gate && !(await options.gate())) return { ok: false, reason: "capped" };
    lastCodeAt.set(userId, clock.now);
    return { ok: true, code: "123456" };
  };
  const send: ResendDeps["send"] = async (to, code) => {
    if (state.sendFails) return { ok: false, error: "provider said RESEND_API_KEY invalid" };
    codesSent.push({ to, code });
    return { ok: true };
  };
  const defer = (task: () => Promise<void>) => {
    queued.push(task);
    return true;
  };
  const flush = async () => {
    while (queued.length) await queued.shift()!();
  };
  const log = async (ev: LogEvent) => {
    logs.push(ev);
  };
  return { ledgers, clock, consume, createCode, send, codesSent, notices, logs, queued, flush, defer, log, state };
}
type World = ReturnType<typeof world>;

// ── Resend ────────────────────────────────────────────────────────────────
function resendDeps(w: World, users: Record<string, { id: string; emailVerified: boolean }>): ResendDeps & { lookups: number } {
  const d = {
    lookups: 0,
    consume: w.consume,
    site: async () => "reception" as const,
    findUser: async (email: string) => {
      d.lookups++;
      return users[email] ? { ...users[email], locale: "en" } : null;
    },
    createCode: w.createCode,
    send: w.send,
    log: w.log,
    defer: w.defer,
    env: ENV,
  };
  return d;
}
const IP = (ip = "203.0.113.7") => new Headers({ "x-real-ip": ip });
async function resend(w: World, deps: ResendDeps, email: unknown, ip?: string) {
  const r = await handleResendCode({ body: { email }, headers: IP(ip) }, deps);
  await w.flush();
  return r;
}
const OK200 = JSON.stringify([200, { ok: true }, null]);
const bytes = (r: { status: number; body: unknown; retryAfterSec?: number }) => JSON.stringify([r.status, r.body, r.retryAfterSec ?? null]);

async function resendAlways200() {
  const users = {
    "unverified@example.com": { id: "u1", emailVerified: false },
    "verified@example.com": { id: "u2", emailVerified: true },
    "failing@example.com": { id: "u3", emailVerified: false },
  };
  const w = world();
  const d = resendDeps(w, users);
  const answers = [];
  for (const email of ["nobody@example.com", "unverified@example.com", "verified@example.com", "unverified@example.com" /* cooldown */]) {
    answers.push(await resend(w, d, email));
  }
  w.state.sendFails = true;
  answers.push(await resend(w, d, "failing@example.com"));
  // Malformed bodies: the same 200 (FE reads every non-429 as "sent").
  for (const body of [{}, { email: "" }, { email: "no-at-sign" }, { email: "unverified\0@example.com" }, { email: 42 }, null, "x"]) {
    answers.push(await handleResendCode({ body, headers: IP() }, d));
  }
  for (const a of answers) assert.equal(bytes(a), OK200);
  assert.equal(d.lookups, 5, "no lookup for a malformed address");
  assert.deepEqual(w.codesSent.map((c) => c.to), ["unverified@example.com"], "a code goes only to the unverified account, once (cooldown)");
  console.log("ok resend: unknown / unverified / verified / cooldown / send failure / malformed → byte-identical 200");
}

async function resendDailyCapSharedWithSignup() {
  // The cap counts codes ISSUED on the address, whether by sign-up or resend.
  const w = world();
  const sd = signupDepsFor(w, {});
  const out = await signupWithEmail({ email: "cap@example.com", locale: "fr", ip: "198.51.100.1" }, sd);
  await w.flush();
  assert.equal(out.ok, true);
  assert.equal(w.codesSent.length, 1, "the sign-up code counts as one");
  const rd = resendDeps(w, { "cap@example.com": { id: sd.createdIds[0], emailVerified: false } });
  for (let i = 2; i <= CODES_ISSUED_PER_ADDRESS_PER_DAY; i++) {
    w.clock.now += MIN;
    assert.equal(bytes(await resend(w, rd, "cap@example.com", `192.0.2.${i}`)), OK200);
  }
  assert.equal(w.codesSent.length, CODES_ISSUED_PER_ADDRESS_PER_DAY);
  w.clock.now += MIN;
  const over = await resend(w, rd, "cap@example.com", "192.0.2.77");
  assert.equal(bytes(over), OK200, "cap hit → still 200");
  assert.equal(w.codesSent.length, CODES_ISSUED_PER_ADDRESS_PER_DAY, "cap hit → nothing sent");
  assert.ok(w.logs.some((l) => l.event === "verification_code_capped"));
  // A day later it frees up.
  w.clock.now += DAY;
  await resend(w, rd, "cap@example.com", "192.0.2.78");
  assert.equal(w.codesSent.length, CODES_ISSUED_PER_ADDRESS_PER_DAY + 1);
  // The cap's key is an HMAC (base64url), never the address.
  const keys = Object.keys(w.ledgers.get(CODES_ISSUED_BUCKET)!);
  assert.deepEqual(keys, [signupAddressKey("reception", "cap@example.com", ENV)]);
  for (const k of keys) assert.match(k, /^[A-Za-z0-9_-]{43}$/);
  console.log("ok resend: ≤ 5 codes issued per address per day, counted on sign-up AND resend; 200 when capped");
}

async function resendPerIpFloodIsTheOnly429() {
  const w = world();
  const d = resendDeps(w, {});
  for (let i = 0; i < RESEND_PER_IP_PER_HOUR; i++) assert.equal((await resend(w, d, `a${i}@example.com`, "198.51.100.5")).status, 200);
  const r = await resend(w, d, "one-more@example.com", "198.51.100.5");
  assert.deepEqual([r.status, r.body], [429, { ok: false, error: "rate_limited" }]);
  assert.ok(r.retryAfterSec && r.retryAfterSec <= 3600);
  assert.equal((await resend(w, d, "one-more@example.com", "198.51.100.6")).status, 200, "another IP is fine");
  for (const k of Object.keys(w.ledgers.get(RESEND_IP_BUCKET)!)) assert.match(k, /^[0-9a-f]{64}$/);
  assert.ok(w.ledgers.get(RESEND_IP_BUCKET)![limiterKey("198.51.100.5")]);
  // Limiter down → fail closed (429), neutral.
  const down = { ...d, consume: async () => { throw new Error("connection refused DATABASE_URL"); } };
  const r2 = await handleResendCode({ body: { email: "x@example.com" }, headers: IP() }, down);
  assert.deepEqual([r2.status, r2.body], [429, { ok: false, error: "rate_limited" }]);
  for (const a of [r, r2]) {
    neutral(a.body);
    assert.ok((VERIFICATION_ERRORS as readonly string[]).includes(a.body.error as string));
  }
  console.log("ok resend: 429 only on a per-IP flood (or the limiter down)");
}

async function resendGlobalCeilingIsSilent() {
  const w = world();
  const users: Record<string, { id: string; emailVerified: boolean }> = {};
  for (let i = 0; i <= RESEND_GLOBAL_PER_HOUR; i++) users[`g${i}@example.com`] = { id: `g${i}`, emailVerified: false };
  const d = resendDeps(w, users);
  for (let i = 0; i <= RESEND_GLOBAL_PER_HOUR; i++) {
    assert.equal(bytes(await resend(w, d, `g${i}@example.com`, `10.0.${Math.floor(i / 200)}.${i % 200}`)), OK200);
  }
  assert.equal(w.codesSent.length, RESEND_GLOBAL_PER_HOUR, "over the hourly ceiling: 200, nothing sent");
  console.log("ok resend: the route-wide ceiling answers 200 and sends nothing");
}

async function resendTiming() {
  const users = {
    "unverified@example.com": { id: "u1", emailVerified: false },
    "verified@example.com": { id: "u2", emailVerified: true },
  };
  const COST = { consume: 1, findUser: 5, createCode: 100, send: 300, log: 1 };
  const answerTimes: Record<string, number> = {};
  for (const state of ["unknown", "verified", "unverified"] as const) {
    const w = world();
    const d = resendDeps(w, users);
    const v = { t: 0 };
    const charge = <A extends unknown[], R>(cost: number, f: (...a: A) => Promise<R>) => async (...a: A) => {
      v.t += cost;
      return f(...a);
    };
    d.consume = charge(COST.consume, d.consume);
    d.findUser = charge(COST.findUser, d.findUser);
    d.createCode = charge(COST.createCode, d.createCode);
    d.send = charge(COST.send, d.send);
    d.log = charge(COST.log, d.log);
    const email = state === "unknown" ? "nobody@example.com" : `${state}@example.com`;
    const r = await handleResendCode({ body: { email }, headers: IP() }, d);
    assert.equal(bytes(r), OK200);
    answerTimes[state] = v.t;
    await w.flush();
    assert.equal(w.codesSent.length, state === "unverified" ? 1 : 0);
  }
  assert.equal(new Set(Object.values(answerTimes)).size, 1, JSON.stringify(answerTimes));
  assert.equal(Object.values(answerTimes)[0], COST.consume + COST.findUser, "the per-IP limit + one lookup, nothing else");
  // No AUTH_SECRET → no address key → nothing sent, still 200.
  const w = world();
  const d = { ...resendDeps(w, users), env: {} };
  assert.equal(bytes(await resend(w, d, "unverified@example.com")), OK200);
  assert.equal(w.codesSent.length, 0);
  assert.ok(w.logs.some((l) => l.event === "verification_code_no_key"));
  console.log("ok resend: same work before the answer for every address; no key → nothing sent");
}

// ── Sign-up ───────────────────────────────────────────────────────────────
type Existing = Omit<SignupExisting, "id">;
function signupDepsFor(w: World, existing: Record<string, Existing>) {
  const accounts = new Map<string, SignupExisting>();
  let n = 0;
  for (const [email, e] of Object.entries(existing)) accounts.set(email, { id: `old-${++n}`, ...e });
  const created: Array<{ email: string; id: string }> = [];
  const wiped: string[] = [];
  const counts = { lookups: 0 };
  const d: SignupDeps & { created: typeof created; createdIds: string[]; wiped: string[]; counts: typeof counts; accounts: typeof accounts } = {
    created,
    get createdIds() {
      return created.map((c) => c.id);
    },
    wiped,
    counts,
    accounts,
    consume: w.consume,
    site: async () => "reception",
    findUser: async (email) => {
      counts.lookups++;
      const a = accounts.get(email);
      return a ? { ...a } : null;
    },
    provision: async ({ email }) => {
      if (accounts.has(email)) throw Object.assign(new Error("duplicate"), { cause: { code: "23505" } });
      const id = `new-${created.length + 1}`;
      created.push({ email, id });
      accounts.set(email, { id, passwordHash: "", emailVerified: false, locale: "fr" });
      return { id };
    },
    createCode: w.createCode,
    wipeUnverifiedPassword: async (id) => {
      wiped.push(id);
      for (const a of accounts.values()) if (a.id === id && !a.emailVerified) a.passwordHash = "";
    },
    send: w.send,
    sendOwnerNotice: async (to, locale, _site, googleOnly) => {
      w.notices.push({ to, googleOnly, locale });
      return { ok: true };
    },
    log: w.log,
    defer: w.defer,
    env: ENV,
  };
  return d;
}
const doSignup = (d: SignupDeps, email: string, ip = "203.0.113.7") => signupWithEmail({ email, locale: "fr", ip }, d);

const LAYOUTS: Record<string, Existing | null> = {
  "new@example.com": null,
  "verified@example.com": { passwordHash: "$2b$12$x", emailVerified: true, locale: "he" },
  "google@example.com": { passwordHash: "", emailVerified: true, locale: "en" },
  "pending@example.com": { passwordHash: "", emailVerified: false, locale: "fr" },
  "legacy@example.com": { passwordHash: "$2b$12$stranger", emailVerified: false, locale: "fr" },
};

async function signupNeutral() {
  const seen = new Set<string>();
  for (const [email, layout] of Object.entries(LAYOUTS)) {
    const w = world();
    const d = signupDepsFor(w, layout ? { [email]: layout } : {});
    const out = await doSignup(d, email);
    // The answer is given before the address is looked up.
    assert.equal(d.counts.lookups, 0, `${email}: no lookup before the answer`);
    assert.equal(w.codesSent.length + w.notices.length, 0, `${email}: no mail before the answer`);
    await w.flush();
    seen.add(JSON.stringify(out).replace(email, "<typed>"));
    assert.deepEqual(out, { ok: true, next: "check_inbox", email }, email);
    switch (email) {
      case "new@example.com":
        assert.deepEqual(d.created.map((c) => c.email), [email]);
        assert.equal(d.accounts.get(email)!.passwordHash, "", "a new account holds NO password");
        assert.deepEqual(w.codesSent.map((c) => c.to), [email]);
        assert.equal(w.codesSent[0].code.length, 6);
        break;
      case "verified@example.com":
      case "google@example.com":
        assert.equal(d.created.length, 0, `${email}: no row`);
        assert.equal(w.codesSent.length, 0, `${email}: no code`);
        assert.deepEqual(w.notices, [{ to: email, googleOnly: email === "google@example.com", locale: layout!.locale }]);
        break;
      case "pending@example.com":
        assert.equal(d.created.length, 0, "the row is reused");
        assert.deepEqual(w.codesSent.map((c) => c.to), [email], "a FRESH code");
        assert.deepEqual(d.wiped, [], "nothing to wipe");
        break;
      case "legacy@example.com":
        assert.equal(d.created.length, 0, "the row is reused");
        assert.deepEqual(d.wiped, ["old-1"], "the legacy password is wiped");
        assert.equal(d.accounts.get(email)!.passwordHash, "");
        assert.deepEqual(w.codesSent.map((c) => c.to), [email]);
        break;
    }
  }
  assert.equal(seen.size, 1, `byte-identical but for the typed address: ${[...seen].join(" | ")}`);
  // Case / spaces: the normalised address.
  const w = world();
  const d = signupDepsFor(w, {});
  assert.deepEqual(await signupWithEmail({ email: "  New@Example.COM ", locale: "fr", ip: "1.2.3.4" }, d), { ok: true, next: "check_inbox", email: "new@example.com" });
  console.log("ok sign-up: { email } only; new / verified / Google / unverified / legacy → the same outcome before any lookup; new = no password");
}

async function signupReuseAfterAbandon() {
  // Sign-up → (abandon) → sign-up again, immediately then later: a fresh code each time, within the cooldown and the cap.
  const w = world();
  const d = signupDepsFor(w, {});
  await doSignup(d, "again@example.com", "192.0.2.1");
  await w.flush();
  assert.equal(w.codesSent.length, 1);
  await doSignup(d, "again@example.com", "192.0.2.2");
  await w.flush();
  assert.equal(w.codesSent.length, 1, "immediately: the 60 s cooldown, nothing sent (the first code still valid)");
  w.clock.now += 20 * MIN; // past the code's TTL
  await doSignup(d, "again@example.com", "192.0.2.3");
  await w.flush();
  assert.equal(w.codesSent.length, 2, "later: a FRESH code on the same row, never a dead end");
  assert.equal(d.created.length, 1, "one row");
  for (let i = 3; i <= CODES_ISSUED_PER_ADDRESS_PER_DAY + 2; i++) {
    w.clock.now += 2 * MIN;
    await doSignup(d, "again@example.com", `192.0.2.${10 + i}`);
    await w.flush();
  }
  assert.equal(w.codesSent.length, CODES_ISSUED_PER_ADDRESS_PER_DAY, "the cap of 5 codes a day holds across sign-ups");
  console.log("ok sign-up: an abandoned flow re-signs up to a fresh code (cooldown, cap)");
}

async function signupOwnerNoticeOncePerDay() {
  const w = world();
  const d = signupDepsFor(w, { "verified@example.com": LAYOUTS["verified@example.com"]! });
  for (let i = 0; i < 4; i++) {
    await doSignup(d, "verified@example.com", `192.0.2.${i + 1}`);
    await w.flush();
  }
  assert.equal(w.notices.length, 1, "at most one owner notice per address per day");
  assert.ok(w.logs.some((l) => l.event === "signup_owner_notice_capped"));
  w.clock.now += DAY;
  await doSignup(d, "verified@example.com", "192.0.2.50");
  await w.flush();
  assert.equal(w.notices.length, 2, "the next day, one more");
  for (const k of Object.keys(w.ledgers.get(OWNER_NOTICE_BUCKET)!)) {
    assert.equal(k, signupAddressKey("reception", "verified@example.com", ENV));
    assert.ok(!k.includes("@"));
  }
  const w2 = world();
  const d2 = { ...signupDepsFor(w2, { "verified@example.com": LAYOUTS["verified@example.com"]! }), env: {} };
  assert.deepEqual(await doSignup(d2, "verified@example.com"), { ok: true, next: "check_inbox", email: "verified@example.com" });
  await w2.flush();
  assert.equal(w2.notices.length, 0, "no AUTH_SECRET: no key, no notice");
  console.log("ok sign-up: the owner notice at most once per address per day (HMAC key)");
}

async function signupSenderCheckBeforeLookup() {
  for (const email of ["new@example.com", "verified@example.com"]) {
    const w = world();
    const d = signupDepsFor(w, { "verified@example.com": LAYOUTS["verified@example.com"]! });
    d.site = async () => "vox";
    d.senderReady = () => false;
    const out = await doSignup(d, email);
    await w.flush();
    assert.deepEqual(out, { ok: false, error: "signup_unavailable" }, email);
    assert.equal(d.counts.lookups, 0, `${email}: no lookup`);
    assert.equal(d.created.length + w.notices.length + w.codesSent.length, 0);
  }
  assert.ok(siteAlerts.every((k) => k.startsWith("signup_sender_missing:vox:")) && siteAlerts.length === 2);
  console.log("ok sign-up: the site-sender check runs before the account lookup (vox closed)");
}

async function signupCaps() {
  assert.deepEqual(await doSignup(signupDepsFor(world(), {}), "bad"), { ok: false, error: "invalid" });
  assert.deepEqual(await doSignup(signupDepsFor(world(), {}), "with space@example.com"), { ok: false, error: "invalid" });
  for (const site of ["reception", "vox"] as const) {
    const w0 = world();
    const d0 = { ...signupDepsFor(w0, {}), site: async () => site };
    assert.deepEqual(await doSignup(d0, "ana\0@example.com"), { ok: false, error: "invalid" }, site);
    assert.equal(d0.counts.lookups + d0.created.length + w0.codesSent.length, 0, `${site}: no lookup, nothing created or sent`);
  }

  const v = world();
  const vd = signupDepsFor(v, {});
  for (let i = 0; i < SIGNUP_PER_IP_PER_HOUR; i++) assert.equal((await doSignup(vd, `ip${i}@example.com`, "198.51.100.1")).ok, true);
  assert.deepEqual(await doSignup(vd, "sixth@example.com", "198.51.100.1"), { ok: false, error: "rate_limited" });
  await v.flush();
  assert.equal(vd.created.length, SIGNUP_PER_IP_PER_HOUR);
  assert.equal(v.codesSent.length, SIGNUP_PER_IP_PER_HOUR);
  assert.equal((await doSignup(vd, "other@example.com", "198.51.100.2")).ok, true);
  v.clock.now += 60 * MIN;
  assert.equal((await doSignup(vd, "sixth@example.com", "198.51.100.1")).ok, true);
  for (const k of Object.keys(v.ledgers.get("signup")!)) assert.match(k, /^[0-9a-f]{64}$/);

  const g = world();
  const gd = signupDepsFor(g, {});
  for (let i = 0; i < SIGNUP_GLOBAL_PER_HOUR; i++) assert.equal((await doSignup(gd, `g${i}@example.com`, `192.0.2.${i}`)).ok, true);
  assert.deepEqual(await doSignup(gd, "late@example.com", "192.0.2.250"), { ok: false, error: "rate_limited" });

  const down = signupDepsFor(world(), {});
  down.consume = async () => {
    throw new Error("db down");
  };
  assert.deepEqual(await doSignup(down, "x@example.com", "198.51.100.3"), { ok: false, error: "rate_limited" });
  assert.equal(down.created.length, 0);

  // A concurrent sign-up of the same new address (unique violation): the same outcome, one row.
  const c = world();
  const cd = signupDepsFor(c, {});
  cd.findUser = async () => null; // both requests saw no row
  assert.deepEqual(await doSignup(cd, "race@example.com", "198.51.100.10"), { ok: true, next: "check_inbox", email: "race@example.com" });
  assert.deepEqual(await doSignup(cd, "race@example.com", "198.51.100.11"), { ok: true, next: "check_inbox", email: "race@example.com" });
  await c.flush();
  assert.equal(cd.created.length, 1);
  assert.ok(c.logs.some((l) => l.event === "signup_concurrent"));
  console.log("ok sign-up: invalid / per-IP / global / limiter down / concurrent same address");
}

// ── Static guards on the wiring ───────────────────────────────────────────
function wiring() {
  const code = (p: string) => readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  const page = code("app/[locale]/signup/page.tsx");
  assert.match(page, /clientIp\(await headers\(\)\)/, "signup reads the client IP like the repo's other caps");
  assert.match(page, /signupWithEmail\(/);
  assert.doesNotMatch(page, /provisionTenant|sendVerificationEmail/, "signup only creates accounts through the capped path");
  const route = code("app/api/auth/resend-code/route.ts");
  assert.match(route, /handleResendCode\(\{ body, headers: req\.headers \}, resendDeps\)/);
  assert.doesNotMatch(route, /sendVerificationEmail|createEmailVerification/);
  const deps = code("lib/verification-limits/deps.ts");
  assert.match(deps, /import \{ after \} from "next\/server"/);
  assert.match(deps, /after\(task\)/, "production defers through after()");
  for (const l of ["fr", "en", "he"]) {
    const m = JSON.parse(readFileSync(`messages/${l}.json`, "utf8"));
    assert.ok(m.Signup.errRateLimited, `${l} Signup.errRateLimited`);
    assert.ok(m.VerifyEmail.resendRateLimited, `${l} VerifyEmail.resendRateLimited`);
  }
  assert.match(readFileSync("app/[locale]/signup/signup-content.tsx", "utf8"), /rate_limited: t\("errRateLimited"\)/);
  console.log("ok wiring");
}

/** The line written when a code is sent says that, and nothing about who. */
async function codeLineIsShort() {
  for (const email of ["ana@example.com", "josé@example.com", "ana@localhost", "zoé@localhost"]) {
    for (const kind of ["signup", "reuse", "resend"] as const) {
      for (const answer of [
        { ok: true },
        { ok: true, fallback: "console_log" },
        { ok: false, error: `validation_error: Invalid \`to\` field: ${email}` },
      ]) {
        const w = world();
        await issueSignupCode(
          { email, userId: "u1", locale: "fr", site: "vox", kind },
          { consume: w.consume, createCode: w.createCode, send: async () => answer, log: w.log, env: ENV },
        );
        assert.equal(w.logs.length, 1);
        const line = JSON.stringify(w.logs[0]);
        assert.ok(!line.includes(email) && !line.includes(email.split("@")[0]) && !line.includes("@"), line);
        assert.equal(w.logs[0].userId, "u1", "the account is still named by its id");
        if (answer.ok) assert.match(w.logs[0].message, answer.fallback ? /^\[DEV\] Code envoyé : 123456 / : /^Code envoyé$/);
        else assert.equal(w.logs[0].metadata?.error, "validation_error: Invalid `to` field: [email]");
      }
    }
  }
  // The same for the notice to an existing account.
  const email = "zoé@localhost";
  const w = world();
  const d = signupDepsFor(w, { [email]: { passwordHash: "$2b$12$x", emailVerified: true, locale: "fr" } });
  d.sendOwnerNotice = async (to) => ({ ok: false, error: `Invalid to field: ${to}` });
  await doSignup(d, email);
  await w.flush();
  const failed = w.logs.find((l) => l.event === "signup_owner_notice_failed");
  assert.equal(failed?.metadata?.error, "Invalid to field: [email]");
  assert.ok(!JSON.stringify(w.logs).includes(email));
  console.log("ok the line of a sent code or notice: no address");
}

async function main() {
  await codeLineIsShort();
  await resendAlways200();
  await resendDailyCapSharedWithSignup();
  await resendPerIpFloodIsTheOnly429();
  await resendGlobalCeilingIsSilent();
  await resendTiming();
  await signupNeutral();
  await signupReuseAfterAbandon();
  await signupOwnerNoticeOncePerDay();
  await signupSenderCheckBeforeLookup();
  await signupCaps();
  wiring();
  console.log("ALL VERIFICATION-LIMITS TESTS PASSED");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

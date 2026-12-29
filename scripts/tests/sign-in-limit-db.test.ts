// The credentials sign-in guess limits (lib/auth/sign-in-limit.ts,
// lib/auth/sign-in-limit-db.ts, lib/auth/credentials-authorize.ts).
// Part 1 (always, in `npm test`): fakes. Auth.js turns a refusal into the same
// redirect for an unknown address and a wrong password, and "limited" into
// its own code; the limiter runs BEFORE the compare; limited / down / no key
// → no compare; every outcome past the limiter runs exactly one compare (the
// dummy hash for an unknown address); a success refunds its own slot only;
// the alert fires at 50 for a known account only; vox maps "limited".
// Part 2 (only with SIGN_IN_LIMIT_DB_URL, a THROWAWAY local Postgres; see
// scripts/sign-in-limit-db.sh): the REAL authorize + its REAL deps (the DB
// counters), a compare spy and an alert spy. Per IP 20 → the 21st refused
// with 0 compares; per pair 10 → the 11th refused, 0 compares; the owner on
// another IP still signs in; a success does not count and resets nothing;
// unknown-address pairs are limited the same way; the relayed client IP is
// used only with a valid relay pair; the alert at 50 (once a day, no address
// or IP); window expiry by aging the rows; limiter down → refused, 0
// compares; the rows hold hashes only; a "restart" keeps the counts.
// Mock data only (example.com, documentation IPs 192.0.2.0/24, 198.51.100.0/24).

import assert from "node:assert/strict";
import path from "node:path";

import { Auth, skipCSRFCheck } from "@auth/core";
import Credentials from "@auth/core/providers/credentials";
import bcrypt from "bcryptjs";

import { voxSignIn, type VoxAuthDeps } from "../../app/vox-site/[locale]/auth-core";
import { credentialsAuthorize, type CredentialsAuthorizeDeps } from "../../lib/auth/credentials-authorize";
import {
  isSignInRateLimited,
  SIGN_IN_DUMMY_HASH,
  SIGN_IN_LIMIT,
  SIGN_IN_RATE_LIMITED_CODE,
  signInFailureAlert,
  signInLimitKeys,
  SignInRateLimited,
} from "../../lib/auth/sign-in-limit";

const KEY = Buffer.alloc(32, 7);
const OWNER_EMAIL = "owner@example.com";
const P = "owner-pass-123";

const req = (ip: string, extra: Record<string, string> = {}) => ({ headers: new Headers({ "x-real-ip": ip, ...extra }) });

// ── Part 1: fakes ─────────────────────────────────────────────────────────
async function pure() {
  const hashP = await bcrypt.hash(P, 4);

  type Fake = { deps: CredentialsAuthorizeDeps; calls: string[]; hashes: string[]; alerts: unknown[]; refunds: unknown[] };
  const fake = (opts: {
    user?: { id: string; email: string; passwordHash: string | null } | null;
    reserve?: "ok" | "limited" | "throw";
    key?: boolean;
    count?: number;
  }): Fake => {
    const calls: string[] = [];
    const hashes: string[] = [];
    const alerts: unknown[] = [];
    const refunds: unknown[] = [];
    const deps: CredentialsAuthorizeDeps = {
      site: async () => "reception",
      findUser: async () => (opts.user === undefined ? { id: "u1", email: OWNER_EMAIL, passwordHash: hashP, emailVerified: true } : opts.user),
      compare: async (p, h) => {
        calls.push("compare");
        hashes.push(h);
        return bcrypt.compare(p, h);
      },
      log: async () => {},
      limit: {
        hashKey: () => (opts.key === false ? null : KEY),
        reserve: async () => {
          calls.push("reserve");
          if (opts.reserve === "throw") throw new Error("db down");
          return opts.reserve === "limited" ? { ok: false } : { ok: true, at: 1234 };
        },
        refund: async (keys, at) => {
          calls.push("refund");
          refunds.push({ keys, at });
        },
        countAccountFailure: async () => {
          calls.push("count");
          return { day: "2026-12-04", count: opts.count ?? 1 };
        },
        alert: async (a) => {
          alerts.push(a);
        },
      },
    };
    return { deps, calls, hashes, alerts, refunds };
  };
  const rejectsLimited = async (p: Promise<unknown>, msg: string) => {
    await assert.rejects(p, (e: unknown) => e instanceof SignInRateLimited && isSignInRateLimited(e), msg);
  };

  // Success: reserve → compare → refund (its own slot, its own `at`).
  {
    const t = fake({});
    assert.deepEqual(await credentialsAuthorize({ email: OWNER_EMAIL, password: P }, t.deps, req("192.0.2.1")), { id: "u1", email: OWNER_EMAIL });
    assert.deepEqual(t.calls, ["reserve", "compare", "refund"], "slot before the compare; a success gives it back");
    assert.deepEqual(t.refunds, [{ keys: signInLimitKeys(KEY, "192.0.2.1", { accountId: "u1" }), at: 1234 }], "refunds its own slot only");
  }
  // Wrong password: one compare, no refund, counted toward the daily alert.
  {
    const t = fake({});
    assert.equal(await credentialsAuthorize({ email: OWNER_EMAIL, password: "wrong" }, t.deps, req("192.0.2.1")), null);
    assert.deepEqual(t.calls, ["reserve", "compare", "count"]);
    assert.deepEqual(t.hashes, [hashP]);
  }
  // Unknown address: one compare against the dummy hash (same cost), no daily count, no alert.
  {
    const t = fake({ user: null });
    assert.equal(await credentialsAuthorize({ email: "nobody@example.com", password: P }, t.deps, req("192.0.2.1")), null);
    assert.deepEqual(t.calls, ["reserve", "compare"], "unknown: one compare, nothing counted per account");
    assert.deepEqual(t.hashes, [SIGN_IN_DUMMY_HASH]);
    assert.equal(bcrypt.getRounds(SIGN_IN_DUMMY_HASH), 12, "the dummy hash has the cost of every stored hash (bcrypt.hash(…, 12))");
  }
  // A character the database cannot hold: an unknown address, without a lookup.
  for (const email of ["own\0er@example.com", `${OWNER_EMAIL}\0`]) {
    const t = fake({});
    t.deps.findUser = async () => assert.fail("no lookup");
    assert.equal(await credentialsAuthorize({ email, password: P }, t.deps, req("192.0.2.1")), null);
    assert.deepEqual(t.calls, ["reserve", "compare"], "the same path as an unknown address");
    assert.deepEqual(t.hashes, [SIGN_IN_DUMMY_HASH]);
    const l = fake({ reserve: "limited" });
    await rejectsLimited(credentialsAuthorize({ email, password: P }, l.deps, req("192.0.2.1")), "limited like any other");
    assert.deepEqual(l.calls, ["reserve"]);
  }
  // The dummy hash never signs anyone in, even an account without a password.
  {
    const t = fake({ user: { id: "g1", email: "google@example.com", passwordHash: "" } });
    assert.equal(await credentialsAuthorize({ email: "google@example.com", password: P }, t.deps, req("192.0.2.1")), null);
    assert.deepEqual(t.hashes, [SIGN_IN_DUMMY_HASH], "an account without a password: the dummy compare, never a missing hash");
  }
  // Limited / limiter down / no key → SignInRateLimited, no compare; identical for known and unknown.
  for (const user of [undefined, null] as const) {
    const who = user === null ? "unknown" : "known";
    let t = fake({ user, reserve: "limited" });
    await rejectsLimited(credentialsAuthorize({ email: OWNER_EMAIL, password: P }, t.deps, req("192.0.2.1")), `${who}: limited`);
    assert.deepEqual(t.calls, ["reserve"], `${who}: limited → no compare, even with the right password`);
    t = fake({ user, reserve: "throw" });
    await rejectsLimited(credentialsAuthorize({ email: OWNER_EMAIL, password: P }, t.deps, req("192.0.2.1")), `${who}: limiter down`);
    assert.deepEqual(t.calls, ["reserve"], `${who}: limiter down → fail closed, no compare`);
    t = fake({ user, key: false });
    await rejectsLimited(credentialsAuthorize({ email: OWNER_EMAIL, password: P }, t.deps, req("192.0.2.1")), `${who}: no AUTH_SECRET`);
    assert.deepEqual(t.calls, [], `${who}: no hash key → fail closed, nothing run`);
  }
  // A missing field: refused before anything (no slot, no compare).
  {
    const t = fake({});
    assert.equal(await credentialsAuthorize({ email: OWNER_EMAIL, password: "" }, t.deps, req("192.0.2.1")), null);
    assert.deepEqual(t.calls, []);
  }
  // The alert: at exactly 50, known accounts only, the account id + count only.
  {
    for (const [count, n] of [[49, 0], [50, 1], [51, 0]] as const) {
      const t = fake({ count });
      await credentialsAuthorize({ email: OWNER_EMAIL, password: "wrong" }, t.deps, req("192.0.2.1"));
      assert.equal(t.alerts.length, n, `count ${count} → ${n} alert`);
      if (n) assert.deepEqual(t.alerts[0], { accountId: "u1", count: 50, day: "2026-12-04" });
    }
    const a = signInFailureAlert("u1", 50, "2026-12-04");
    assert.equal(a.key, "sign_in_failures:u1:2026-12-04", "one alert key per account per day");
    assert.match(a.body, /u1/);
    assert.match(a.body, /50/);
    for (const leak of ["@", "192.0.2", P]) assert.ok(!JSON.stringify(a).includes(leak), `no ${leak} in the alert`);
  }
  // Keys: hashes only, the pair depends on the IP and on the account / address.
  {
    const k = signInLimitKeys(KEY, "192.0.2.1", { accountId: "u1" });
    assert.deepEqual(k, signInLimitKeys(KEY, "192.0.2.1", { accountId: "u1" }), "deterministic");
    assert.notEqual(k.pairKey, signInLimitKeys(KEY, "192.0.2.2", { accountId: "u1" }).pairKey);
    assert.equal(k.ipKey, signInLimitKeys(KEY, "192.0.2.1", { site: "reception", email: OWNER_EMAIL }).ipKey);
    assert.notEqual(k.pairKey, signInLimitKeys(KEY, "192.0.2.1", { site: "reception", email: OWNER_EMAIL }).pairKey);
    assert.notEqual(
      signInLimitKeys(KEY, "192.0.2.1", { site: "vox", email: OWNER_EMAIL }).pairKey,
      signInLimitKeys(KEY, "192.0.2.1", { site: "reception", email: OWNER_EMAIL }).pairKey,
      "an unknown address counts per site",
    );
    for (const v of Object.values(k)) {
      assert.match(v, /^[A-Za-z0-9_-]{43}$/);
      assert.ok(!v.includes("192") && !v.includes("example"));
    }
  }

  // Auth.js itself: one redirect for an unknown address and a wrong password,
  // and "limited" as its own code (the same whatever the address).
  {
    const post = async (deps: CredentialsAuthorizeDeps, email: string, password: string) => {
      const res = await Auth(
        new Request("http://localhost/api/admin/auth/callback/credentials", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", "x-real-ip": "192.0.2.9" },
          body: new URLSearchParams({ email, password }),
        }),
        {
          secret: "unit-test-secret-not-a-real-one-xxxxxxxx",
          trustHost: true,
          basePath: "/api/admin/auth",
          skipCSRFCheck,
          pages: { signIn: "/login", error: "/login" },
          logger: { error() {}, warn() {}, debug() {} },
          providers: [
            Credentials({ credentials: { email: {}, password: {} }, authorize: (creds, request) => credentialsAuthorize(creds, deps, request) }),
          ],
        },
      );
      return `${res.status} ${res.headers.get("location")}`;
    };
    const wrong = await post(fake({}).deps, OWNER_EMAIL, "wrong");
    const unknown = await post(fake({ user: null }).deps, "nobody@example.com", P);
    assert.equal(wrong, "302 http://localhost/login?error=CredentialsSignin&code=credentials");
    assert.equal(unknown, wrong, "unknown address = wrong password, byte for byte");
    assert.equal(await post(fake({}).deps, "own\0er@example.com", P), wrong, "an unusual character = wrong password, byte for byte");
    // A Google-only address (no password): exactly what a wrong password gets.
    const g = fake({ user: { id: "g1", email: "google@example.com", passwordHash: "" } });
    const w = fake({});
    const googleOnly = await post(g.deps, "google@example.com", P);
    assert.equal(googleOnly, await post(w.deps, OWNER_EMAIL, "wrong"), "Google-only address = wrong password, byte for byte");
    assert.equal(g.calls.filter((c) => c === "compare").length, 1, "Google-only: one compare");
    assert.equal(w.calls.filter((c) => c === "compare").length, 1, "wrong password: one compare");
    const limitedKnown = await post(fake({ reserve: "limited" }).deps, OWNER_EMAIL, P);
    const limitedUnknown = await post(fake({ user: null, reserve: "limited" }).deps, "nobody@example.com", P);
    const down = await post(fake({ reserve: "throw" }).deps, OWNER_EMAIL, P);
    assert.equal(limitedKnown, `302 http://localhost/login?error=CredentialsSignin&code=${SIGN_IN_RATE_LIMITED_CODE}`);
    assert.equal(limitedUnknown, limitedKnown, "limited: the same for a known and an unknown address");
    assert.equal(down, limitedKnown, "limiter down: the same neutral outcome");
  }

  // Vox: the server action maps "limited" to its own neutral state.
  {
    const fd = new FormData();
    fd.set("email", OWNER_EMAIL);
    fd.set("password", P);
    const vox = (signIn: VoxAuthDeps["signIn"]): VoxAuthDeps => ({
      site: async () => "vox",
      signIn,
      authErrorType: (e) => (e && typeof e === "object" && "type" in e ? String((e as { type: unknown }).type) : null),
      redirect: () => {
        throw new Error("no redirect expected");
      },
    });
    assert.deepEqual(
      await voxSignIn("fr", fd, vox(async () => {
        throw new SignInRateLimited();
      })),
      { error: "rate_limited", email: OWNER_EMAIL },
    );
    assert.deepEqual(
      await voxSignIn("fr", fd, vox(async () => "/login?error=CredentialsSignin&code=rate_limited")),
      { error: "rate_limited", email: OWNER_EMAIL },
    );
    assert.deepEqual(
      await voxSignIn("fr", fd, vox(async () => "/login?error=CredentialsSignin&code=credentials")),
      { error: "credentials", email: OWNER_EMAIL },
    );
  }
  console.log("ok: sign-in limits (fakes): limiter before compare, one compare per outcome, same Auth.js answer, alert at 50, vox mapping");
}

// ── Part 2: the real authorize on a real Postgres ─────────────────────────
const url = process.env.SIGN_IN_LIMIT_DB_URL;

type AuthorizeModule = typeof import("../../lib/auth/credentials-authorize");
type DepsModule = typeof import("../../lib/auth/credentials-deps");

// A "restart": drop every app module (authorize, deps, limiter, lib/db and its
// pool) from the module cache and load them again. Only the database remains.
const ROOT = path.resolve(__dirname, "../..");
function restart() {
  for (const k of Object.keys(require.cache)) {
    if (k.startsWith(ROOT) && !k.includes(`${path.sep}node_modules${path.sep}`)) delete require.cache[k];
  }
}

async function dbPart() {
  const host = new URL(url!).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
  if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
    throw new Error("refusing to run with provider env set");
  }
  process.env.DATABASE_URL = url;
  process.env.AUTH_SECRET = "db-test-secret-not-a-real-one";
  process.env.SITE_PROXY_SECRET = "db-test-relay-secret";

  const { sql } = await import("drizzle-orm");
  const { db: conn } = await import("../../lib/db");
  const { signInLimitKey } = await import("../../lib/auth/sign-in-limit");
  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await conn.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };

  const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
  const OWNER = id(0x51);
  const A = id(0x52);
  const B = id(0x53);
  const C = id(0x54);
  const ALERTED = id(0x55);
  const hashP = await bcrypt.hash(P, 4);
  await conn.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES
    (${OWNER}, ${OWNER_EMAIL}, ${hashP}, 'user', true),
    (${A}, 'limit-a@example.com', ${hashP}, 'user', true),
    (${B}, 'limit-b@example.com', ${hashP}, 'user', true),
    (${C}, 'limit-c@example.com', ${hashP}, 'user', true),
    (${ALERTED}, 'limit-alert@example.com', ${hashP}, 'user', true)`);

  let compares = 0;
  const comparedHashes: string[] = [];
  const alerts: { accountId: string; count: number; day: string }[] = [];
  const load = () => {
    // require, not import(): import() keeps its own module map, which a
    // require.cache purge does not reach.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const authz = require("../../lib/auth/credentials-authorize") as AuthorizeModule;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const depsMod = require("../../lib/auth/credentials-deps") as DepsModule;
    const real = depsMod.credentialsDeps;
    const deps: CredentialsAuthorizeDeps = {
      ...real,
      log: async () => {},
      compare: async (p, h) => {
        compares += 1;
        comparedHashes.push(h);
        return real.compare(p, h);
      },
      limit: {
        ...real.limit,
        alert: async (a) => {
          alerts.push(a);
        },
      },
    };
    return { authz, deps };
  };
  let { authz, deps } = load();
  const login = (email: string, password: string, ip: string, extra: Record<string, string> = {}, d = deps) =>
    authz.credentialsAuthorize({ email, password }, d, req(ip, extra));
  const isLimited = (e: unknown) => isSignInRateLimited(e);

  const KEYS = signInLimitKey(process.env)!;
  const times = async (kind: "ip" | "pair", key: string) => {
    const [r] = await rows(sql`SELECT value FROM app_settings WHERE key = ${`sign_in_limit:${kind}:${key}`}`);
    return r ? (JSON.parse(String(r.value)) as number[]) : [];
  };
  const ipCount = (ip: string) => times("ip", signInLimitKeys(KEYS, ip, { accountId: "x" }).ipKey);
  const pairCount = async (ip: string, subject: { accountId: string } | { site: "reception"; email: string }) =>
    (await times("pair", signInLimitKeys(KEYS, ip, subject).pairKey)).length;

  // ── Per IP: 20 failures, then the 21st refused with 0 compares ──────────
  {
    const IP = "192.0.2.10";
    compares = 0;
    for (let i = 0; i < 10; i++) assert.equal(await login("limit-a@example.com", `wrong-${i}`, IP), null);
    for (let i = 0; i < 10; i++) assert.equal(await login("limit-b@example.com", `wrong-${i}`, IP), null);
    assert.equal(compares, 20, "20 failures, one compare each");
    assert.equal((await ipCount(IP)).length, 20);
    // The 21st, on a third account (its pair is fresh) with the RIGHT password.
    await assert.rejects(login("limit-c@example.com", P, IP), isLimited, "the 21st from this IP: limited");
    await assert.rejects(login("nobody@example.com", P, IP), isLimited, "an unknown address from this IP: the same refusal");
    assert.equal(compares, 20, "the refused attempts ran 0 compares");
    assert.equal((await ipCount(IP)).length, 20, "a refused attempt is not counted");
    // C from another IP is unaffected.
    assert.deepEqual(await login("limit-c@example.com", P, "192.0.2.11"), { id: C, email: "limit-c@example.com" });
    console.log("ok: per IP: 20 failures → the 21st refused with 0 compares (known or unknown address)");
  }

  // ── Per pair: 10 failures, then the 11th refused (0 compares); the owner elsewhere signs in
  const STRANGER = "198.51.100.20";
  {
    compares = 0;
    for (let i = 0; i < 10; i++) assert.equal(await login(OWNER_EMAIL, `guess-${i}`, STRANGER), null);
    assert.equal(compares, 10);
    await assert.rejects(login(OWNER_EMAIL, P, STRANGER), isLimited, "the 11th guess on the pair: limited, even with the right password");
    assert.equal(compares, 10, "0 compares when limited");
    // The owner on ANOTHER IP still signs in while the stranger is limited.
    assert.deepEqual(await login(OWNER_EMAIL, P, "198.51.100.21"), { id: OWNER, email: OWNER_EMAIL });
    assert.equal(compares, 11);
    await assert.rejects(login(OWNER_EMAIL, P, STRANGER), isLimited, "the stranger is still limited");
    console.log("ok: per pair: 10 failures → the 11th refused with 0 compares; the owner on another IP signs in");
  }

  // ── A success does not count and resets nothing ───────────────────────
  {
    const IP = "198.51.100.22";
    for (let i = 0; i < 3; i++) await login(OWNER_EMAIL, `typo-${i}`, IP);
    assert.equal(await pairCount(IP, { accountId: OWNER }), 3);
    assert.deepEqual(await login(OWNER_EMAIL, P, IP), { id: OWNER, email: OWNER_EMAIL });
    assert.equal(await pairCount(IP, { accountId: OWNER }), 3, "the success is not counted, and its own earlier failures stay");
    assert.equal((await ipCount(IP)).length, 3, "nor on the IP");
    assert.equal(await pairCount(STRANGER, { accountId: OWNER }), 10, "the stranger's pair is not reset by the owner's success");
    assert.equal(await pairCount("198.51.100.21", { accountId: OWNER }), 0, "the owner's earlier success left nothing");
    console.log("ok: a success is not counted and resets no other counter");
  }

  // ── Unknown address vs wrong password: same answer, one compare each ──
  {
    const IP = "198.51.100.23";
    compares = 0;
    comparedHashes.length = 0;
    const unknown = await login("ghost@example.com", P, IP);
    const wrong = await login(OWNER_EMAIL, "wrong-pass", IP);
    assert.equal(unknown, null);
    assert.equal(wrong, null, "same response (null → Auth.js CredentialsSignin, code credentials)");
    assert.equal(compares, 2, "exactly one bcrypt compare each");
    assert.deepEqual(comparedHashes, [SIGN_IN_DUMMY_HASH, hashP], "the unknown address ran the dummy compare");
    console.log("ok: unknown address and wrong password: the same answer, one bcrypt compare each");
  }

  // ── Unknown-address pairs are limited the same way ──────────────────────
  {
    const IP = "198.51.100.24";
    const GHOST = "Ghost-2@Example.com";
    compares = 0;
    for (let i = 0; i < 10; i++) assert.equal(await login(GHOST, `x-${i}`, IP), null);
    assert.equal(compares, 10);
    await assert.rejects(login("ghost-2@example.com", "x", IP), isLimited, "the 11th on an unknown address (normalised): limited");
    assert.equal(compares, 10, "0 compares");
    assert.equal(await pairCount(IP, { site: "reception", email: "ghost-2@example.com" }), 10);
    assert.equal(await login("ghost-2@example.com", "x", "198.51.100.25"), null, "the same address from another IP still compares");
    assert.equal(compares, 11);
    console.log("ok: unknown-address pairs: 10 → the 11th refused with 0 compares");
  }

  // ── Unusual characters: an unknown address, on each site ────────────────
  {
    const answers: unknown[] = [];
    for (const [n, site] of (["reception", "vox"] as const).entries()) {
      const d: CredentialsAuthorizeDeps = { ...deps, site: async () => site };
      for (const [i, email] of ["own\0er@example.com", `${OWNER_EMAIL}\0`, "own\u0001er@example.com", "own\ud800er@example.com", "josé@example.com", "owner@localhost"].entries()) {
        const IP = `203.0.113.${10 * (n + 1) + i}`;
        compares = 0;
        comparedHashes.length = 0;
        answers.push(await login(email, P, IP, {}, d));
        assert.deepEqual([compares, comparedHashes], [1, [SIGN_IN_DUMMY_HASH]], `${site} ${i}: one compare, the dummy one`);
        assert.equal((await ipCount(IP)).length, 1, `${site} ${i}: counted on the IP`);
      }
      const IP = `203.0.113.${100 + n}`;
      compares = 0;
      for (let i = 0; i < 10; i++) assert.equal(await login("own\0er@example.com", `x-${i}`, IP, {}, d), null);
      await assert.rejects(login("own\0er@example.com", "x", IP, {}, d), isLimited, `${site}: the 11th, limited`);
      assert.equal(compares, 10);
    }
    assert.ok(answers.every((a) => a === null), "the answer of a wrong password");
    assert.deepEqual(await login(OWNER_EMAIL, P, "203.0.113.110"), { id: OWNER, email: OWNER_EMAIL }, "an ordinary sign-in is unchanged");
    console.log("ok: unusual characters in the address: the unknown-address answer, counted, on reception and vox");
  }

  // ── A concurrent burst cannot run more compares than the limit ─────────
  {
    const IP = "198.51.100.26";
    compares = 0;
    const out = await Promise.allSettled(Array.from({ length: 15 }, (_, i) => login("limit-b@example.com", `burst-${i}`, IP)));
    const limited = out.filter((r) => r.status === "rejected" && isLimited(r.reason)).length;
    const refused = out.filter((r) => r.status === "fulfilled" && r.value === null).length;
    assert.deepEqual([refused, limited, compares], [10, 5, 10], "15 parallel guesses: 10 compared, 5 limited");
    console.log("ok: a parallel burst of 15 guesses runs 10 compares (the slot is taken before the compare)");
  }

  // ── The client IP: relayed only with a valid relay pair ─────────────────
  {
    const EDGE = "198.51.100.30"; // what X-Real-IP shows for every relayed request
    const relay = (client: string) => ({ "x-tamara-site-host": "vox.example.com", "x-tamara-site-proxy-secret": "db-test-relay-secret", "x-tamara-client-ip": client });
    compares = 0;
    for (let i = 0; i < 10; i++) await login("limit-a@example.com", `r-${i}`, EDGE, relay("192.0.2.40"));
    await assert.rejects(login("limit-a@example.com", "r", EDGE, relay("192.0.2.40")), isLimited, "the relayed client's pair is limited");
    assert.equal(await login("limit-a@example.com", "r", EDGE, relay("192.0.2.41")), null, "another relayed client behind the same edge is not");
    assert.equal(compares, 11);
    assert.equal((await ipCount(EDGE)).length, 0, "nothing counted on the edge IP");
    // A forged client IP without the secret is ignored: counted on X-Real-IP.
    const forged = { "x-tamara-client-ip": "192.0.2.42" };
    assert.equal(await login("limit-b@example.com", "f", "198.51.100.31", forged), null);
    assert.equal((await ipCount("198.51.100.31")).length, 1, "a forged header counts on the direct IP");
    assert.equal((await ipCount("192.0.2.42")).length, 0);
    console.log("ok: the relayed client IP only with a valid relay pair; a forged one is ignored");
  }

  // ── The alert at 50 failures a day: once, account id + count only ──────
  {
    alerts.length = 0;
    let n = 0;
    for (let ip = 0; ip < 6; ip++) {
      for (let i = 0; i < 10; i++) {
        assert.equal(await login("limit-alert@example.com", `a-${ip}-${i}`, `192.0.2.${100 + ip}`), null);
        n++;
      }
    }
    assert.equal(n, 60);
    assert.equal(alerts.length, 1, "one alert for the day");
    assert.equal(alerts[0].accountId, ALERTED);
    assert.equal(alerts[0].count, 50);
    const payload = JSON.stringify(signInFailureAlert(alerts[0].accountId, alerts[0].count, alerts[0].day));
    for (const leak of ["@", "example.com", "192.0.2", "a-0-0"]) assert.ok(!payload.includes(leak), `no ${leak} in the alert`);
    // A new day (the counter's day aged): the count starts over.
    await conn.execute(sql`UPDATE app_settings SET value = '{"d":"2000-01-01","n":60}' WHERE key = ${`sign_in_limit:day:${ALERTED}`}`);
    await login("limit-alert@example.com", "next-day", "192.0.2.120");
    const [day] = await rows(sql`SELECT value FROM app_settings WHERE key = ${`sign_in_limit:day:${ALERTED}`}`);
    assert.equal((JSON.parse(String(day.value)) as { n: number }).n, 1, "a new day counts from 1");
    // No day counter for an unknown address.
    const dayRows = await rows(sql`SELECT key FROM app_settings WHERE starts_with(key, 'sign_in_limit:day:')`);
    const accounts = dayRows.map((r) => String(r.key).slice("sign_in_limit:day:".length)).sort();
    for (const a of accounts) assert.ok([OWNER, A, B, C, ALERTED].includes(a), `day counters are account ids only (${a})`);
    console.log("ok: the alert fires once at 50 failures a day (account id + count; no address, no IP)");
  }

  // ── "Restart": fresh modules + pool; the counts are still there ─────────
  {
    const before = authz;
    restart();
    ({ authz, deps } = load());
    assert.notEqual(authz, before, "a fresh module instance");
    compares = 0;
    await assert.rejects(login(OWNER_EMAIL, P, STRANGER), isLimited, "after a restart the stranger's pair is still limited");
    await assert.rejects(login("limit-c@example.com", P, "192.0.2.10"), isLimited, "and the IP still limited");
    assert.equal(compares, 0);
    console.log("ok: a restart keeps the counts (they live in the database)");
  }

  // ── Window expiry: age the stranger's rows by 15 min (database clock) ──
  {
    const k = signInLimitKeys(KEYS, STRANGER, { accountId: OWNER });
    for (const [kind, key] of [["ip", k.ipKey], ["pair", k.pairKey]] as const) {
      const aged = (await times(kind, key)).map((t) => t - SIGN_IN_LIMIT.windowMs - 1000);
      await conn.execute(sql`UPDATE app_settings SET value = ${JSON.stringify(aged)} WHERE key = ${`sign_in_limit:${kind}:${key}`}`);
    }
    compares = 0;
    assert.equal(await login(OWNER_EMAIL, "after-window", STRANGER), null, "past the window, a guess is compared again");
    assert.equal(compares, 1);
    assert.equal(await pairCount(STRANGER, { accountId: OWNER }), 1, "expired entries dropped, the new failure counted");
    console.log("ok: window expiry (aged rows): the pair is open again");
  }

  // ── Limiter down → refused, 0 compares ──────────────────────────────────
  {
    compares = 0;
    const down: CredentialsAuthorizeDeps = {
      ...deps,
      limit: {
        ...deps.limit,
        reserve: async () => {
          throw new Error("connection refused (simulated)");
        },
      },
    };
    await assert.rejects(login(OWNER_EMAIL, P, "198.51.100.40", {}, down), isLimited, "limiter down: refused, neutral");
    await assert.rejects(login("nobody@example.com", P, "198.51.100.40", {}, down), isLimited, "the same for an unknown address");
    const saved = process.env.AUTH_SECRET;
    delete process.env.AUTH_SECRET;
    await assert.rejects(login(OWNER_EMAIL, P, "198.51.100.40"), isLimited, "AUTH_SECRET unset: refused");
    process.env.AUTH_SECRET = saved;
    assert.equal(compares, 0, "no compare when the limiter cannot answer");
    console.log("ok: limiter down (or no key) → refused as limited, 0 compares");
  }

  // ── The stored rows: hashes, timestamps, counts only ───────────────────
  {
    const all = await rows(sql`SELECT key, value FROM app_settings WHERE starts_with(key, 'sign_in_limit:')`);
    assert.ok(all.length > 10);
    for (const r of all) {
      const key = String(r.key);
      const value = String(r.value);
      if (key.startsWith("sign_in_limit:day:")) {
        assert.match(key, /^sign_in_limit:day:[0-9a-f-]{36}$/);
        assert.match(value, /^\{"d": ?"\d{4}-\d{2}-\d{2}", ?"n": ?\d+\}$/);
      } else {
        assert.match(key, /^sign_in_limit:(ip|pair):[A-Za-z0-9_-]{43}$/, key);
        const v = JSON.parse(value) as unknown;
        assert.ok(Array.isArray(v) && v.every((t) => typeof t === "number"), "timestamps only");
      }
    }
    const everything = JSON.stringify(await rows(sql`SELECT key, value FROM app_settings`));
    for (const leak of ["@", "example", "192.0.2.", "198.51.100.", P, "wrong-", "guess-", "$2a$", "$2b$"]) {
      assert.ok(!everything.includes(leak), `no ${JSON.stringify(leak)} anywhere in app_settings`);
    }
    console.log("ok: the stored rows hold hashes, timestamps and counts only (no address, no IP, no password)");
  }
}

async function main() {
  await pure();
  if (!url) {
    console.log("SKIPPED sign-in-limit DB part (set SIGN_IN_LIMIT_DB_URL — see scripts/sign-in-limit-db.sh)");
    return;
  }
  await dbPart();
  console.log("sign-in-limit-db: all assertions passed");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

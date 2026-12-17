// The set-password current-password guess limit (lib/auth/current-password-guard.ts).
// Part 1 (always, in `npm test`): the guard with fakes: consume BEFORE compare,
// a refused or failing limiter never reaches the compare, the limiter key is
// the user id only.
// Part 2 (only with SET_PASSWORD_LIMIT_DB_URL, a THROWAWAY local Postgres; see
// scripts/set-password-limit-db.sh): the REAL route POST
// /api/dashboard/set-password with the REAL DB-backed limiter (session = test
// double, module hooks): 10 wrong guesses → 403, then a "restart" (every app
// module and the DB pool loaded afresh) and the 11th → 429 with no compare;
// the right password → still 429; window expiry by aging the stored ledger
// (the decision reads the database clock, no real wait); limiter down → 503
// with no compare; the stored row holds user ids and timestamps only.
// Mock data only (example.com).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import path from "node:path";

import {
  checkCurrentPassword,
  SET_PASSWORD_GUESS_BUCKET,
  SET_PASSWORD_GUESS_RULE,
  type CurrentPasswordGuardDeps,
} from "../../lib/auth/current-password-guard";

const USER = "00000000-0000-4000-8000-0000000000c1";
const SECRET = "the-current-pass-1";

// ── Part 1: the guard with fakes ──────────────────────────────────────────
async function pure() {
  const calls: string[] = [];
  const seen: unknown[] = [];
  const fake = (slot: "ok" | "limited" | "throw", match = true): CurrentPasswordGuardDeps => ({
    consume: async (args) => {
      calls.push("consume");
      seen.push(args);
      if (slot === "throw") throw new Error("db down");
      return slot === "ok" ? { ok: true } : { ok: false, scope: "account", retryAfterSec: 42 };
    },
    compare: async () => {
      calls.push("compare");
      return match;
    },
  });

  calls.length = 0;
  assert.deepEqual(await checkCurrentPassword(USER, SECRET, "$2a$04$hash", fake("ok", true)), { ok: true });
  assert.deepEqual(calls, ["consume", "compare"], "the slot is taken before the compare");

  calls.length = 0;
  assert.deepEqual(await checkCurrentPassword(USER, "wrong", "$2a$04$hash", fake("ok", false)), { ok: false, reason: "invalid" });
  assert.deepEqual(calls, ["consume", "compare"]);

  calls.length = 0;
  assert.deepEqual(await checkCurrentPassword(USER, SECRET, "$2a$04$hash", fake("limited")), {
    ok: false,
    reason: "limited",
    retryAfterSec: 42,
  });
  assert.deepEqual(calls, ["consume"], "over the limit: no compare, even with the right password");

  calls.length = 0;
  assert.deepEqual(await checkCurrentPassword(USER, SECRET, "$2a$04$hash", fake("throw")), { ok: false, reason: "unavailable" });
  assert.deepEqual(calls, ["consume"], "limiter down: fail closed, no compare");

  const throwingCompare: CurrentPasswordGuardDeps = {
    consume: async () => ({ ok: true }),
    compare: async () => {
      throw new Error("malformed hash");
    },
  };
  assert.deepEqual(await checkCurrentPassword(USER, SECRET, "not-a-hash", throwingCompare), { ok: false, reason: "invalid" });

  for (const a of seen) {
    assert.deepEqual(a, { bucket: SET_PASSWORD_GUESS_BUCKET, accountId: USER, ...SET_PASSWORD_GUESS_RULE }, "key = user id only");
    assert.ok(!JSON.stringify(a).includes(SECRET) && !JSON.stringify(a).includes("$2a$"), "no password, no hash in the limiter args");
  }
  assert.deepEqual(
    { windowMs: SET_PASSWORD_GUESS_RULE.windowMs, perAccount: SET_PASSWORD_GUESS_RULE.perAccount },
    { windowMs: 15 * 60_000, perAccount: 10 },
    "the same limit as before: 10 per 15 min per account",
  );
  console.log("ok: set-password guard (fakes): consume before compare; limited / down → no compare; key = user id");
}

// ── Part 2: the real route on a real Postgres ─────────────────────────────
const url = process.env.SET_PASSWORD_LIMIT_DB_URL;

type RouteModule = typeof import("../../app/api/dashboard/set-password/route");
type DepsModule = typeof import("../../lib/auth/current-password-guard-deps");

// A "restart": drop every app module (route, guard, limiter, lib/db and its
// connection pool) from the module cache and load them again. Whatever lived
// in process memory is gone; only the database remains.
const ROOT = path.resolve(__dirname, "../..");
function restart() {
  for (const k of Object.keys(require.cache)) {
    if (k.startsWith(ROOT) && !k.includes(`${path.sep}node_modules${path.sep}`)) delete require.cache[k];
  }
}

async function db() {
  const host = new URL(url!).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
  if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
    throw new Error("refusing to run with provider env set");
  }
  if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) {
    throw new Error("module hooks missing: run through scripts/set-password-limit-db.sh");
  }
  process.env.DATABASE_URL = url;
  // VP 17/12: one trial per e-mail fails CLOSED without TRIAL_EMAIL_KEY (a
  // verified account's trial is DEFERRED). A run-time key keeps this suite's
  // sign-ups on today's fresh trial (no trial_history row exists here).
  // Random, never printed.
  process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");
  process.env.AUTH_SECRET = "db-test-secret-not-a-real-one";

  const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
  const bcrypt = (await import("bcryptjs")).default;
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db: conn } = await import("../../lib/db");

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await conn.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  const LEDGER_KEY = `rate_limit:${SET_PASSWORD_GUESS_BUCKET}`;
  const ledgerRaw = async () => {
    const [r] = await rows(sql`SELECT value FROM app_settings WHERE key = ${LEDGER_KEY}`);
    return r ? String(r.value) : "{}";
  };
  const ledger = async () => JSON.parse(await ledgerRaw()) as Record<string, number[]>;
  const hashOf = async (uid: string) => String((await rows(sql`SELECT password_hash FROM users WHERE id = ${uid}`))[0].password_hash);

  const A = "00000000-0000-4000-8000-0000000000c2";
  const B = "00000000-0000-4000-8000-0000000000c3";
  const GOOGLE = "00000000-0000-4000-8000-0000000000c4";
  const DOWN = "00000000-0000-4000-8000-0000000000c5";
  const P = "account-a-pass-123";
  const NEW = "account-a-next-456";
  const hashP = await bcrypt.hash(P, 4);
  await conn.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES
    (${A}, 'limit-a@example.com', ${hashP}, 'user', true),
    (${B}, 'limit-b@example.com', ${hashP}, 'user', true),
    (${GOOGLE}, 'limit-google@example.com', '', 'user', true),
    (${DOWN}, 'limit-down@example.com', ${hashP}, 'user', true)`);

  // Loads the route + its deps (fresh after restart()) and wraps the compare.
  let compares = 0;
  const load = async () => {
    // require, not import(): import() keeps its own module map, which a
    // require.cache purge does not reach.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const route = require("../../app/api/dashboard/set-password/route") as RouteModule;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const deps = require("../../lib/auth/current-password-guard-deps") as DepsModule;
    const realCompare = deps.currentPasswordGuardDeps.compare;
    deps.currentPasswordGuardDeps.compare = async (p, h) => {
      compares += 1;
      return realCompare(p, h);
    };
    return { route, deps: deps.currentPasswordGuardDeps };
  };
  const post = async (route: RouteModule, uid: string, body: unknown) => {
    g.__campgateSession = { user: { id: uid } };
    const req = new NextRequest("http://localhost/api/dashboard/set-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const res = (await route.POST(req))!;
    return { status: res.status, json: (await res.json()) as Record<string, unknown>, retryAfter: res.headers.get("retry-after") };
  };

  // ── 10 wrong guesses → 403 each, one compare each, one ledger entry each
  let { route } = await load();
  for (let i = 0; i < 10; i++) {
    const r = await post(route, A, { password: NEW, currentPassword: `wrong-guess-${i}` });
    assert.deepEqual([r.status, r.json], [403, { error: "current_password_invalid" }], `guess ${i + 1}`);
  }
  assert.equal(compares, 10, "each of the 10 guesses was compared");
  assert.equal((await ledger())[A]?.length, 10, "10 attempts recorded for A");
  // A missing current password consumes nothing (refused before the limiter).
  assert.deepEqual((await post(route, A, { password: NEW })).json, { error: "current_password_required" });
  assert.equal((await ledger())[A].length, 10, "a missing current password is not counted");

  // ── "restart": fresh modules, fresh pool. The 11th guess → 429, no compare
  const before = route;
  restart();
  ({ route } = await load());
  assert.notEqual(route, before, "a fresh route module instance");
  compares = 0;
  let r = await post(route, A, { password: NEW, currentPassword: "wrong-guess-11" });
  assert.deepEqual([r.status, r.json], [429, { error: "too_many_attempts" }], "the 11th guess, after a restart");
  assert.ok(Number(r.retryAfter) >= 1 && Number(r.retryAfter) <= 900, `Retry-After ${r.retryAfter}`);
  assert.equal(compares, 0, "429 without a bcrypt compare");
  // The right password while over the limit → still 429, still no compare.
  r = await post(route, A, { password: NEW, currentPassword: P });
  assert.deepEqual([r.status, r.json], [429, { error: "too_many_attempts" }], "the limit holds for the right password");
  assert.equal(compares, 0, "no compare for the right password either");
  assert.equal(await hashOf(A), hashP, "nothing written while limited");
  // Another account is not affected.
  r = await post(route, B, { password: NEW, currentPassword: "b-wrong-guess" });
  assert.equal(r.status, 403, "B guesses on its own count");
  assert.equal(compares, 1);
  // An account without a password (Google) is asked for no current one and consumes nothing.
  r = await post(route, GOOGLE, { password: NEW });
  assert.equal(r.status, 200, "no password: set without current");
  assert.equal((await ledger())[GOOGLE], undefined, "nothing counted for a no-password account");
  console.log("ok: 10 wrong → 403; after a restart the 11th → 429 with no compare; right password still 429; B and Google unaffected");

  // ── The stored ledger: user ids and timestamps only ─────────────────────
  {
    const raw = await ledgerRaw();
    const l = JSON.parse(raw) as Record<string, unknown>;
    assert.deepEqual(Object.keys(l).sort(), [A, B].sort(), "keys are the user ids, nothing else");
    for (const v of Object.values(l)) {
      assert.ok(Array.isArray(v) && v.every((t) => typeof t === "number"), "values are epoch-ms timestamps");
    }
    for (const leak of [P, NEW, "wrong-guess", "b-wrong-guess", hashP, "$2a$", "$2b$", "example.com"]) {
      assert.ok(!raw.includes(leak), `no ${JSON.stringify(leak)} in the ledger`);
    }
    // Nowhere else in app_settings either.
    for (const row of await rows(sql`SELECT key, value FROM app_settings`)) {
      const t = `${row.key} ${row.value}`;
      for (const leak of [P, NEW, "wrong-guess", hashP]) assert.ok(!t.includes(leak), `no ${leak} in app_settings ${row.key}`);
    }
    console.log("ok: the stored ledger holds user ids and timestamps only (no password, no hash, no address)");
  }

  // ── Window expiry: age A's attempts by 15 min (database clock), no wait ─
  {
    const l = await ledger();
    const aged = Object.fromEntries(Object.entries(l).map(([k, ts]) => [k, ts.map((t) => t - SET_PASSWORD_GUESS_RULE.windowMs - 1000)]));
    await conn.execute(sql`UPDATE app_settings SET value = ${JSON.stringify(aged)} WHERE key = ${LEDGER_KEY}`);
    compares = 0;
    r = await post(route, A, { password: NEW, currentPassword: P });
    assert.equal(r.status, 200, `after the window, the right password passes (${JSON.stringify(r.json)})`);
    assert.equal(compares, 1, "compared once");
    assert.notEqual(await hashOf(A), hashP, "the password changed");
    assert.ok(await bcrypt.compare(NEW, await hashOf(A)));
    assert.deepEqual((await ledger())[A]?.length, 1, "expired entries dropped, the new attempt recorded");
    console.log("ok: window expiry (aged ledger): the right password passes again");
  }

  // ── Limiter down → 503, no compare, nothing written ─────────────────────
  {
    restart();
    const loaded = await load();
    route = loaded.route;
    loaded.deps.consume = async () => {
      throw new Error("connection refused (simulated)");
    };
    compares = 0;
    r = await post(route, DOWN, { password: NEW, currentPassword: P });
    assert.deepEqual([r.status, r.json], [503, { error: "unavailable" }], "fail closed");
    assert.equal(compares, 0, "no compare when the limiter cannot answer");
    assert.equal(await hashOf(DOWN), hashP, "nothing written");
    assert.equal((await ledger())[DOWN], undefined, "nothing recorded");
    // (The limiter's failure is injected: the route reads the user from the
    // same database first, so a dead database fails before the limiter.)
    console.log("ok: limiter down → 503 { error: \"unavailable\" }, no compare, nothing written");
  }
}

async function main() {
  await pure();
  if (!url) {
    console.log("SKIPPED set-password-limit DB part (set SET_PASSWORD_LIMIT_DB_URL — see scripts/set-password-limit-db.sh)");
    return;
  }
  await db();
  console.log("set-password-limit-db: all assertions passed");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

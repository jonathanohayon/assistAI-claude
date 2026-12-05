// POST /api/auth/set-password (the sign-up's password step):
// lib/verification-limits/set-password.ts with fake deps; in-memory limiter
// on the real decision. The real transaction (verify + password + seed
// reset + trial clock + alert) and the real session cookie are in
// scripts/tests/neutral-signup-db.test.ts. Mock data only.
// Run with:  npx tsx scripts/tests/set-password-step.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { voxHref } from "../../components/vox/routes";
import { MIN_PASSWORD_LENGTH } from "../../lib/auth/password-rules";
import { LEADS_ONBOARDING_NEXT } from "../../lib/onboarding-site";
import { decideRateLimit, type RateLimitLedger } from "../../lib/rate-limit-db-core";
import type { Site } from "../../lib/sites";
import { SET_PASSWORD_PER_IP_PER_HOUR, VERIFICATION_ERRORS } from "../../lib/verification-limits/policy";
import { handleSetPassword, signupNextPath, type SetPasswordDeps } from "../../lib/verification-limits/set-password";

const GOOD_SETUP = "S".repeat(43);

function world(site: Site = "reception", locale = "fr") {
  const ledgers = new Map<string, RateLimitLedger>();
  const calls = { activate: [] as unknown[], timeZones: [] as unknown[], sessions: [] as string[], hashes: 0 };
  const deps: SetPasswordDeps = {
    consume: async ({ bucket, accountId, windowMs, perAccount, global }) => {
      const { result, next } = decideRateLimit(ledgers.get(bucket) ?? {}, accountId, 1_000_000, { windowMs, perAccount, global });
      ledgers.set(bucket, next);
      return result;
    },
    site: async () => site,
    hashPassword: async (p) => (calls.hashes++, `hash:${p}`),
    activate: async (setup, s, hash, timeZone) => {
      calls.activate.push([setup, s, hash]);
      calls.timeZones.push(timeZone);
      return setup === GOOD_SETUP ? { id: "u-1", locale } : null;
    },
    startSession: async (id) => (calls.sessions.push(id), true),
    log: async () => {},
  };
  return { deps, calls };
}
const call = (w: ReturnType<typeof world>, body: unknown, ip = "203.0.113.7") =>
  handleSetPassword({ body, headers: new Headers({ "x-real-ip": ip }) }, w.deps);

async function main() {
  // ── Success: next per site, a session for the activated account ─────────
  for (const [site, locale, next] of [
    ["reception", "he", "/onboarding"],
    ["vox", "fr", voxHref("fr", "agents")],
    ["vox", "en", voxHref("en", "agents")],
    ["vox", "he", voxHref("fr", "agents")],
    ["leads", "fr", LEADS_ONBOARDING_NEXT],
  ] as const) {
    const w = world(site, locale);
    const r = await call(w, { setup: GOOD_SETUP, password: "mock-new-pass-1" });
    assert.deepEqual([r.status, r.body], [200, { ok: true, next }], `${site}/${locale}`);
    assert.match(next, /^\/[^/\\]/, "a same-origin path");
    assert.deepEqual(w.calls.activate, [[GOOD_SETUP, site, "hash:mock-new-pass-1"]], "the request's site, never the body's");
    assert.deepEqual(w.calls.sessions, ["u-1"]);
    assert.equal(signupNextPath(site, locale), next);
  }
  // F4: the body's raw timeZone reaches activate as is (the vox-only store
  // and the invalid → NULL rule are in activateWithSetup, DB-tested in
  // display-timezone-db); an invalid one never refuses the step.
  for (const timeZone of ["America/New_York", "Mars/Base", 7, undefined]) {
    const w = world("vox", "fr");
    const r = await call(w, { setup: GOOD_SETUP, password: "mock-new-pass-1", timeZone });
    assert.equal(r.status, 200, String(timeZone));
    assert.deepEqual(w.calls.timeZones, [timeZone]);
  }
  // A body carrying a site changes nothing.
  {
    const w = world("vox", "en");
    await call(w, { setup: GOOD_SETUP, password: "mock-new-pass-1", site: "reception" });
    assert.equal((w.calls.activate[0] as unknown[])[1], "vox");
  }
  // The session could not start: still verified → 200 with next.
  {
    const w = world();
    w.deps.startSession = async () => {
      throw new Error("auth down");
    };
    assert.deepEqual((await call(w, { setup: GOOD_SETUP, password: "mock-new-pass-1" })).body, { ok: true, next: "/onboarding" });
  }
  console.log("ok success: { ok, next } (reception /onboarding, vox agents per locale, leads its page), a session");

  // ── too_short (before any setup is touched) ─────────────────────────────
  for (const password of [undefined, "", "x".repeat(MIN_PASSWORD_LENGTH - 1)]) {
    const w = world();
    const r = await call(w, { setup: GOOD_SETUP, password });
    assert.deepEqual([r.status, r.body], [400, { ok: false, error: "too_short" }], String(password));
    assert.equal(w.calls.activate.length + w.calls.sessions.length, 0, "nothing consumed");
  }
  console.log("ok too_short");

  // ── invalid_setup: one generic answer, no session ───────────────────────
  {
    const seen = new Set<string>();
    for (const setup of [undefined, "", "short", "T".repeat(43), 42, null]) {
      const w = world();
      const r = await call(w, { setup, password: "mock-new-pass-1" });
      seen.add(JSON.stringify([r.status, r.body]));
      assert.deepEqual(w.calls.sessions, []);
    }
    assert.deepEqual([...seen], [JSON.stringify([400, { ok: false, error: "invalid_setup" }])]);
    console.log("ok invalid_setup: malformed / unknown (used, expired, other site: the DB suite) → one answer, no session");
  }

  // ── 429 per IP; limiter down fails closed ───────────────────────────────
  {
    const w = world();
    for (let i = 0; i < SET_PASSWORD_PER_IP_PER_HOUR; i++) assert.equal((await call(w, { setup: "x", password: "mock-new-pass-1" }, "198.51.100.1")).status, 400);
    const r = await call(w, { setup: GOOD_SETUP, password: "mock-new-pass-1" }, "198.51.100.1");
    assert.deepEqual([r.status, r.body], [429, { ok: false, error: "rate_limited" }]);
    assert.ok((r.retryAfterSec ?? 0) > 0);
    assert.equal((await call(w, { setup: GOOD_SETUP, password: "mock-new-pass-1" }, "198.51.100.2")).status, 200, "another IP");
    const d = world();
    d.deps.consume = async () => {
      throw new Error("db down");
    };
    const down = await call(d, { setup: GOOD_SETUP, password: "mock-new-pass-1" });
    assert.deepEqual([down.status, down.body], [429, { ok: false, error: "rate_limited" }]);
    assert.equal(d.calls.activate.length, 0, "fail closed: nothing activated");
    console.log("ok 429 per IP; limiter down → 429, nothing written");
  }

  // ── Wiring ──────────────────────────────────────────────────────────────
  const src = readFileSync("lib/verification-limits/set-password.ts", "utf8");
  for (const m of src.matchAll(/fail\("([a-z_]+)"/g)) assert.ok((VERIFICATION_ERRORS as readonly string[]).includes(m[1]), m[1]);
  const route = readFileSync("app/api/auth/set-password/route.ts", "utf8");
  assert.match(route, /handleSetPassword\(\{ body, headers: req\.headers \}, setPasswordDeps\)/);
  const verify = readFileSync("lib/verification-limits/verify.ts", "utf8");
  assert.doesNotMatch(verify.replace(/\/\/.*$/gm, ""), /startSession|signIn/, "verify-code never signs in");
  console.log("set-password-step: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

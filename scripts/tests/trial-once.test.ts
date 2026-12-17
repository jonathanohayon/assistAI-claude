// ONE TRIAL PER VERIFIED E-MAIL, the pure parts (no database):
//   1. the normalisation (lib/trial-email.ts);
//   2. the keyed hash + the key's fingerprint (lib/trial-history.ts);
//   3. the fail mode (VP 17/12, fail CLOSED): a missing / short key → the
//      lookup answers { unknown: "key_missing" } without touching the
//      database; a lookup error → { unknown: "lookup_failed" }; the lookup
//      itself raises no alert (the caller's deferred alert does:
//      scripts/tests/trial-deferred.test.ts); a write error still alerts.
// The DB behaviour is scripts/tests/trial-once-db.test.ts. The key is random,
// generated at run time; mock addresses only (example.com).
// Run with:  npx tsx scripts/tests/trial-once.test.ts

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import { normaliseTrialEmail } from "../../lib/trial-email";
import {
  hadTrial,
  isReturningTrialEmail,
  recordTrialHistory,
  TRIAL_EMAIL_KEY_ENV,
  TRIAL_EMAIL_KEY_MIN_BYTES,
  TRIAL_ONCE_ALERT_KEYS,
  trialEmailHash,
  trialEmailKey,
  trialEmailKeyFingerprint,
  trialHistoryDeps,
  trialOnceSite,
} from "../../lib/trial-history";

// ── 1. Normalisation ──────────────────────────────────────────────────────
const n = normaliseTrialEmail;
assert.equal(n("  Ana.Lee@Example.COM "), "ana.lee@example.com", "trim + lower-case; a non-Gmail dot is kept");
assert.equal(n("ana+trial@example.com"), "ana@example.com", "a +tag is dropped on any domain");
assert.equal(n("ana+a+b@example.org"), "ana@example.org", "everything from the first + is dropped");
assert.equal(n("a.n.a@gmail.com"), "ana@gmail.com", "Gmail: dots removed");
assert.equal(n("A.N.A+x@GoogleMail.com"), "ana@gmail.com", "googlemail.com → gmail.com, dots and tag removed");
assert.equal(n("a.n.a@mail.gmail.com.example.com"), "a.n.a@mail.gmail.com.example.com", "only the exact Gmail domains lose their dots");
assert.equal(n("ana@sub.example.com"), "ana@sub.example.com");
assert.equal(n("no-at-sign"), "no-at-sign", "no @: trimmed + lower-cased only");
assert.equal(n("+tag@example.com"), "+tag@example.com", "a tag-only local part is kept as typed");
assert.equal(n("weird@"), "weird@");
console.log("ok: normalisation (trim, lower-case, +tag on every domain, Gmail dots + googlemail)");

// ── 2. Key, hash, fingerprint ─────────────────────────────────────────────
const K = randomBytes(32).toString("hex"); // 64 bytes of utf8: a run-time key
const K2 = randomBytes(32).toString("hex");
const env = { [TRIAL_EMAIL_KEY_ENV]: K };
const key = trialEmailKey(env)!;
assert.ok(key, "a 64-char key is accepted");
assert.equal(trialEmailKey({}), null, "unset → null");
assert.equal(trialEmailKey({ [TRIAL_EMAIL_KEY_ENV]: "" }), null, "empty → null");
assert.equal(trialEmailKey({ [TRIAL_EMAIL_KEY_ENV]: "x".repeat(TRIAL_EMAIL_KEY_MIN_BYTES - 1) }), null, "31 bytes → null (too short)");
assert.ok(trialEmailKey({ [TRIAL_EMAIL_KEY_ENV]: "x".repeat(TRIAL_EMAIL_KEY_MIN_BYTES) }), "32 bytes → accepted");

const h = trialEmailHash(key, "ana@example.com");
assert.match(h, /^[0-9a-f]{64}$/, "hex SHA-256");
assert.equal(trialEmailHash(key, " ANA+promo@Example.com"), h, "variants of one inbox → one hash");
assert.equal(trialEmailHash(key, "a.n.a@googlemail.com"), trialEmailHash(key, "ana@gmail.com"), "Gmail variants → one hash");
assert.notEqual(trialEmailHash(key, "bob@example.com"), h, "another address → another hash");
assert.notEqual(trialEmailHash(trialEmailKey({ [TRIAL_EMAIL_KEY_ENV]: K2 })!, "ana@example.com"), h, "another key → another hash");
assert.ok(!h.includes("ana") && !h.includes("example"), "the hash carries no readable part of the address");

const fp = trialEmailKeyFingerprint(key);
assert.match(fp, /^[0-9a-f]{8}$/, "8 hex chars");
assert.equal(trialEmailKeyFingerprint(trialEmailKey(env)!), fp, "stable for one key");
assert.notEqual(trialEmailKeyFingerprint(trialEmailKey({ [TRIAL_EMAIL_KEY_ENV]: K2 })!), fp, "differs for another key");
assert.ok(!K.includes(fp), "the fingerprint is not a slice of the key");
console.log("ok: key (≥ 32 bytes), keyed hash (variants match, other address / key differ), fingerprint (8 hex)");

// ── Sites and "had a trial" ───────────────────────────────────────────────
assert.equal(trialOnceSite("reception"), true);
assert.equal(trialOnceSite("vox"), true);
assert.equal(trialOnceSite("leads"), false, "leads' one trial is its sales trial: not remembered here");
assert.equal(trialOnceSite("nope"), false);
assert.equal(hadTrial({ emailVerified: true, role: "user", site: "vox", trialDeferredAt: null }), true);
assert.equal(hadTrial({ emailVerified: false, role: "user", site: "vox", trialDeferredAt: null }), false, "unverified: its life never started");
assert.equal(hadTrial({ emailVerified: true, role: "admin", site: "reception", trialDeferredAt: null }), false, "admin: internal");
assert.equal(hadTrial({ emailVerified: true, role: null, site: "leads", trialDeferredAt: null }), false);
assert.equal(hadTrial({ emailVerified: true, role: "user", site: "vox", trialDeferredAt: new Date() }), false, "deferred: its trial never started");
console.log("ok: trial-once sites (reception, vox) and hadTrial");

// ── 3. The fail mode ──────────────────────────────────────────────────────
async function failMode() {
  const alerts: Array<{ key: string; dedupMs: number; severity: string; subject: string; body: string }> = [];
  trialHistoryDeps.alert = async (a) => {
    alerts.push(a);
    return true;
  };
  const runner = {
    transaction: async () => {
      throw new Error("the database must not be asked without a key");
    },
  } as unknown as Parameters<typeof isReturningTrialEmail>[0];
  assert.deepEqual(await isReturningTrialEmail(runner, "ana@example.com", "vox", {}), { unknown: "key_missing" }, "no key → unknown (never a fresh trial)");
  assert.deepEqual(await isReturningTrialEmail(runner, "ana@example.com", "reception", { [TRIAL_EMAIL_KEY_ENV]: "short" }), { unknown: "key_missing" }, "short key → unknown");
  // A lookup error → unknown lookup_failed.
  assert.deepEqual(await isReturningTrialEmail(runner, "ana@example.com", "vox", env), { unknown: "lookup_failed" }, "a DB error → unknown");
  assert.equal(alerts.length, 0, "the lookup raises no alert itself (the caller's deferred alert does)");
  // leads is never asked.
  assert.equal(await isReturningTrialEmail(runner, "ana@example.com", "leads", env), "fresh");
  assert.equal(alerts.length, 0);
  // A write whose users read fails (no DATABASE_URL here) → never throws, alerts.
  const saved = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  assert.equal(await recordTrialHistory("00000000-0000-4000-8000-000000000001", "deletion", env), "failed", "a failing write never throws");
  if (saved !== undefined) process.env.DATABASE_URL = saved;
  assert.deepEqual(alerts.map((a) => a.key), [TRIAL_ONCE_ALERT_KEYS.unavailable]);
  assert.equal(alerts[0].dedupMs, 24 * 3600_000, "a day");
  assert.ok(!`${alerts[0].subject}${alerts[0].body}`.includes(K), "the key never appears in an alert");
  console.log("ok: fail mode = closed; missing / short key → unknown key_missing (no DB), a lookup error → unknown lookup_failed, a write error → failed + a daily critical alert");
}

// ── The call gate's count: with trial_restarted_at NULL, the SQL is main's ──
async function callGateSql() {
  // No connection is made: only the query text is built (postgres-js is lazy).
  process.env.DATABASE_URL = "postgres://mock@127.0.0.1:1/mock";
  const { db } = await import("../../lib/db");
  const { calls } = await import("../../lib/db/schema");
  const { eq, sql } = await import("drizzle-orm");
  const { signupTrialSecondsQuery } = await import("../../lib/agent/session-config/trial-gate");
  const { trialReusedFrom } = await import("../../lib/trial-history");
  const id = "00000000-0000-4000-8000-000000000001";
  // main's query, verbatim (trial-gate.ts before this change).
  const mainQuery = db
    .select({ seconds: sql<number>`coalesce(sum(${calls.durationSeconds}), 0)::int` })
    .from(calls)
    .where(eq(calls.userId, id));
  assert.deepEqual(signupTrialSecondsQuery({ id, trialRestartedAt: null }).toSQL(), mainQuery.toSQL(), "NULL: byte-identical SQL and params");
  const at = new Date("2026-12-01T10:00:00Z");
  const windowed = signupTrialSecondsQuery({ id, trialRestartedAt: at }).toSQL();
  assert.match(windowed.sql, /"calls"\."user_id" = \$1 and "calls"\."created_at" > \$2/, "set: the calls after it");
  assert.equal(windowed.params.length, 2);
  // trialReused, pure (the users row; no events read).
  const P = "trial_paused";
  const t1 = new Date("2026-12-01T10:00:00Z");
  const t2 = new Date("2026-12-02T10:00:00Z");
  assert.equal(trialReusedFrom({ subscriptionStatus: P, trialReusedAt: t1, trialRestartedAt: null }), true);
  assert.equal(trialReusedFrom({ subscriptionStatus: P, trialReusedAt: null, trialRestartedAt: null }), false, "a normal ended trial");
  assert.equal(trialReusedFrom({ subscriptionStatus: P, trialReusedAt: t1, trialRestartedAt: t2 }), false, "a fresh trial since");
  assert.equal(trialReusedFrom({ subscriptionStatus: "trialing", trialReusedAt: t1, trialRestartedAt: t2 }), false);
  assert.equal(trialReusedFrom({ subscriptionStatus: P, trialReusedAt: t2, trialRestartedAt: t1 }), true, "an older restart does not clear it");
  console.log("ok: the call gate's count SQL is main's when trial_restarted_at is NULL, windowed when set; trialReusedFrom");
}

failMode().then(callGateSql).catch((e) => {
  console.error(e);
  process.exit(1);
});

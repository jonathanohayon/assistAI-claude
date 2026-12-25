// ONE TRIAL PER VERIFIED E-MAIL FAILS CLOSED (VP 17/12, « the cheaper
// option »), behavioural, NO database and NO network:
//   1. the tri-state lookup (isReturningTrialEmail): key missing / short →
//      unknown key_missing (the database never asked); a throwing lookup →
//      unknown lookup_failed; a hit → returning; a miss → fresh;
//   2. the verification (lib/auth/signup-setup.ts verifyAccountInTx, over a
//      FAKE transaction that records every write) per answer: fresh and
//      returning unchanged; unknown → trial_paused, trial_ends_at = now, the
//      deferred marker (trial_deferred_at / _cause), NO trial_reused_at, the
//      per-product trials ended, ONE `trial_deferred` event { cause }, NO
//      `trial_reused` event; the call gate refuses it (trialExhaustionCause
//      "paused" on the written row);
//   3. the alerts after the commit (alertActivated, both seams recorded): the
//      founder's subject says « trial deferred (<cause>) », never « returning
//      e-mail »; the admin alert key is per UTC day (key_missing) / per UTC
//      hour (lookup_failed); no address in any alert;
//   4. provisionTenant's decision is the SAME function (signupTrialStart):
//      its three answers, and the subject helper;
//   5. the admin's fresh trial (grantFreshTrial over a fake transaction)
//      clears the marker in its one UPDATE;
//   6. deletion (recordTrialHistory over a fake runner): a deferred account
//      records NO trial_history row; the control (not deferred) does.
// The network is stubbed BEFORE any project module is imported; any fetch /
// socket / DNS attempt is recorded and fails the test. Mock data only
// (example.com). The key is random, generated at run time, never printed.
// Run with:  npx tsx scripts/tests/trial-deferred.test.ts

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import dns from "node:dns";
import net from "node:net";

// ── The network, stubbed FIRST ───────────────────────────────────────────
const networkAttempts: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  networkAttempts.push(`fetch ${u}`);
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;
net.Socket.prototype.connect = function () {
  networkAttempts.push("socket connect");
  throw new Error("test: no network (socket)");
} as typeof net.Socket.prototype.connect;
(dns as { lookup: unknown }).lookup = (host: string) => {
  networkAttempts.push(`dns ${host}`);
  throw new Error("test: no DNS");
};
(dns.promises as { lookup: unknown }).lookup = async (host: string) => {
  networkAttempts.push(`dns ${host}`);
  throw new Error("test: no DNS");
};
// No database: any accidental db use throws "DATABASE_URL is not set" before a socket.
delete process.env.DATABASE_URL;

const UID = "00000000-0000-4000-8000-0000000000d1";
const EMAIL = "ana@example.com";
const K = randomBytes(32).toString("hex");
const DAY = 24 * 3600_000;
const HOUR = 3600_000;

type Rec = { op: string; table?: unknown; value?: Record<string, unknown> };

async function main() {
  // Presence control: the stubs do record an attempt (then the log is reset).
  await fetch("http://stub-check.example.com/").catch(() => {});
  try {
    new net.Socket().connect(1, "127.0.0.1");
  } catch {
    // recorded
  }
  assert.deepEqual(networkAttempts, ["fetch http://stub-check.example.com/", "socket connect"], "the network stubs record");
  networkAttempts.length = 0;

  const th = await import("../../lib/trial-history");
  const { verifyAccountInTx, alertActivated } = await import("../../lib/auth/signup-setup");
  const { newTrialSignupSubject, signupAlertDeps } = await import("../../lib/auth/provision-tenant");
  const { grantFreshTrial } = await import("../../lib/trial-override");
  const { trialExhaustionCause, signupTrialGateApplies, TRIAL_PAUSED_STATUS } = await import("../../lib/trial");
  const { accountProductTrials, events, users } = await import("../../lib/db/schema");
  const env = { [th.TRIAL_EMAIL_KEY_ENV]: K };

  /** A fake transaction: the account row, the history lookup's answer, and every write recorded. */
  const fakeTx = (lookup: "miss" | "hit" | "throw") => {
    const recs: Rec[] = [];
    let lookups = 0;
    const tx = {
      execute: async () => [{ id: UID, email: EMAIL, locale: "fr", door: null, in_use: false }],
      transaction: async (cb: (sp: unknown) => Promise<unknown>) => {
        lookups++;
        return cb({
          execute: async () => {
            if (lookup === "throw") throw new Error("mock lookup failure");
            return lookup === "hit" ? [{ "?column?": 1 }] : [];
          },
        });
      },
      update: (table: unknown) => ({ set: (value: Record<string, unknown>) => ({ where: async () => void recs.push({ op: "update", table, value }) }) }),
      delete: (table: unknown) => ({ where: async () => void recs.push({ op: "delete", table }) }),
      insert: (table: unknown) => ({ values: async (value: Record<string, unknown>) => void recs.push({ op: "insert", table, value }) }),
    };
    return { tx: tx as unknown as Parameters<typeof verifyAccountInTx>[0], recs, lookups: () => lookups };
  };

  // ── 1. The tri-state ───────────────────────────────────────────────────
  {
    const runner = (lookup: "miss" | "hit" | "throw") => fakeTx(lookup);
    const r0 = runner("miss");
    assert.deepEqual(await th.isReturningTrialEmail(r0.tx, EMAIL, "vox", {}), { unknown: "key_missing" }, "no key → unknown key_missing");
    assert.deepEqual(await th.isReturningTrialEmail(r0.tx, EMAIL, "vox", { [th.TRIAL_EMAIL_KEY_ENV]: "x".repeat(31) }), { unknown: "key_missing" }, "short key → unknown key_missing");
    assert.equal(r0.lookups(), 0, "without a key the database is never asked");
    const r1 = runner("throw");
    assert.deepEqual(await th.isReturningTrialEmail(r1.tx, EMAIL, "reception", env), { unknown: "lookup_failed" }, "a throwing lookup → unknown lookup_failed");
    assert.equal(r1.lookups(), 1, "the lookup was attempted (presence control)");
    assert.equal(await th.isReturningTrialEmail(runner("hit").tx, EMAIL, "vox", env), "returning", "a hit → returning");
    assert.equal(await th.isReturningTrialEmail(runner("miss").tx, EMAIL, "vox", env), "fresh", "a miss → fresh");
    assert.equal(await th.isReturningTrialEmail(runner("throw").tx, EMAIL, "leads", env), "fresh", "leads: never asked");
    assert.equal(th.trialDeferredCauseOf({ unknown: "lookup_failed" }), "lookup_failed");
    assert.equal(th.trialDeferredCauseOf("returning"), null);
    assert.equal(th.trialDeferredCauseOf("fresh"), null);
    console.log("ok: tri-state: key missing / short → unknown key_missing (no DB); throwing lookup → lookup_failed; hit → returning; miss → fresh");
  }

  // ── 2. The verification per answer ─────────────────────────────────────
  type Case = { label: string; env: Record<string, string>; lookup: "miss" | "hit" | "throw" };
  const verify = async (c: Case) => {
    const f = fakeTx(c.lookup);
    const before = Date.now();
    const a = await verifyAccountInTx(f.tx, UID, "vox", "mock-password-hash", c.env);
    assert.ok(a, `${c.label}: verified`);
    const upd = f.recs.filter((r) => r.op === "update" && r.table === users);
    assert.equal(upd.length, 1, `${c.label}: ONE users update`);
    const row = upd[0].value!;
    const trials = f.recs.filter((r) => r.op === "insert" && r.table === accountProductTrials).map((r) => r.value!);
    const evs = f.recs.filter((r) => r.op === "insert" && r.table === events).map((r) => r.value!);
    return { a: a!, row, trials, evs, before };
  };
  const evNames = (evs: Record<string, unknown>[]) => evs.map((e) => e.event);

  // fresh: unchanged (trialing, the site's trial, running product trial, no event, no marker).
  {
    const { a, row, trials, evs } = await verify({ label: "fresh", env, lookup: "miss" });
    assert.equal(row.subscriptionStatus, "trialing");
    assert.ok((row.trialEndsAt as Date).getTime() > Date.now() + 13 * DAY, "fresh: a 14-day trial");
    assert.equal(row.trialReusedAt, null, "fresh: no reused flag (seed reset)");
    assert.equal(row.trialDeferredAt, null, "fresh: no deferred marker (seed reset)");
    assert.equal(row.trialDeferredCause, null);
    assert.equal(trials.length, 1);
    assert.ok((trials[0].endsAt as Date).getTime() > (trials[0].startedAt as Date).getTime(), "fresh: the product trial runs");
    assert.deepEqual(evNames(evs), [], "fresh: no event");
    assert.equal(a.returningEmail, false);
    assert.equal(a.trialDeferredCause, null);
    assert.equal(th.trialDeferredFrom(row as never), null);
    console.log("ok: verification, fresh → unchanged (trialing, no marker, no event)");
  }
  // returning: unchanged (ended, trial_reused_at, trial_reused event, no deferred marker).
  {
    const { a, row, trials, evs, before } = await verify({ label: "returning", env, lookup: "hit" });
    assert.equal(row.subscriptionStatus, TRIAL_PAUSED_STATUS);
    assert.ok((row.trialEndsAt as Date).getTime() >= before - 1000 && (row.trialEndsAt as Date).getTime() <= Date.now() + 1000, "returning: trial_ends_at = now");
    assert.ok(row.trialReusedAt instanceof Date, "returning: trial_reused_at set");
    assert.equal(row.trialDeferredAt, null, "returning: NOT deferred");
    assert.equal(row.trialDeferredCause, null);
    assert.equal((trials[0].endsAt as Date).getTime(), (trials[0].startedAt as Date).getTime(), "returning: the product trial started and ended now");
    assert.deepEqual(evNames(evs), [th.TRIAL_REUSED_EVENT]);
    assert.equal(a.returningEmail, true);
    assert.equal(a.trialDeferredCause, null);
    console.log("ok: verification, returning → unchanged (ended, trial_reused_at, trial_reused event, no deferred marker)");
  }
  // unknown, both causes: DEFERRED.
  for (const c of [
    { label: "key_missing", env: {}, lookup: "miss" as const, cause: "key_missing" },
    { label: "lookup_failed", env, lookup: "throw" as const, cause: "lookup_failed" },
  ]) {
    const { a, row, trials, evs, before } = await verify(c);
    assert.equal(row.subscriptionStatus, TRIAL_PAUSED_STATUS, `${c.label}: trial_paused (never a fresh trial)`);
    const end = (row.trialEndsAt as Date).getTime();
    assert.ok(end >= before - 1000 && end <= Date.now() + 1000, `${c.label}: trial_ends_at = now`);
    assert.ok(row.trialDeferredAt instanceof Date, `${c.label}: trial_deferred_at set`);
    assert.equal(row.trialDeferredCause, c.cause, `${c.label}: trial_deferred_cause`);
    assert.equal(row.trialReusedAt, null, `${c.label}: NO trial_reused_at`);
    assert.equal(row.emailVerified, true, `${c.label}: still verified`);
    assert.equal(trials.length, 1);
    assert.equal((trials[0].endsAt as Date).getTime(), (trials[0].startedAt as Date).getTime(), `${c.label}: the product trial reads as not running`);
    assert.deepEqual(evNames(evs), [th.TRIAL_DEFERRED_EVENT], `${c.label}: ONE trial_deferred event, NO trial_reused`);
    assert.deepEqual(evs[0].metadata, { cause: c.cause }, `${c.label}: the event's metadata is the cause only`);
    assert.ok(!JSON.stringify(evs[0]).includes("example.com"), "no address in the event");
    assert.equal(a.returningEmail, false, `${c.label}: not « returning »`);
    assert.equal(a.trialDeferredCause, c.cause);
    // The loaders' flags on this row.
    assert.deepEqual(th.trialDeferredFrom(row as never), { cause: c.cause });
    assert.equal(th.trialReusedFrom({ subscriptionStatus: row.subscriptionStatus as string, trialReusedAt: (row.trialReusedAt as Date | null) ?? null, trialRestartedAt: null }), false, `${c.label}: never « already used »`);
    // The call gate refuses it (the inbound gate's two parts on the written row).
    assert.equal(signupTrialGateApplies({ subscriptionStatus: row.subscriptionStatus as string, role: "user", site: "vox" }), true, "the trial gate applies");
    assert.equal(
      trialExhaustionCause({ subscriptionStatus: row.subscriptionStatus as string, trialEndsAt: row.trialEndsAt as Date, trialSecondsUsed: 0, role: "user" }),
      "paused",
      `${c.label}: the call gate refuses (paused)`,
    );
  }
  console.log("ok: verification, unknown (key_missing / lookup_failed) → paused, ended now, deferred marker, no reused flag, one trial_deferred event; the call gate says paused");

  // ── 3. The alerts after the commit ─────────────────────────────────────
  {
    const signup: { key: string; subject: string; body: string }[] = [];
    const admin: { key: string; subject: string; body: string; dedupMs: number; severity: string }[] = [];
    signupAlertDeps.alert = async (x) => void signup.push(x);
    th.trialHistoryDeps.alert = async (x) => void admin.push(x);
    const base = { id: UID, email: EMAIL, site: "vox" as const, locale: "fr", trialEndsAt: new Date() };

    const d0 = new Date().toISOString();
    await alertActivated({ ...base, returningEmail: false, trialDeferredCause: "key_missing" });
    const d1 = new Date().toISOString();
    assert.equal(signup.length, 1);
    assert.match(signup[0].subject, /trial deferred \(key_missing\)/, "the founder's subject names the deferral");
    assert.doesNotMatch(signup[0].subject, /returning/i, "never « returning e-mail »");
    assert.equal(admin.length, 1, "ONE admin alert");
    assert.ok([`trial_deferred:key_missing:${d0.slice(0, 10)}`, `trial_deferred:key_missing:${d1.slice(0, 10)}`].includes(admin[0].key), `the day key (${admin[0].key})`);
    assert.equal(admin[0].dedupMs, DAY);

    signup.length = 0;
    admin.length = 0;
    const h0 = new Date().toISOString();
    await alertActivated({ ...base, returningEmail: false, trialDeferredCause: "lookup_failed" });
    const h1 = new Date().toISOString();
    assert.match(signup[0].subject, /trial deferred \(lookup_failed\)/);
    assert.doesNotMatch(signup[0].subject, /returning/i);
    assert.ok([`trial_deferred:lookup_failed:${h0.slice(0, 13)}`, `trial_deferred:lookup_failed:${h1.slice(0, 13)}`].includes(admin[0].key), `the hour key (${admin[0].key})`);
    assert.equal(admin[0].dedupMs, HOUR);

    signup.length = 0;
    admin.length = 0;
    await alertActivated({ ...base, returningEmail: true, trialDeferredCause: null });
    assert.equal(signup[0].subject, "New trial signup (returning e-mail: no new trial)", "returning: unchanged");
    assert.equal(admin.length, 0, "returning: no deferred alert");
    signup.length = 0;
    await alertActivated({ ...base, returningEmail: false, trialDeferredCause: null });
    assert.equal(signup[0].subject, "New trial signup", "fresh: unchanged");
    assert.equal(admin.length, 0, "fresh: no deferred alert");

    // The dedup keys, pinned: UTC, whatever the process zone. 22:30 UTC is
    // already the next day in Jerusalem: the key keeps the UTC day.
    admin.length = 0;
    const t = (iso: string) => new Date(iso);
    await th.alertTrialDeferred("key_missing", t("2026-12-17T22:30:00Z"));
    await th.alertTrialDeferred("key_missing", t("2026-12-17T03:10:00Z"));
    await th.alertTrialDeferred("key_missing", t("2026-12-18T00:05:00Z"));
    await th.alertTrialDeferred("lookup_failed", t("2026-12-17T22:30:00Z"));
    await th.alertTrialDeferred("lookup_failed", t("2026-12-17T22:59:59Z"));
    await th.alertTrialDeferred("lookup_failed", t("2026-12-17T23:00:00Z"));
    assert.deepEqual(
      admin.map((a) => a.key),
      [
        "trial_deferred:key_missing:2026-12-17",
        "trial_deferred:key_missing:2026-12-17",
        "trial_deferred:key_missing:2026-12-18",
        "trial_deferred:lookup_failed:2026-12-17T22",
        "trial_deferred:lookup_failed:2026-12-17T22",
        "trial_deferred:lookup_failed:2026-12-17T23",
      ],
      "one key per UTC day (key_missing) / per UTC hour (lookup_failed)",
    );
    for (const a of admin) {
      const cause = a.key.split(":")[1];
      assert.ok(a.subject.includes(`Trial deferred (${cause})`), "the subject names the cause");
      assert.match(a.body, /fresh-trial control/, "the body says an admin can start it with the fresh trial");
      assert.ok(!`${a.subject}${a.body}`.includes("example.com") && !`${a.subject}${a.body}`.includes(UID), "no address, no account id");
      assert.ok(!`${a.subject}${a.body}`.includes(K), "no key");
      assert.equal(a.severity, "critical");
    }
    console.log("ok: alerts: founder subject « trial deferred (<cause>) » (never returning); admin key per UTC day / hour; no personal data; returning / fresh unchanged");
  }

  // ── 4. provisionTenant's decision: the same function ───────────────────
  {
    const now = new Date("2026-12-17T10:00:00Z");
    const fresh = th.signupTrialStart("fresh", "vox", now);
    assert.equal(fresh.fields.subscriptionStatus, "trialing");
    assert.equal(fresh.productTrialsEnded, false);
    assert.equal(fresh.deferredCause, null);
    const ret = th.signupTrialStart("returning", "reception", now);
    assert.deepEqual(ret.fields, { subscriptionStatus: TRIAL_PAUSED_STATUS, trialEndsAt: now, trialReusedAt: now });
    assert.equal(ret.returning, true);
    for (const cause of th.TRIAL_DEFERRED_CAUSES) {
      const d = th.signupTrialStart({ unknown: cause }, "vox", now);
      assert.deepEqual(d.fields, { subscriptionStatus: TRIAL_PAUSED_STATUS, trialEndsAt: now, trialDeferredAt: now, trialDeferredCause: cause }, `${cause}: no trialReusedAt`);
      assert.equal(d.productTrialsEnded, true);
      assert.equal(d.returning, false);
      assert.equal(d.deferredCause, cause);
      assert.equal(newTrialSignupSubject({ returningEmail: false, trialDeferredCause: cause }).includes(`trial deferred (${cause})`), true);
    }
    assert.equal(newTrialSignupSubject({ returningEmail: true }), "New trial signup (returning e-mail: no new trial)");
    console.log("ok: signupTrialStart (provisionTenant + verifyAccountInTx's one decision): fresh / returning / deferred");
  }

  // ── 5. The admin's fresh trial clears the marker ───────────────────────
  {
    const recs: Rec[] = [];
    const runner = {
      transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          execute: async () => [{ id: UID, site: "vox", door: null, role: "user", subscription_status: TRIAL_PAUSED_STATUS }],
          update: (table: unknown) => ({ set: (value: Record<string, unknown>) => ({ where: async () => void recs.push({ op: "update", table, value }) }) }),
          delete: (table: unknown) => ({ where: async () => void recs.push({ op: "delete", table }) }),
          insert: (table: unknown) => ({ values: async (value: Record<string, unknown>) => void recs.push({ op: "insert", table, value }) }),
        }),
    } as unknown as Parameters<typeof grantFreshTrial>[3];
    const r = await grantFreshTrial(UID, "00000000-0000-4000-8000-0000000000ad", {}, runner);
    assert.equal(r.status, 200);
    const upd = recs.filter((x) => x.op === "update" && x.table === users);
    assert.equal(upd.length, 1, "ONE users update");
    assert.equal(upd[0].value!.subscriptionStatus, "trialing");
    assert.ok("trialDeferredAt" in upd[0].value! && upd[0].value!.trialDeferredAt === null, "trial_deferred_at cleared");
    assert.ok("trialDeferredCause" in upd[0].value! && upd[0].value!.trialDeferredCause === null, "trial_deferred_cause cleared");
    console.log("ok: grantFreshTrial: trialing + the deferred marker cleared in its one UPDATE");
  }

  // ── 6. Deletion of a deferred account remembers nothing ────────────────
  {
    const runnerFor = (deferredAt: Date | null) => {
      let reads = 0;
      let txs = 0;
      const exec = async () => {
        reads++;
        return reads === 1 ? [{ email: EMAIL, site: "vox", email_verified: true, role: "user", trial_deferred_at: deferredAt }] : [{ n: 0 }];
      };
      const runner = {
        execute: exec,
        transaction: async (cb: (tx: unknown) => Promise<unknown>) => {
          txs++;
          return cb({ execute: exec });
        },
      } as unknown as Parameters<typeof th.recordTrialHistory>[3];
      return { runner, writes: () => txs, reads: () => reads };
    };
    const alerts: string[] = [];
    th.trialHistoryDeps.alert = async (x) => void alerts.push(x.key);
    const deferred = runnerFor(new Date());
    assert.equal(await th.recordTrialHistory(UID, "deletion", env, deferred.runner), "skipped", "a deferred account had no trial");
    assert.equal(deferred.writes(), 0, "NO trial_history write");
    assert.equal(deferred.reads(), 1, "only the users read");
    const control = runnerFor(null);
    assert.equal(await th.recordTrialHistory(UID, "deletion", env, control.runner), "recorded", "control: a started account is remembered");
    assert.equal(control.writes(), 1, "control: the write happened (presence)");
    assert.deepEqual(alerts, [], "no alert");
    console.log("ok: deletion: a deferred account records NO trial_history row; the control (not deferred) does");
  }

  assert.deepEqual(networkAttempts, [], "no network attempt at all");
  console.log("ok: no network attempt");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

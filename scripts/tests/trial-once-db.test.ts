// ONE TRIAL PER VERIFIED E-MAIL (lib/trial-history.ts) against a THROWAWAY
// Postgres, through the real code: the password step (provisionTenant's
// unverified sign-up → issueSetupToken → activateWithSetup → verifyAccountInTx),
// the Google sign-in (a NEW account, created verified by provisionTenant; a
// LINK of an unverified one → verifyAccount → verifyAccountInTx), the deletion
// (fullyDeleteUser), the trial-cleanup cron's pause, the monitor cron, the
// claim route (CONNECTOR_NUMBERS=on over the FAKE Twilio / LiveKit modules)
// and the admin fresh-trial route:
//   1. no rows yet → the monitor raises nothing, whatever the key;
//   2. a vox trial buys a number, is DELETED → its e-mail remembered
//      (number_used true); the same address signs up again (password path) →
//      the account starts ENDED (trial_paused, trial_ends_at = now, the
//      connect trial started and ended now), the "New trial signup" alert says
//      "returning e-mail", and a number is refused: 409 account_inactive (the
//      paused trial's refusal, before #554's gate: no new code), no purchase;
//   3. a "+tag" variant through a NEW Google account → matched (ended);
//   4. a Gmail-dot / googlemail variant through a Google LINK → matched;
//   5. a different address → a normal trial;
//   6. TRIAL END (the cron's pause) writes the row; reception and vox are
//      independent (a reception history never blocks a vox trial and vice
//      versa); an unverified account's deletion writes nothing; a write never
//      flips number_used back (true stays true);
//   7. the monitor: same key → nothing; another key with rows → ONE
//      "TRIAL_EMAIL_KEY changed" alert a day; missing key → ONLY the
//      missing-key alert;
//   8. VP 17/12, FAIL CLOSED: missing key → the trial DEFERRED (password path
//      AND a new Google account: trial_paused, trial_ends_at = now, the
//      marker trial_deferred_at / _cause key_missing, NO trial_reused_at, the
//      per-product trials ended, ONE `trial_deferred` event, the founder's
//      subject « trial deferred (key_missing) », never « returning e-mail »;
//      the call gate refuses it: inboundTrialRefusal cause "paused"; the
//      loaders' deferred) + exactly ONE `trial_deferred:key_missing:<UTC day>`
//      alert a day (the real ledger, a FIXED instant, then +25 h); a lookup
//      error (provoked) → deferred lookup_failed + ONE alert an hour; a
//      deferred account's deletion (key SET) remembers nothing;
//   9b. the admin's fresh trial on a deferred account → trialing, the marker
//      cleared; its deletion then remembers the e-mail (it had a trial);
//   9. the admin override → a fresh trial (today's length) + ONE number, then
//      the second is refused (number_entitlement_trial_used); non-admin 403;
//      an admin / paid account 409.
// The table's dump (no readable address) is checked by scripts/trial-once-db.sh
// after this file: its rows are left in place.
//  10. the override restarts the trial MINUTES (users.trial_restarted_at),
//      through the real call gate on the loaded users row: NULL → the
//      all-time count as before; an account paused for its minutes,
//      overridden → allowed, not re-paused until it uses them again;
//  11. neither trial_restarted_at nor trial_reused_at reaches a worker
//      payload (the real config + session-config routes);
//  2b. the vox pages' trialReused (account + billing loaders) true for a
//      returning account, false for a normal ended trial and after an
//      override; NO paused e-mail ever for a returning account (the cron
//      right after its creation and 31 days later), never deleted.
// Provoked DB states (declared): trial_ends_at moved into the past for the
// trial-end account (the cron's input) and 31 days back for the returning
// account (Phase 3's input); trial_history RENAMED away and back (section
// 8's lookup error, restored in a finally); calls rows inserted (the minutes used); a `role = 'admin'` row inserted
// directly (the override's caller); one account set to 'active' (the paid
// refusal); claims' rows never edited.
// Plain `npm test` skips it. Run it with:  bash scripts/trial-once-db.sh
// Only a 127.0.0.1/localhost URL; DATABASE_URL never read from the shell.
// Mock data only (example.com / example.test, +97225550…). The key is random,
// generated here at run time; it is never printed.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import dns from "node:dns";

import { fakeState } from "./fixtures/connector-numbers/fake-state";

const url = process.env.TRIAL_ONCE_DB_TEST_URL;
if (!url) {
  console.log("skip: trial-once DB part (no TRIAL_ONCE_DB_TEST_URL — see scripts/trial-once-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|PRODUCT_ORDERS|^CONNECTORS_WRITE$|^CONNECTOR_NUMBERS$|SECRETS_KEY|TAMARAVOX|ADMIN_ALERT|TRIAL_EMAIL_KEY/i.test(k))) {
  throw new Error("refusing to run with provider env, product flags or a trial key set");
}
if (!(globalThis as { __connectorNumbersHooks?: boolean }).__connectorNumbersHooks) throw new Error("module hooks missing: run through scripts/trial-once-db.sh");
process.env.DATABASE_URL = url;
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mocktest";
process.env.CLIENT_AGENT = "all";
process.env.CONNECTORS_WRITE = "on";
process.env.CONNECTOR_NUMBERS = "on";
process.env.CONNECTOR_NUMBER_DAILY_CAP = "1000";
process.env.INTERNAL_SECRET = "mock-internal-secret";
const KEY = randomBytes(32).toString("hex");
const OTHER_KEY = randomBytes(32).toString("hex");
process.env.TRIAL_EMAIL_KEY = KEY;

globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;
(dns.promises as { lookup: unknown }).lookup = async (hostname: string) => {
  if (hostname.endsWith(".example.com")) return [{ address: "8.8.4.4", family: 4 }];
  throw new Error("test: no DNS");
};

const fake = fakeState();
const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };
const key = (n: number) => `00000000-0000-4000-a000-${n.toString(16).padStart(12, "0")}`;
const IL = (n: number) => `+97225551${String(n).padStart(3, "0")}`;
const ADMIN = "00000000-0000-4000-8000-0000000000ad";
type Json = Record<string, unknown> & { error?: string };
type Sent = { key: string; subject: string; body: string };

/** Puts alertAdmins' default clock back (set once the suite pins it); run in a finally. */
let restoreAlertClock: () => void = () => {};

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { alertAdmins, alertClock } = await import("../../lib/alerts");
  const { provisionTenant } = await import("../../lib/auth/provision-tenant");
  const { issueSetupToken, activateWithSetup } = await import("../../lib/auth/signup-setup");
  const { googleSignIn } = await import("../../lib/auth/google-sign-in");
  const { fullyDeleteUser } = await import("../../lib/release-user");
  const th = await import("../../lib/trial-history");
  const { entitlementCounts, numberEntitlementRefusal } = await import("../../lib/connectors/number-entitlement");
  const { numberClaimDeps } = await import("../../lib/connectors/number-claims");
  const claimRoute = await import("../../app/api/dashboard/connectors/numbers/claim/route");
  // The claim needs propose's offer token: these suites claim without proposing (fixtures/connector-numbers/offer.ts).
  const { offerFor } = await import("./fixtures/connector-numbers/offer");
  const collection = await import("../../app/api/dashboard/connectors/route");
  const trialCron = await import("../../app/api/cron/trial-cleanup/route");
  const monitorCron = await import("../../app/api/cron/monitor/route");
  const freshTrial = await import("../../app/api/admin/users/[userId]/fresh-trial/route");
  const { trialCleanupDeps } = await import("../../lib/trial-cleanup-deps");
  const { signupTrialSecondsUsed, inboundTrialRefusal } = await import("../../lib/agent/session-config/trial-gate");
  const { users } = await import("../../lib/db/schema");
  const { eq } = await import("drizzle-orm");
  const agentConfigRoute = await import("../../app/api/agent/config/route");
  const sessionConfigRoute = await import("../../app/api/agent/session-config/route");
  const { TRIAL_SECONDS_LIMIT } = await import("../../lib/trial");

  trialCleanupDeps.sendWarning = async () => ({ ok: true, id: "mock" });
  const pausedMailTo: string[] = [];
  trialCleanupDeps.sendPaused = async (to) => (pausedMailTo.push(to), { ok: true, id: "mock" });
  const releasedFor: string[] = [];
  trialCleanupDeps.releaseNumbers = async (uid) => (releasedFor.push(uid), { releasedCount: 0, failedCount: 0, errors: [] });
  const { defaultVoxAccountDeps } = await import("../../app/vox-site/[locale]/compte/account-source");
  const { defaultVoxBillingDeps } = await import("../../app/vox-site/[locale]/compte/billing-source");
  const { numberReleasedAtPause } = await import("../../lib/connectors/trial-end-number");
  const accountDeps = await defaultVoxAccountDeps();
  const billingDeps = await defaultVoxBillingDeps();
  /** The vox pages' flag, through BOTH real loaders (account + billing). */
  const reusedFlag = async (uid: string) => {
    const a = (await accountDeps.loadTrialState!(uid)).reused;
    const b = (await billingDeps.loadTrialState!(uid)).reused;
    assert.equal(a, b, "account and billing read the same flag");
    return a;
  };
  /** The trial-cleanup cron with the paused e-mail switch ON (its claim + e-mail path). */
  const cleanupWithEmail = async () => {
    process.env.TRIAL_END_EMAIL = "on";
    try {
      const r = await cron(trialCron, "/api/cron/trial-cleanup");
      assert.equal(r.status, 200);
      return r;
    } finally {
      delete process.env.TRIAL_END_EMAIL;
    }
  };

  // Every alert this feature raises: attempted, and what the REAL alertAdmins
  // ledger delivers at a FIXED instant (dedup per key).
  const DAYTIME = Date.parse("2026-12-03T10:00:00Z");
  let alertNow = DAYTIME;
  const attempted: Sent[] = [];
  const delivered: Sent[] = [];
  const realAlert = (a: { key: string; subject: string; body: string; dedupMs: number; severity?: "critical" | "warning" | "info" }) => {
    attempted.push({ key: a.key, subject: a.subject, body: a.body });
    return alertAdmins(a, {
      emailRecipients: async () => ["ops@example.test"],
      whatsappRecipients: async () => [],
      sendEmail: async (_to, msg) => (delivered.push({ key: a.key, subject: msg.subject, body: msg.body }), { ok: true }),
      sendWhatsApp: async () => true,
      now: () => alertNow,
    });
  };
  th.trialHistoryDeps.alert = realAlert;
  // ONE clock for the whole suite: every alert claims the shared ledger at the
  // suite's instant, including the ones raised by code the suite does not call
  // with deps (e.g. the "New trial signup" alert). With the real clock there,
  // its claim prunes this suite's DAYTIME entries once the real date is past
  // DAYTIME + 7 days (the ledger's keep window): the suite went red on
  // 2026-12-10 10:00 UTC for that reason alone.
  const realAlertClock = alertClock.now;
  restoreAlertClock = () => {
    alertClock.now = realAlertClock;
  };
  alertClock.now = () => alertNow;
  /** Every ledger entry was claimed at one of the suite's instants (never the real clock). */
  const assertLedgerOnSuiteClock = async (label: string) => {
    const [l] = await rows<{ value: string }>(sql`SELECT value FROM app_settings WHERE key = 'admin_alert_ledger'`);
    const entries = Object.entries(l ? (JSON.parse(l.value) as Record<string, number>) : {});
    assert.ok(entries.length > 0, `${label}: the ledger holds this suite's claims (the sensor sees entries)`);
    for (const [key, at] of entries) {
      assert.ok(at >= DAYTIME && at <= DAYTIME + 26 * 3600_000, `${label}: ledger entry ${key} claimed at ${new Date(at).toISOString()}, not on the suite's clock`);
    }
  };
  numberClaimDeps.alert = async () => true;
  const ofKey = (list: Sent[], k: string) => list.filter((s) => s.key === k);
  const K = th.TRIAL_ONCE_ALERT_KEYS;

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  type U = { id: string; subscription_status: string; trial_ends_at: Date | null; email_verified: boolean };
  const userBy = async (email: string, site: string) =>
    (await rows<U>(sql`SELECT id, subscription_status, trial_ends_at, email_verified FROM users WHERE email = ${email} AND site = ${site}`))[0];
  const productTrials = (uid: string) =>
    rows<{ product: string; started_at: Date; ends_at: Date }>(sql`SELECT product, started_at, ends_at FROM account_product_trials WHERE user_id = ${uid} ORDER BY product`);
  const historyCount = async () => (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM trial_history`))[0].n;
  const historyOf = async (email: string, site: string) =>
    (await rows<{ number_used: boolean; trial_used_at: Date }>(
      sql`SELECT number_used, trial_used_at FROM trial_history WHERE email_hash = ${th.trialEmailHash(th.trialEmailKey()!, email)} AND site = ${site}`,
    ))[0];
  const res = async (r: Response) => {
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const as = (uid: string) => {
    g.__campgateSession = { user: { id: uid, email: `${uid.slice(-4)}@example.test` } };
  };
  const draft = async (k: number) => {
    const r = await res(
      await collection.POST(
        new NextRequest("http://localhost/api/dashboard/connectors", {
          method: "POST",
          body: JSON.stringify({ name: `Bot ${k}`, url: `https://bot${k}.example.com/hook`, mode: "lead" }),
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    assert.equal(r.status, 201, `numberless create → 201 (${JSON.stringify(r.body)})`);
    return (r.body.connector as Json).id as string;
  };
  const claim = async (connectorId: string, e164: string, k: number) =>
    res(
      await claimRoute.POST(
        new NextRequest("http://localhost/api/dashboard/connectors/numbers/claim", {
          method: "POST",
          body: JSON.stringify({ e164, country: "IL", idempotencyKey: key(k), connectorId, offerToken: offerFor(g.__campgateSession!.user.id, connectorId, e164) }),
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  const purchases = () => fake.calls.filter((c) => c.startsWith("purchase"));
  const cron = async (route: { GET: (r: InstanceType<typeof NextRequest>) => Promise<Response> }, path: string) =>
    res(await route.GET(new NextRequest(`http://localhost${path}`, { headers: { "x-internal-secret": "mock-internal-secret" } })));
  /** The "New trial signup" alert of an account (the real alertAdmins logs its subject; nobody is mailed: no admin, no ADMIN_ALERT_EMAIL). */
  const signupAlertSubject = async (uid: string) => {
    const [e] = await rows<{ message: string }>(sql`SELECT message FROM events WHERE event = 'admin_alert_sent' AND metadata->>'key' = ${`trial_signup:${uid}`}`);
    assert.ok(e, `the New trial signup alert of ${uid} is sent`);
    return e.message;
  };
  const PER_HOST = { SITE_HOSTS: "reception=aitamara.example.com;vox=vox.aitamara.example.com" };
  const store = (cookies: Record<string, string> = {}) => ({
    get: (n: string) => (n in cookies ? { value: cookies[n] } : undefined),
    delete: (n: string) => {
      delete cookies[n];
    },
  });

  /** The PASSWORD path: the e-mail sign-up's create (unverified), then the password step. */
  const signupPassword = async (email: string, site: "vox" | "reception") => {
    const created = await provisionTenant({ email, displayName: "", plan: "premium", locale: "fr", emailVerified: false, passwordHash: "", site });
    const setup = await issueSetupToken(created.id, site);
    const a = await activateWithSetup(setup, site, "mock-password-hash");
    assert.ok(a, `the password step verifies ${site} account`);
    return a!;
  };
  /** The Google path, a NEW account (created verified). */
  const googleNew = async (email: string, site: "vox" | "reception") => {
    assert.equal(
      await googleSignIn({ account: { provider: "google" }, profile: { email, name: "Mock", email_verified: true } as never }, store(), {
        site: async () => site,
        env: PER_HOST,
        senderReady: () => true,
      }),
      true,
    );
    return (await userBy(email.trim().toLowerCase(), site))!;
  };
  /** The Google path, a LINK: an unverified e-mail sign-up, then a Google login → verifyAccount. */
  const googleLink = async (email: string, site: "vox" | "reception") => {
    await provisionTenant({ email, displayName: "", plan: "premium", locale: "fr", emailVerified: false, passwordHash: "", site });
    assert.equal((await userBy(email, site)).email_verified, false);
    assert.equal(
      await googleSignIn({ account: { provider: "google" }, profile: { email, name: "Mock", email_verified: true } as never }, store(), { site: async () => site, env: PER_HOST }),
      true,
    );
    return (await userBy(email, site))!;
  };
  const assertFresh = async (u: U, label: string) => {
    assert.equal(u.subscription_status, "trialing", `${label}: trialing`);
    assert.ok(u.trial_ends_at && new Date(u.trial_ends_at).getTime() > Date.now() + 86400_000, `${label}: a trial end days ahead`);
  };
  const assertEnded = async (u: U, label: string, startedBefore: number) => {
    assert.equal(u.subscription_status, "trial_paused", `${label}: the ended trial's status`);
    const end = new Date(u.trial_ends_at!).getTime();
    assert.ok(end >= startedBefore - 1000 && end <= Date.now() + 1000, `${label}: trial_ends_at = now`);
    for (const p of await productTrials(u.id)) {
      assert.equal(new Date(p.ends_at).getTime(), new Date(p.started_at).getTime(), `${label}: ${p.product} trial started and ended now`);
    }
  };

  // ── 1. No rows → the monitor raises nothing, whatever the key ──────────
  assert.equal(await historyCount(), 0);
  assert.equal(await th.checkTrialEmailKey(), "no_rows");
  assert.equal(await th.checkTrialEmailKey({ TRIAL_EMAIL_KEY: OTHER_KEY }), "no_rows");
  assert.equal((await cron(monitorCron, "/api/cron/monitor")).status, 200);
  assert.equal(attempted.length, 0, "no rows: no alert at all");
  console.log("ok: no history rows → the key check raises nothing (same or another key)");

  // ── 2. Delete → sign up again (password path) → ended, no number ────────
  const first = await signupPassword("returner@example.com", "vox");
  assert.equal(first.returningEmail, false);
  await assertFresh(await userBy("returner@example.com", "vox"), "first sign-up");
  as(first.id);
  const c1 = await draft(1);
  assert.equal((await claim(c1, IL(1), 1)).status, 201, "the first trial buys its number");
  assert.equal(purchases().length, 1);
  await fullyDeleteUser(first.id);
  assert.equal(await userBy("returner@example.com", "vox"), undefined, "deleted");
  const h1 = await historyOf("returner@example.com", "vox");
  assert.ok(h1, "the deletion remembered the e-mail on vox");
  assert.equal(h1.number_used, true, "number_used: the account reached a purchase (#554's lifetime predicate)");
  assert.equal(await historyCount(), 1);

  const before2 = Date.now();
  const again = await signupPassword("returner@example.com", "vox");
  assert.equal(again.returningEmail, true, "matched");
  const againRow = await userBy("returner@example.com", "vox");
  await assertEnded(againRow, "password path, same address", before2);
  assert.ok((await productTrials(again.id)).some((p) => p.product === "connect"), "the connect trial row exists (used)");
  const signupSubject = await signupAlertSubject(again.id);
  assert.match(signupSubject, /returning e-mail/, "the New trial signup alert says returning e-mail");
  assert.ok(!signupSubject.includes("@") && !signupSubject.includes("returner"), "no address in the subject (the body is unchanged)");
  as(again.id);
  const c2 = await draft(2);
  assert.deepEqual(await claim(c2, IL(2), 2), { status: 409, body: { error: "account_inactive" } }, "no number: the paused trial's refusal");
  assert.equal(purchases().length, 1, "no second purchase");
  console.log("ok: delete → the same address signs up again (password path) → trial ENDED, 'returning e-mail' alert, number refused 409 account_inactive, no purchase");

  // ── 2b. The vox pages' flag + no paused e-mail, ever, for a returning account ─
  const [reusedEv] = await rows<{ n: number; metadata: Record<string, unknown>; message: string }>(
    sql`SELECT count(*) OVER ()::int AS n, metadata, message FROM events WHERE event = 'trial_reused' AND user_id = ${again.id}`,
  );
  assert.equal(reusedEv?.n, 1, "the trial_reused marker, once");
  assert.deepEqual(reusedEv.metadata, { site: "vox" });
  assert.ok(!reusedEv.message.includes("@") && !reusedEv.message.includes("returner"), "no address in the marker");
  assert.ok((await rows<{ t: Date | null }>(sql`SELECT trial_reused_at AS t FROM users WHERE id = ${again.id}`))[0].t, "users.trial_reused_at set with the marker");
  assert.equal(await reusedFlag(again.id), true, "trialReused: true (account + billing loaders)");
  assert.equal(await numberReleasedAtPause(again.id), false, "numberReleasedAtPause: false (nothing released at a pause that never happened)");
  await cleanupWithEmail();
  assert.ok(!pausedMailTo.includes("returner@example.com"), "the cron right after its creation: no paused e-mail (it never flips trialing → paused)");
  // Provoked: its trial_ends_at 31 days back, the cron's input for Phase 3 (a paused trial past 30 days).
  await db.execute(sql`UPDATE users SET trial_ends_at = now() - interval '31 days' WHERE id = ${again.id}`);
  await cleanupWithEmail();
  assert.ok(!pausedMailTo.includes("returner@example.com"), "31 days later: still no paused e-mail");
  assert.ok(!releasedFor.includes(again.id), "Phase 3: no number to release (it never had one)");
  assert.ok(await userBy("returner@example.com", "vox"), "Phase 3 never deletes the account");
  assert.equal(await reusedFlag(again.id), true);
  console.log("ok: a returning account → trialReused true (account + billing), numberReleasedAtPause false, no paused e-mail (cron now and 31 days later), never deleted");

  // ── 3. A +tag variant through a NEW Google account → matched ─────────────
  const before3 = Date.now();
  const plus = await googleNew("Returner+Promo@Example.com", "vox");
  await assertEnded(plus, "Google new, +tag variant", before3);
  assert.match(await signupAlertSubject(plus.id), /returning e-mail/);
  console.log("ok: a +tag / case variant through a NEW Google account → matched, ended");

  // ── 4. A Gmail-dot / googlemail variant through a Google LINK → matched ──
  const gm = await signupPassword("gmail.user@gmail.com", "vox");
  await fullyDeleteUser(gm.id);
  assert.equal((await historyOf("gmailuser@gmail.com", "vox"))?.number_used, false, "remembered, no number reached");
  const before4 = Date.now();
  const linked = await googleLink("g.mailuser+x@googlemail.com", "vox");
  await assertEnded(linked, "Google link, Gmail-dot + googlemail variant", before4);
  console.log("ok: a Gmail-dot / googlemail variant through a Google LINK (verifyAccountInTx) → matched, ended");

  // ── 5. A different address → a normal trial ─────────────────────────────
  const fresh = await googleNew("freshface@example.com", "vox");
  await assertFresh(fresh, "a different address");
  const freshSubject = await signupAlertSubject(fresh.id);
  assert.match(freshSubject, /New trial signup/);
  assert.doesNotMatch(freshSubject, /returning/);
  console.log("ok: a different address → a normal trial");

  // ── 6. Trial end writes the row; sites independent; unverified; number_used ─
  const ender = await signupPassword("trialender@example.com", "reception");
  await db.execute(sql`UPDATE users SET trial_ends_at = now() - interval '1 hour' WHERE id = ${ender.id}`); // provoked: the trial ended
  const swept = await cron(trialCron, "/api/cron/trial-cleanup");
  assert.equal(swept.status, 200);
  assert.equal((await userBy("trialender@example.com", "reception")).subscription_status, "trial_paused", "the cron paused it");
  assert.ok(await historyOf("trialender@example.com", "reception"), "the TRIAL END remembered the e-mail on reception");
  assert.equal(await historyOf("trialender@example.com", "vox"), undefined, "on reception only");
  await assertFresh(await googleNew("trialender@example.com", "vox"), "a reception history never blocks a vox trial");
  await signupPassword("returner@example.com", "reception");
  await assertFresh(await userBy("returner@example.com", "reception"), "a vox history never blocks a reception trial");
  // An unverified account's deletion remembers nothing.
  const n6 = await historyCount();
  const unv = await provisionTenant({ email: "unverified@example.com", displayName: "", plan: "premium", locale: "fr", emailVerified: false, passwordHash: "", site: "vox" });
  await fullyDeleteUser(unv.id);
  assert.equal(await historyCount(), n6, "an unverified account had no trial: nothing written");
  // number_used never goes back: the +tag account (no number) deleted → the row stays true.
  await fullyDeleteUser(plus.id);
  const h6 = await historyOf("returner@example.com", "vox");
  assert.equal(h6.number_used, true, "number_used stays true");
  assert.equal(new Date(h6.trial_used_at).getTime(), new Date(h1.trial_used_at).getTime(), "trial_used_at kept from the first write");
  assert.equal(await reusedFlag(ender.id), false, "a normal ended trial → trialReused false");
  assert.equal(await numberReleasedAtPause(ender.id), false, "and numberReleasedAtPause false, as before (no number)");
  console.log("ok: trial end writes the row (reception); reception / vox independent; unverified → nothing; number_used only false → true");

  // ── 7. The monitor's key check ─────────────────────────────────────────
  attempted.length = 0;
  delivered.length = 0;
  assert.equal((await cron(monitorCron, "/api/cron/monitor")).status, 200);
  assert.equal(attempted.length, 0, "same key: nothing");
  process.env.TRIAL_EMAIL_KEY = OTHER_KEY;
  await cron(monitorCron, "/api/cron/monitor");
  await cron(monitorCron, "/api/cron/monitor");
  assert.equal(ofKey(attempted, K.keyChanged).length, 2, "each tick asks");
  assert.equal(ofKey(delivered, K.keyChanged).length, 1, "ONE delivered for the day");
  assert.equal(delivered[0].subject, "TRIAL_EMAIL_KEY changed: past trials are no longer recognised");
  const allText = JSON.stringify([attempted, delivered]);
  assert.ok(!allText.includes(KEY) && !allText.includes(OTHER_KEY), "no key in any alert");
  assert.ok(!allText.includes(th.trialEmailKeyFingerprint(Buffer.from(KEY))), "no fingerprint in any alert");
  const [fp] = await rows<{ value: string }>(sql`SELECT value FROM app_settings WHERE key = ${th.TRIAL_KEY_FINGERPRINT_SETTING}`);
  assert.equal(fp.value, th.trialEmailKeyFingerprint(Buffer.from(KEY)), "the stored fingerprint is the first key's (never the key)");
  assert.ok(!(await rows<{ value: string }>(sql`SELECT value FROM app_settings`)).some((r) => r.value.includes(KEY)), "the key is stored nowhere");
  alertNow = DAYTIME + 25 * 3600_000;
  await cron(monitorCron, "/api/cron/monitor");
  assert.equal(ofKey(delivered, K.keyChanged).length, 2, "the next day: once more");
  alertNow = DAYTIME;
  attempted.length = 0;
  delivered.length = 0;
  delete process.env.TRIAL_EMAIL_KEY;
  await cron(monitorCron, "/api/cron/monitor");
  assert.deepEqual([...new Set(attempted.map((a) => a.key))], [K.missingKey], "missing key: ONLY the missing-key alert");
  console.log("ok: monitor: same key → nothing; another key with rows → one 'key changed' alert a day; missing key → only the missing-key alert");

  // ── 8. Missing key → the trial DEFERRED + one alert a UTC day (VP 17/12) ─
  // (still unset; the missing-key alert of the tick above was delivered at DAYTIME.)
  type DeferredRow = { subscription_status: string; trial_ends_at: Date; trial_reused_at: Date | null; trial_deferred_at: Date | null; trial_deferred_cause: string | null; email_verified: boolean };
  const assertDeferred = async (uid: string, cause: "key_missing" | "lookup_failed", label: string, startedBefore: number) => {
    const [r] = await rows<DeferredRow>(
      sql`SELECT subscription_status, trial_ends_at, trial_reused_at, trial_deferred_at, trial_deferred_cause, email_verified FROM users WHERE id = ${uid}`,
    );
    assert.equal(r.subscription_status, "trial_paused", `${label}: trial_paused (never a fresh trial)`);
    const end = new Date(r.trial_ends_at).getTime();
    assert.ok(end >= startedBefore - 1000 && end <= Date.now() + 1000, `${label}: trial_ends_at = now`);
    assert.ok(r.trial_deferred_at, `${label}: trial_deferred_at set`);
    assert.equal(r.trial_deferred_cause, cause, `${label}: trial_deferred_cause`);
    assert.equal(r.trial_reused_at, null, `${label}: NO trial_reused_at`);
    assert.equal(r.email_verified, true, `${label}: verified (signed in)`);
    for (const p of await productTrials(uid)) {
      assert.equal(new Date(p.ends_at).getTime(), new Date(p.started_at).getTime(), `${label}: ${p.product} trial started and ended now`);
    }
    const ev = await rows<{ event: string; metadata: Record<string, unknown>; message: string }>(
      sql`SELECT event, metadata, message FROM events WHERE user_id = ${uid} AND event IN ('trial_deferred', 'trial_reused')`,
    );
    assert.deepEqual(ev.map((e) => e.event), ["trial_deferred"], `${label}: ONE trial_deferred event, NO trial_reused`);
    assert.deepEqual(ev[0].metadata, { cause });
    assert.ok(!ev[0].message.includes("@"), "no address in the event");
    const subject = await signupAlertSubject(uid);
    assert.match(subject, new RegExp(`trial deferred \\(${cause}\\)`), `${label}: the founder's subject names the deferral`);
    assert.doesNotMatch(subject, /returning/i, `${label}: never « returning e-mail »`);
    // The call gate, on the loaded users row (inbound.ts's own call).
    const [loaded] = await db.select().from(users).where(eq(users.id, uid)).limit(1);
    assert.equal((await inboundTrialRefusal(loaded))?.cause, "paused", `${label}: the call gate refuses (paused)`);
    // The vox loaders' flags (account + billing read the same row).
    const st = await accountDeps.loadTrialState!(uid);
    assert.deepEqual(st.deferred, { cause }, `${label}: the loaders' trialDeferred`);
    assert.equal(st.reused, false, `${label}: never « already used »`);
    assert.equal(await reusedFlag(uid), false);
  };
  const DAY_KEY = (at: number) => `trial_deferred:key_missing:${new Date(at).toISOString().slice(0, 10)}`;
  const HOUR_KEY = (at: number) => `trial_deferred:lookup_failed:${new Date(at).toISOString().slice(0, 13)}`;
  const n8 = await historyCount();
  const before8 = Date.now();
  const def1 = await signupPassword("returner+open@example.com", "vox");
  assert.equal(def1.returningEmail, false, "not « returning »");
  assert.equal(def1.trialDeferredCause, "key_missing");
  await assertDeferred(def1.id, "key_missing", "missing key, password path (an address already remembered)", before8);
  const before8g = Date.now();
  const defG = await googleNew("deferred.google@example.com", "vox");
  await assertDeferred(defG.id, "key_missing", "missing key, a NEW Google account (provisionTenant)", before8g);
  assert.equal(ofKey(attempted, K.missingKey).length, 1, "the sign-ups raise no missing-key alert (only the tick did)");
  assert.equal(ofKey(attempted, DAY_KEY(DAYTIME)).length, 2, "each deferred sign-up asks for its alert");
  assert.equal(ofKey(delivered, DAY_KEY(DAYTIME)).length, 1, "exactly ONE delivered that UTC day");
  const dAlert = ofKey(delivered, DAY_KEY(DAYTIME))[0];
  assert.match(dAlert.subject, /Trial deferred \(key_missing\)/);
  assert.match(dAlert.body, /fresh-trial control/);
  assert.ok(!`${dAlert.subject}${dAlert.body}`.includes("example.com") && !`${dAlert.subject}${dAlert.body}`.includes(def1.id), "no address, no account id");
  // The next UTC day: one more (a new key).
  alertNow = DAYTIME + 25 * 3600_000;
  const def3 = await signupPassword("returner+open3@example.com", "vox");
  assert.equal(ofKey(delivered, DAY_KEY(alertNow)).length, 1, "the next day: one more");
  alertNow = DAYTIME;
  // Deletion of a deferred account, WITH the key set: nothing remembered (it
  // never had a trial). A NEW address, so an upsert onto an existing row
  // cannot hide a write (the +tag accounts above share returner@'s row).
  const defD = await signupPassword("neverstarted@example.com", "vox");
  process.env.TRIAL_EMAIL_KEY = KEY;
  await fullyDeleteUser(defD.id);
  await fullyDeleteUser(def1.id);
  await fullyDeleteUser(def3.id);
  assert.equal(await historyOf("neverstarted@example.com", "vox"), undefined, "a deferred account's deletion writes NO trial_history row");
  assert.equal(await historyCount(), n8, "nothing written at all");
  console.log("ok: missing key → the trial DEFERRED (password + new Google): paused, marker, no reused flag, one trial_deferred event, call gate paused; one alert a UTC day; deletion remembers nothing");

  // A lookup ERROR (provoked: the table renamed away) → deferred lookup_failed, one alert an hour.
  attempted.length = 0;
  delivered.length = 0;
  await db.execute(sql`ALTER TABLE trial_history RENAME TO trial_history_provoked_off`); // provoked: the lookup fails
  try {
    const before8l = Date.now();
    const lf = await signupPassword("lookupfail@example.com", "vox");
    assert.equal(lf.trialDeferredCause, "lookup_failed");
    await signupPassword("lookupfail2@example.com", "vox");
    assert.equal(ofKey(delivered, HOUR_KEY(DAYTIME)).length, 1, "ONE delivered that UTC hour");
    assert.equal(ofKey(attempted, HOUR_KEY(DAYTIME)).length, 2);
    alertNow = DAYTIME + 3600_000;
    await signupPassword("lookupfail3@example.com", "vox");
    assert.equal(ofKey(delivered, HOUR_KEY(alertNow)).length, 1, "the next hour: one more");
    alertNow = DAYTIME;
    await db.execute(sql`ALTER TABLE trial_history_provoked_off RENAME TO trial_history`);
    await assertDeferred(lf.id, "lookup_failed", "a lookup error, password path", before8l);
  } finally {
    await db.execute(sql`ALTER TABLE IF EXISTS trial_history_provoked_off RENAME TO trial_history`);
  }
  console.log("ok: a lookup error → the trial DEFERRED (lookup_failed), one alert a UTC hour");
  await assertLedgerOnSuiteClock("after the deferred section");

  // ── 9. The admin override → a fresh trial + ONE number ──────────────────
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_status, email_verified, site) VALUES (${ADMIN}, 'admin@example.test', 'x', 'admin', 'active', true, 'reception')`); // provoked: the caller
  const post = (uid: string) => freshTrial.POST(new Request(`http://localhost/api/admin/users/${uid}/fresh-trial`, { method: "POST" }), { params: Promise.resolve({ userId: uid }) });
  as(again.id);
  assert.equal((await post(again.id)).status, 403, "a tenant session: refused");
  assert.equal((await userBy("returner@example.com", "vox")).subscription_status, "trial_paused", "nothing written");
  as(ADMIN);
  assert.equal((await res(await post(ADMIN))).status, 409, "an admin account: never a trial");
  const before9 = Date.now();
  const granted = await res(await post(again.id));
  assert.equal(granted.status, 200, JSON.stringify(granted.body));
  const after9 = await userBy("returner@example.com", "vox");
  await assertFresh(after9, "the override");
  assert.equal(new Date(after9.trial_ends_at!).getTime(), new Date(granted.body.trialEndsAt as string).getTime());
  const days = (new Date(after9.trial_ends_at!).getTime() - before9) / 86400_000;
  assert.ok(days > 13.9 && days < 14.1, `today's trial length (14 days): ${days}`);
  const [ev] = await rows<{ source: string; metadata: { by: string } }>(sql`SELECT source, metadata FROM events WHERE event = 'trial_override_granted' AND user_id = ${again.id}`);
  assert.ok(ev, "the event trial_override_granted is recorded");
  assert.equal(ev.metadata.by, ADMIN);
  as(again.id);
  const ok9 = await claim(c2, IL(9), 9);
  assert.equal(ok9.status, 201, `the fresh trial buys ONE number (${JSON.stringify(ok9.body)})`);
  assert.equal(purchases().length, 2);
  const [acc] = await rows<{ subscription_status: string; role: string; trial_ends_at: Date; products: unknown }>(
    sql`SELECT subscription_status, role, trial_ends_at, products FROM users WHERE id = ${again.id}`,
  );
  assert.equal(
    numberEntitlementRefusal(
      { subscriptionStatus: acc.subscription_status, role: acc.role, trialEndsAt: new Date(acc.trial_ends_at), products: acc.products },
      await entitlementCounts(db, again.id),
    ),
    "number_entitlement_trial_used",
    "and only one: the next is refused",
  );
  as(ADMIN);
  await db.execute(sql`UPDATE users SET subscription_status = 'active' WHERE id = ${fresh.id}`); // provoked: a paid account
  assert.deepEqual(await res(await post(fresh.id)), { status: 409, body: { error: "not_a_trial_account" } }, "a paid account is never flipped back");
  assert.equal((await res(await post("00000000-0000-4000-8000-00000000ffff"))).status, 404);
  assert.equal(await reusedFlag(again.id), false, "after a fresh trial: no longer 'already used'");
  console.log("ok: admin override → a fresh 14-day trial + one number (then trial_used); tenant 403; admin / paid account 409");

  // ── 9b. The admin's fresh trial STARTS a deferred account's trial ──────
  as(ADMIN);
  assert.equal((await res(await post(defG.id))).status, 200, "the fresh trial accepts a deferred (trial_paused) account");
  const [g9] = await rows<DeferredRow>(sql`SELECT subscription_status, trial_ends_at, trial_reused_at, trial_deferred_at, trial_deferred_cause, email_verified FROM users WHERE id = ${defG.id}`);
  assert.equal(g9.subscription_status, "trialing");
  assert.equal(g9.trial_deferred_at, null, "trial_deferred_at cleared");
  assert.equal(g9.trial_deferred_cause, null, "trial_deferred_cause cleared");
  assert.equal((await accountDeps.loadTrialState!(defG.id)).deferred, null, "the loaders: no longer deferred");
  const n9b = await historyCount();
  await fullyDeleteUser(defG.id);
  assert.equal(await historyCount(), n9b + 1, "once started, its deletion remembers the e-mail (it had a trial)");
  console.log("ok: the fresh trial starts a deferred account's trial (marker cleared); its deletion then remembers it");

  // ── 10. The override restarts the trial MINUTES (VP point 4), through the
  // CALL GATE on the loaded users row (inboundTrialRefusal, inbound.ts) ──────
  const userRowOf = async (uid: string) => (await db.select().from(users).where(eq(users.id, uid)).limit(1))[0];
  const gate = async (uid: string) => inboundTrialRefusal(await userRowOf(uid));
  // trial_restarted_at NULL (no fresh trial): the all-time count, as before.
  const plain = await signupPassword("plaincount@example.com", "vox");
  await db.execute(sql`INSERT INTO calls (user_id, duration_seconds) VALUES (${plain.id}, ${TRIAL_SECONDS_LIMIT + 60})`); // provoked: minutes used
  assert.equal((await userRowOf(plain.id)).trialRestartedAt, null);
  assert.deepEqual(await gate(plain.id), { trialSecondsUsed: TRIAL_SECONDS_LIMIT + 60, cause: "minutes" }, "NULL: every call counts (as before)");

  const mins = await signupPassword("minutes@example.com", "vox");
  // Provoked: the trial's 100 minutes used up (one calls row, before the override).
  await db.execute(sql`INSERT INTO calls (user_id, duration_seconds) VALUES (${mins.id}, ${TRIAL_SECONDS_LIMIT})`);
  await cleanupWithEmail();
  assert.equal((await userBy("minutes@example.com", "vox")).subscription_status, "trial_paused", "minutes used → the minutes pause");
  as(ADMIN);
  assert.equal((await res(await post(mins.id))).status, 200);
  const restarted = await userRowOf(mins.id);
  assert.ok(restarted.trialRestartedAt, "the override sets users.trial_restarted_at");
  assert.equal(await gate(mins.id), null, "the call gate lets it call: its count restarts at the override");
  assert.equal(await signupTrialSecondsUsed(restarted), 0);
  await cleanupWithEmail();
  assert.equal((await userBy("minutes@example.com", "vox")).subscription_status, "trialing", "NOT re-paused by the minutes rule");
  // Provoked: the minutes used up AGAIN after the override.
  await db.execute(sql`INSERT INTO calls (user_id, duration_seconds) VALUES (${mins.id}, ${TRIAL_SECONDS_LIMIT})`);
  assert.deepEqual(await gate(mins.id), { trialSecondsUsed: TRIAL_SECONDS_LIMIT, cause: "minutes" }, "the windowed count: only the calls after the override");
  await cleanupWithEmail();
  assert.equal((await userBy("minutes@example.com", "vox")).subscription_status, "trial_paused", "used again → paused again");
  console.log("ok: the call gate on the loaded row: NULL = all-time count; after an override only the calls since it; not re-paused until the minutes are used again");
  await assertLedgerOnSuiteClock("end of suite");
  console.log("ok: every alert ledger claim of the suite is on the suite's clock (no real-clock alert)");

  // ── 11. Neither new column reaches a worker payload ──────────────────────
  // Both columns set on `again` (reused at creation, restarted by the override);
  // `mins` restarted. The real config routes, every web origin.
  const leakWords = ["trialRestartedAt", "trial_restarted_at", "trialReusedAt", "trial_reused_at", "trialDeferredAt", "trial_deferred_at", "trialDeferredCause", "trial_deferred_cause"];
  const bothRow = await userRowOf(again.id);
  assert.ok(bothRow.trialReusedAt && bothRow.trialRestartedAt, "precondition: both columns set");
  // trial_reused_at equals trial_ends_at by construction (both = the creation instant), so only the
  // restart instants (the database clock, unlike any other field) are looked for as values.
  const stamps = [bothRow.trialRestartedAt!, restarted.trialRestartedAt!].map((d) => d.toISOString());
  const H = { "x-internal-secret": "mock-internal-secret" };
  const statuses: string[] = [];
  for (const uid of [again.id, mins.id]) {
    for (const [route, q] of [
      [agentConfigRoute, `userId=${uid}`],
      [sessionConfigRoute, `origin=web&userId=${uid}`],
      [sessionConfigRoute, `origin=call_me&userId=${uid}`],
    ] as const) {
      const r = await route.GET(new NextRequest(`http://localhost/x?${q}`, { headers: H }));
      const text = await r.text();
      statuses.push(`${r.status}`);
      for (const w of [...leakWords, ...stamps]) assert.ok(!text.includes(w), `a worker payload carries ${w} (${q})`);
    }
  }
  assert.ok(statuses.includes("200"), `at least one payload actually built (${statuses.join(",")})`);
  console.log(`ok: no worker payload carries trial_restarted_at / trial_reused_at (config + session-config web / call_me: ${statuses.join(",")})`);

  assert.ok(await historyCount() >= 3, "rows left for the dump check");
}

main()
  .finally(() => restoreAlertClock())
  .then(
    () => process.exit(0),
    (e) => {
      console.error(e);
      process.exit(1);
    },
  );

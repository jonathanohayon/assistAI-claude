// The minutes admin alert (cron/billing Phase 5, lib/minutes-admin-alerts.ts)
// against a THROWAWAY Postgres, through the REAL cron route and the REAL
// alertAdmins (its ledger included), with only the senders and the clock
// injected: nothing is ever sent.
//   1. a paid vox account: 99 % = nothing; 100 % = ONE alert (info); a re-run
//      = none; 200 % = ONE more (critical): exactly 2; re-runs = none; two
//      concurrent runs = none more;
//   2. a new period (the next paid month, 200 % at once) = ONE alert again,
//      whose text says both 100 % and 200 % were crossed;
//   3. a vox trial account past TRIAL_MINUTES_INCLUDED (100) = ONE alert;
//      at 03:00 Israel a 200 % crossing (critical) is sent at once, a 100 %
//      one (info) waits for the morning; AT-LEAST-ONCE: a send that delivers
//      nothing (alertAdmins false) or throws releases the run's claims, keeps
//      the failed event, and the next run alerts exactly once; a delivered
//      alert is never repeated;
//   4. a reception account at 300 % is never covered (no alert, no claim);
//   5. USAGE_WARNINGS_ENABLED unset: the admin alerts fire, no customer
//      e-mail (no usage_warnings row, no usage_warning_* event, no
//      usageWarnings key in the response);
//   6. no address / phone number in any alert or event;
//   7. fail-open: the candidate query throwing → the cron still answers 200;
//   8. the trial gate: a vox connect TRIAL account past 100 min is refused
//      (inbound session config 403 trial_exhausted, cause "minutes"); under
//      100 min it is not;
//   9. deleting an account with claim rows through the app's deletion path
//      (lib/release-user.ts fullyDeleteUser: self-service, admin and trial
//      cleanup) succeeds; its claim rows remain (app_settings, the uuid only)
//      and a later cron run neither errors nor sends anything for it.
// Mock data only (example.com). Run with:  bash scripts/minutes-admin-alert-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read from
// the shell.

import assert from "node:assert/strict";

const url = process.env.MINUTES_ALERT_DB_TEST_URL;
if (!url) {
  console.log("skip: minutes-admin-alert-db (no MINUTES_ALERT_DB_TEST_URL — see scripts/minutes-admin-alert-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /RESEND|TWILIO|WHATSAPP|EMAIL_FROM|OPENAI|REALTIME_API_KEY|ADMIN_ALERT|USAGE_WARNINGS/i.test(k))) {
  throw new Error("refusing to run with a provider env or the switch set");
}
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";

const H = 3_600_000;
const DAY = 24 * H;

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { alertAdmins } = await import("../../lib/alerts");
  const { isQuietHours } = await import("../../lib/monitoring-rules");
  const { minutesAdminAlertDeps, realMinutesAdminAlertDeps, setMinutesAlertDepsForTests } = await import("../../lib/minutes-admin-alerts-deps");
  const { GET } = await import("../../app/api/cron/billing/route");
  const { buildInboundConfig, DRY_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const { inboundTrialRefusal } = await import("../../lib/agent/session-config/trial-gate");
  const { fullyDeleteUser } = await import("../../lib/release-user");

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const count = async (q: ReturnType<typeof sql>) => Number((await rows<{ n: number }>(q))[0].n);

  // The suite clock, moved to the next hour outside quiet hours (23:00-07:00
  // Israel): the 100 % alert is info and waits at night.
  let T0 = Date.now();
  while (isQuietHours(new Date(T0))) T0 += H;
  let clock = T0;
  const iso = (ms: number) => new Date(T0 + ms).toISOString();

  // ─── Injected: the clock and the senders (the real alertAdmins + ledger) ─
  type Sent = { to: string; subject: string; body: string };
  const sent: Sent[] = [];
  let emailFails = false;
  const testDeps = {
    now: () => new Date(clock),
    alert: (args: Parameters<typeof realMinutesAdminAlertDeps.alert>[0]) =>
    alertAdmins(args, {
      emailRecipients: async () => ["admin@example.com"],
      whatsappRecipients: async () => [],
      sendEmail: async (to, msg) => {
        if (emailFails) return { ok: false };
        sent.push({ to, ...msg });
        await new Promise((r) => setTimeout(r, 5)); // widen the race window
        return { ok: true };
      },
      sendWhatsApp: async () => true,
      now: () => clock,
    }),
  };
  setMinutesAlertDepsForTests(testDeps);

  // ─── Fixtures ───────────────────────────────────────────────────────────
  const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const VOX_PAID = idOf(1);
  const VOX_TRIAL = idOf(2);
  const REC_PAID = idOf(3);
  const VOX_TRIAL_UNDER = idOf(4);
  const VOX_NIGHT = idOf(5);
  const VOX_RETRY = idOf(6);
  await db.execute(sql`DELETE FROM events`);
  await db.execute(sql`DELETE FROM users WHERE id::text LIKE '00000000-0000-4000-8000-%'`);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, site, display_name, subscription_status, subscription_plan, subscription_period, paid_until, trial_ends_at, products, locale, created_at) VALUES
    (${VOX_PAID}, 'vox-paid@example.com', 'x', 'user', 'vox', 'Owner vox paid', 'active', 'premium', 'monthly', ${iso(10 * DAY)}, NULL, '{"base":"connect","addons":[]}', 'he', ${iso(-60 * DAY)}),
    (${VOX_TRIAL}, 'vox-trial@example.com', 'x', 'user', 'vox', 'Owner vox trial', 'trialing', 'premium', 'monthly', NULL, ${iso(10 * DAY)}, '{"base":"connect","addons":[]}', 'fr', ${iso(-4 * DAY)}),
    (${REC_PAID}, 'reception@example.com', 'x', 'user', 'reception', 'Owner reception', 'active', 'premium', 'monthly', ${iso(10 * DAY)}, NULL, '{"base":"reception","addons":[]}', 'fr', ${iso(-60 * DAY)}),
    (${VOX_TRIAL_UNDER}, 'vox-trial-2@example.com', 'x', 'user', 'vox', 'Owner vox trial 2', 'trialing', 'premium', 'monthly', NULL, ${iso(10 * DAY)}, '{"base":"connect","addons":[]}', 'fr', ${iso(-4 * DAY)}),
    (${VOX_NIGHT}, 'vox-trial-3@example.com', 'x', 'user', 'vox', 'Owner vox trial 3', 'trialing', 'premium', 'monthly', NULL, ${iso(10 * DAY)}, '{"base":"connect","addons":[]}', 'fr', ${iso(-4 * DAY)}),
    (${VOX_RETRY}, 'vox-retry@example.com', 'x', 'user', 'vox', 'Owner vox retry', 'active', 'premium', 'monthly', ${iso(80 * DAY)}, NULL, '{"base":"connect","addons":[]}', 'fr', ${iso(-60 * DAY)})`);
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions) VALUES (${VOX_TRIAL}, 'x', 'x'), (${VOX_TRIAL_UNDER}, 'x', 'x')`);
  const addCall = (uid: string, seconds: number, product: string | null, at: string) =>
    db.execute(sql`INSERT INTO calls (user_id, from_number, to_number, duration_seconds, product, created_at) VALUES (${uid}, '+15550000103', '+15550000104', ${seconds}, ${product}, ${at})`);

  const call = async () => {
    const res = await GET(new NextRequest("http://localhost/api/cron/billing", { headers: { "x-internal-secret": "mock-internal-secret" } }));
    const body = (await res.json()) as Record<string, unknown>;
    return { status: res.status, body };
  };
  const claimsFor = (uid: string) => count(sql`SELECT count(*)::int AS n FROM app_settings WHERE key LIKE ${`minutes_over:${uid}:%`}`);
  const paidSent = () => sent.filter((s) => s.body.includes(VOX_PAID));

  // ─── 1. Paid vox: 99 / 100 / 200 % ────────────────────────────────────
  await addCall(VOX_PAID, 99 * 60, "connect", iso(-2 * DAY));
  await addCall(REC_PAID, 300 * 60 * 3, null, iso(-2 * DAY)); // far past any reception included minutes
  let r = await call();
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body).filter((k) => k !== "tookMs"), ["ok", "downgraded", "expired", "health"], "the response is unchanged");
  assert.equal(paidSent().length, 0, "99 % = nothing");

  await addCall(VOX_PAID, 60, "connect", iso(-2 * DAY)); // 100 %
  await call();
  assert.equal(paidSent().length, 1, "100 % = one alert");
  assert.match(paidSent()[0].subject, /^Vox account over 100% .*\(connect\)$/);
  assert.match(paidSent()[0].body, /used 100 of its 100 included minutes on connect/);
  assert.equal(paidSent()[0].to, "admin@example.com");
  await call();
  assert.equal(paidSent().length, 1, "re-run at 100 % = none");

  await addCall(VOX_PAID, 100 * 60, "connect", iso(-2 * DAY)); // 200 %
  await call();
  assert.equal(paidSent().length, 2, "100 then 200 = exactly 2 alerts");
  assert.match(paidSent()[1].subject, /^Vox account over 200% /);
  await call();
  clock += 2 * DAY; // far past the alertAdmins ledger window: the claim row alone dedupes
  await call();
  await Promise.all([call(), call(), call()]);
  assert.equal(paidSent().length, 2, "re-runs (later in the period, concurrent) = none");
  assert.equal(await claimsFor(VOX_PAID), 2);
  const sev = await rows<{ s: string }>(sql`SELECT metadata->>'severity' AS s FROM events WHERE event = 'admin_alert_sent' AND metadata->>'key' LIKE ${`minutes_over:${VOX_PAID}:%`} ORDER BY created_at`);
  assert.deepEqual(sev.map((x) => x.s), ["info", "critical"], "100 % = info, 200 % = critical");
  console.log("ok: paid vox 99 % none; 100 % one (info); 200 % one (critical) = exactly 2; re-runs and concurrent runs none");

  // ─── 2. A new period ───────────────────────────────────────────────────
  await db.execute(sql`UPDATE users SET paid_until = ${iso(40 * DAY)} WHERE id = ${VOX_PAID}`);
  clock = T0 + 35 * DAY;
  await addCall(VOX_PAID, 200 * 60, "connect", iso(33 * DAY));
  await call();
  assert.equal(paidSent().length, 3, "a new period alerts again");
  assert.match(paidSent()[2].subject, /^Vox account crossed 100% and 200% of its included minutes \(connect\)$/, "both crossed at once: ONE alert, naming both");
  assert.match(paidSent()[2].body, /crossed 100% and 200% since the last check/);
  await call();
  assert.equal(paidSent().length, 3);
  assert.equal(await claimsFor(VOX_PAID), 4, "both thresholds claimed in the new period");
  console.log("ok: a new period alerts again (one alert, 200, naming 100 and 200)");

  // ─── 3. Trial vox ──────────────────────────────────────────────────────
  await addCall(VOX_TRIAL, 101 * 60, "connect", iso(-1 * DAY));
  await addCall(VOX_TRIAL_UNDER, 50 * 60, "connect", iso(-1 * DAY));
  await call();
  await call();
  const trialSent = sent.filter((s) => s.body.includes(VOX_TRIAL));
  assert.equal(trialSent.length, 1, "trial past 100 min = one alert");
  assert.match(trialSent[0].subject, /^Vox trial account over 100% /);
  assert.match(trialSent[0].body, /used 101 of its 100 included minutes/);
  assert.equal(sent.filter((s) => s.body.includes(VOX_TRIAL_UNDER)).length, 0);
  console.log("ok: trial vox past TRIAL_MINUTES_INCLUDED = one alert; under = none");

  // ─── 3b. 03:00 Israel: 200 % at once, 100 % waits for the morning ─────
  const israelHour = (ms: number) =>
    Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23" }).format(new Date(ms)));
  let night = T0 + 65 * DAY;
  while (israelHour(night) !== 3) night += H;
  assert.ok(isQuietHours(new Date(night)));
  await db.execute(sql`UPDATE users SET paid_until = ${new Date(night + 5 * DAY).toISOString()} WHERE id = ${VOX_PAID}`);
  await addCall(VOX_PAID, 200 * 60, "connect", new Date(night - 2 * DAY).toISOString());
  await addCall(VOX_NIGHT, 110 * 60, "connect", iso(-1 * DAY));
  clock = night;
  await call();
  assert.equal(paidSent().length, 4, "200 % at 03:00 is sent at once");
  assert.match(paidSent()[3].subject, /crossed 100% and 200%/);
  assert.equal(sent.filter((s) => s.body.includes(VOX_NIGHT)).length, 0, "100 % at 03:00 waits");
  assert.equal(await claimsFor(VOX_NIGHT), 0, "nothing claimed for it at night");
  clock = night + 7 * H; // 10:00
  assert.ok(!isQuietHours(new Date(clock)));
  await call();
  const nightTrial = sent.filter((s) => s.body.includes(VOX_NIGHT));
  assert.equal(nightTrial.length, 1, "the morning tick sends the 100 % one");
  assert.match(nightTrial[0].subject, /over 100%/);
  assert.equal(paidSent().length, 4, "and no stale 100 % after the night's 200 %");
  const nightSev = await rows<{ k: string; s: string }>(sql`SELECT metadata->>'key' AS k, metadata->>'severity' AS s FROM events WHERE event = 'admin_alert_sent' AND metadata->>'key' LIKE 'minutes_over:%' ORDER BY created_at DESC LIMIT 2`);
  assert.deepEqual(nightSev.map((x) => x.s), ["info", "critical"], "the night one critical, the morning one info");
  console.log("ok: 03:00 Israel: 200 % (critical) sent at once naming both; 100 % (info) waits, sent at 10:00");

  // ─── 3c. At-least-once: a failed send releases the claims ─────────────
  const retrySent = () => sent.filter((s) => s.body.includes(VOX_RETRY));
  const failedEvents = () => count(sql`SELECT count(*)::int AS n FROM events WHERE event = 'minutes_over_alert_failed' AND user_id = ${VOX_RETRY}`);
  await addCall(VOX_RETRY, 200 * 60, "connect", iso(60 * DAY));
  // (a) alertAdmins delivers nothing (the e-mail provider fails): it returns false.
  emailFails = true;
  await call();
  emailFails = false;
  assert.equal(retrySent().length, 0);
  assert.equal(await claimsFor(VOX_RETRY), 0, "both claims (100 + 200) released");
  assert.equal(await failedEvents(), 1, "the failed event stays");
  clock += H; // the next hourly tick
  // The retry carries a 100 % (info) crossing, which quiet hours hold back:
  // keep the tick in the day, whatever the real time the suite runs at.
  while (isQuietHours(new Date(clock))) clock += H;
  await call();
  assert.equal(retrySent().length, 1, "the next run alerts exactly once");
  assert.match(retrySent()[0].subject, /crossed 100% and 200%/);
  assert.equal(await claimsFor(VOX_RETRY), 2, "the delivered alert keeps its claims");
  clock += H;
  await call();
  await Promise.all([call(), call()]);
  assert.equal(retrySent().length, 1, "a delivered alert is never repeated");
  // (b) the alert throws: same, in the next period.
  await db.execute(sql`UPDATE users SET paid_until = ${iso(110 * DAY)} WHERE id = ${VOX_RETRY}`);
  await addCall(VOX_RETRY, 120 * 60, "connect", iso(90 * DAY));
  clock = T0 + 95 * DAY;
  while (isQuietHours(new Date(clock))) clock += H;
  setMinutesAlertDepsForTests({
    ...testDeps,
    alert: async () => {
      throw new Error("mock send failure");
    },
  });
  await call();
  setMinutesAlertDepsForTests(testDeps);
  assert.equal(await claimsFor(VOX_RETRY), 2, "the throw released the new period's claim (the old period's 2 stay)");
  assert.equal(await failedEvents(), 2);
  clock += H;
  while (isQuietHours(new Date(clock))) clock += H; // same: an info retry waits for the day
  await call();
  await call();
  assert.equal(retrySent().length, 2, "the next run alerts exactly once");
  assert.match(retrySent()[1].subject, /over 100%/);
  assert.equal(await claimsFor(VOX_RETRY), 3);
  console.log("ok: at-least-once: send not delivered / throwing → claims released, failed event kept; next run alerts exactly once; delivered = no repeat");

  // ─── 4. Reception never ────────────────────────────────────────────────
  assert.equal(sent.filter((s) => s.body.includes(REC_PAID)).length, 0, "reception is not covered");
  assert.equal(await claimsFor(REC_PAID), 0);
  console.log("ok: a reception account at 300 %+ gets no alert, no claim");

  // ─── 5. USAGE_WARNINGS_ENABLED unset: no customer e-mail ──────────────
  assert.equal(process.env.USAGE_WARNINGS_ENABLED, undefined);
  assert.ok(sent.length >= 4, "the admin alerts fired with the switch unset");
  assert.ok(sent.every((s) => s.to === "admin@example.com"), "only the admin was written to");
  assert.equal(await count(sql`SELECT count(*)::int AS n FROM usage_warnings`), 0, "no customer warning claimed");
  assert.equal(await count(sql`SELECT count(*)::int AS n FROM events WHERE event LIKE 'usage_warning%'`), 0, "no customer warning sent");
  console.log("ok: USAGE_WARNINGS_ENABLED unset: admin alerts fire, no customer e-mail");

  // ─── 6. No address / number ────────────────────────────────────────────
  for (const s of sent) {
    assert.doesNotMatch(s.subject + s.body, /@|\+1555|Owner/, "no address, number or name in the alert");
  }
  assert.equal(await count(sql`SELECT count(*)::int AS n FROM events WHERE event LIKE 'minutes_over%' AND (message || coalesce(metadata::text, '')) ~ '@|\\+1555|Owner'`), 0, "none in the events");
  assert.ok((await count(sql`SELECT count(*)::int AS n FROM events WHERE event = 'minutes_over_alert_sent'`)) >= 4);
  console.log("ok: no address / number / name in any alert or event");

  // ─── 7. Fail-open ──────────────────────────────────────────────────────
  setMinutesAlertDepsForTests({
    ...testDeps,
    listAccounts: async () => {
      throw new TypeError("mock failure");
    },
  });
  r = await call();
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  setMinutesAlertDepsForTests(testDeps);
  console.log("ok: fail-open: the candidate query throwing, the cron answers 200 ok");

  // ─── 8. The trial gate applies to a vox connect trial account ─────────
  const cfg = (uid: string) => buildInboundConfig(new URLSearchParams({ userId: uid }), DRY_INBOUND_EFFECTS);
  const res = await cfg(VOX_TRIAL);
  assert.equal(res.status, 403);
  // The 403 body carries the account's call language (agent_configs.primary_language, default fr).
  assert.equal(await res.text(), JSON.stringify({ error: "trial_exhausted", language: "fr" }));
  const [u] = await rows<{ id: string; subscription_status: string; trial_ends_at: Date | null; role: string; site: string }>(sql`SELECT id, subscription_status, trial_ends_at, role, site FROM users WHERE id = ${VOX_TRIAL}`);
  assert.equal(u.site, "vox");
  const refusal = await inboundTrialRefusal({ id: u.id, subscriptionStatus: u.subscription_status, trialEndsAt: u.trial_ends_at ? new Date(u.trial_ends_at) : null, role: u.role, trialRestartedAt: null, paidUntil: null });
  assert.deepEqual(refusal, { trialSecondsUsed: 101 * 60, cause: "minutes" });
  const under = await cfg(VOX_TRIAL_UNDER);
  assert.notEqual(under.status, 403, "under 100 min the vox trial is served");
  // The seam resets to the real deps.
  setMinutesAlertDepsForTests(null);
  assert.equal(minutesAdminAlertDeps(), realMinutesAdminAlertDeps, "reset = the real deps");
  setMinutesAlertDepsForTests(testDeps);
  console.log(`ok: trial gate: vox connect trial past 100 min → 403 trial_exhausted (cause minutes); under → ${under.status}`);

  // ─── 9. Deleting an account that has claim rows ───────────────────────
  const claimsBefore = await claimsFor(VOX_PAID);
  assert.ok(claimsBefore >= 6, "the account has claim rows");
  const del = await fullyDeleteUser(VOX_PAID);
  assert.equal(del.email, "vox-paid@example.com", "the app's deletion path ran");
  assert.equal(del.release.failedCount, 0);
  assert.equal(await count(sql`SELECT count(*)::int AS n FROM users WHERE id = ${VOX_PAID}`), 0, "the account is gone");
  assert.equal(await count(sql`SELECT count(*)::int AS n FROM calls WHERE user_id = ${VOX_PAID}`), 0, "its calls cascaded");
  // What remains: the claim rows, holding only the uuid in the key and an ISO date as the value.
  const left = await rows<{ key: string; value: string }>(sql`SELECT key, value FROM app_settings WHERE key LIKE ${`minutes_over:${VOX_PAID}:%`}`);
  assert.equal(left.length, claimsBefore, "the claim rows remain (no FK: they are not the account)");
  for (const l of left) {
    assert.match(l.key, /^minutes_over:[0-9a-f-]{36}:connect:\d{4}-\d\d-\d\dT[\d:.]+Z:(100|200)$/);
    assert.ok(!Number.isNaN(Date.parse(l.value)) && !l.value.includes("@"), "the value is a date only");
  }
  const errors: string[] = [];
  const realError = console.error;
  console.error = (...a: unknown[]) => {
    errors.push(a.map(String).join(" "));
  };
  const sentBefore = sent.length;
  const failedBefore = await count(sql`SELECT count(*)::int AS n FROM events WHERE event = 'minutes_over_alert_failed'`);
  try {
    r = await call();
    await call();
  } finally {
    console.error = realError;
  }
  assert.equal(r.status, 200);
  assert.deepEqual(errors.filter((e) => /minutes-admin-alerts|cron\/billing/.test(e)), [], "the cron does not error on the orphan claims");
  assert.equal(sent.slice(sentBefore).filter((s) => s.body.includes(VOX_PAID)).length, 0, "nothing for the deleted account");
  assert.equal(await count(sql`SELECT count(*)::int AS n FROM events WHERE event = 'minutes_over_alert_failed'`), failedBefore, "no new failure");
  setMinutesAlertDepsForTests(null);
  console.log(`ok: deletion (fullyDeleteUser) with ${claimsBefore} claim rows succeeds; they remain (uuid + date only); later cron runs: 200, no error, nothing sent for it`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

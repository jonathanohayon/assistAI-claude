import { and, eq, gt, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { db } from "@/lib/db";
import { numberReleasedAtPause, releaseTrialEndedNumbers } from "@/lib/connectors/trial-end-number";
import { countUnresolvedClaimReleases } from "@/lib/connectors/number-claims";
import { calls, connectorNumberClaims, paymentOrders, phoneNumbers, users } from "@/lib/db/schema";
import { signupTrialSecondsUsed } from "@/lib/agent/session-config/trial-gate";
import { logEvent } from "@/lib/logger";
import { trialNumberReleaseFailedEvent, trialWarningFailedEvent } from "@/lib/provider-failure-events";
import { accountSite } from "@/lib/site-url";
import {
  isTrialNumberReleaseDue,
  isTrialPauseDue,
  SITES_WITHOUT_ACCOUNT_TRIAL,
  TRIAL_NUMBER_RELEASE_AFTER_MS,
  TRIAL_PAUSED_STATUS,
  TRIAL_SECONDS_LIMIT,
  TRIAL_WARNING_BEFORE_END_MS,
  trialExhaustionCause,
} from "@/lib/trial";
import { trialCleanupDeps } from "@/lib/trial-cleanup-deps";
import { orphanEventsSummary } from "@/lib/events/orphan-scrub";
import { orphanEventsScrubSafely } from "@/lib/events/orphan-scrub-run";
import { notTryAccount } from "@/lib/voice-try/predicate";
import { voiceTryCleanupSafely, voiceTrySummary } from "@/lib/voice-try/purge";
import { ccTryCleanupSafely } from "@/lib/cc-voice-try/purge";
import { recordTrialHistory } from "@/lib/trial-history";
import {
  parseTrialEndEmailSwitch,
  sendErrorClass,
  trialWarningDays,
} from "@/lib/trial-end-email";

// Cron : gère la fin de free trial pour tous les tenants en `trialing`.
//
// 2026-11 (14 days / 100 min, pause instead of delete):
//   1) Warning: trial_ends_at within 2 days, not yet ended and not yet
//      warned -> email with the REAL whole days left (0/1/2, local days in
//      Asia/Jerusalem, lib/trial-end-email.ts trialWarningDays), stamp
//      trial_warning_sent_at (idempotent). No switch.
//   2) Pause: trial_ends_at passed -> subscription_status = trial_paused.
//      NEVER deleted: data and number kept, calls refused until payment.
//      With TRIAL_END_EMAIL=on (off by default, lib/trial-end-email.ts):
//        - a trialing account whose all-time trial minutes are used up
//          (signupTrialSecondsUsed, the gate's count) is paused too, and its
//          trial_ends_at is set to the pause time (the trial ended then);
//        - every account that flips to trial_paused gets the "Tamara is
//          paused" e-mail ONCE: the conditional UPDATE ... WHERE status =
//          'trialing' RETURNING is the claim, so a re-run or a concurrent
//          run never sends twice. Sent after the flip; a failure is logged
//          (error class only), never retried, never reverts the pause.
//      With it off: exactly the previous behaviour (no minutes pause, no
//      e-mail).
//      ONE TRIAL PER VERIFIED E-MAIL (lib/trial-history.ts): every pause
//      (each path below) remembers the account's e-mail (keyed hash, per
//      site) right after the flip. Never throws: a failure alerts.
//   2b) Connector numbers (VP 04/12): a paused trial's connector-claim
//      number(s) are released at once (Phase 2b below), the connector kept.
//   3) Number release: 30 days after trial_ends_at (= the pause: the end of
//      the 14 days, or the minutes pause, which moves trial_ends_at to it)
//      -> Twilio number(s) released and unmapped; the account stays.
//   4) The vox real-voice try (#669, lib/voice-try/purge.ts): the try's
//      limiter ledgers pruned to their windows (every run), and the try
//      account's test calls and events older than 30 days (once a day, at
//      03 UTC, bounded). Fail-safe: a failure is one admin event
//      (voice_try_purge_failed), never a failed cron.
//   4b) The call-center demo's voice try (lib/cc-voice-try/purge.ts): its
//      ledgers pruned to their windows and its events older than 30 days
//      deleted, bounded, every run. Fail-safe (cc_voice_try_purge_failed).
//   5) The events left unscrubbed by accounts deleted before #706 (#708,
//      lib/events/orphan-scrub-run.ts): user-less events created before the
//      cutoff, content-gated (the #706 scrub; message blanked unless a known
//      admin class vouches for the name). ORPHAN_EVENTS_SCRUB=on writes EVERY
//      hour: passes of 5,000 rows (keyset-paged, ≤ 500-row autocommit
//      UPDATEs), up to 12 passes / 45 s of passes, and no new pass once this
//      route has run 60 s (from `startedAt`, passed in); one admin line
//      (orphan_events_scrub_run) per write run. Once drained, an app_settings
//      marker makes the hourly run ONE key read; the 04 UTC write run
//      re-verifies the whole scope daily. Anything else only counts,
//      once a day (04 UTC). Fail-safe: a failure is one admin event
//      (orphan_events_scrub_failed). The same step, same budget, also takes
//      scope B (user-less tenant / unclassified events of [cutoff,
//      2026-12-17T05:20Z): written between #706 and #818) and the
//      tenant_deleted rows of the pre-#840 shape (on the admin's row), each
//      with its own drained marker and its own count on both lines.
//
// Schedule (ops fact, not in any config file of this repo): a Railway cron
// service, `0 * * * *` (hourly), read in prod 2026-12-14.
// Admins and tenants with a HYP payment in progress are skipped. No trial
// e-mail (warning or paused) ever goes to an account with a PAID payment
// order: excluded in the selection and re-checked right before the send.
// Auth : INTERNAL_SECRET via header x-internal-secret (Railway scheduler).

export async function GET(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const startedAt = Date.now();
  const now = new Date();
  const trialEndEmail = parseTrialEndEmailSwitch(process.env.TRIAL_END_EMAIL);
  const warningCutoff = new Date(now.getTime() + TRIAL_WARNING_BEFORE_END_MS);

  // ─── Phase 1 : warnings ─────────────────────────────────────────────
  // Sélectionne les trialing dont trial_ends_at est dans la fenêtre
  // [now, now+2h] et qui n'ont pas encore été warned. Le lt(trialEndsAt,
  // warningCutoff) couvre aussi les users déjà expirés mais pas encore
  // supprimés — on leur envoie quand même un warning juste avant la
  // suppression Phase 2 (cas du tout premier tick après expiration).
  // 2026-11: an ended trial is no longer warned (gt now): the paused e-mail
  // covers it. Never an account with a paid order.
  const toWarn = await db
    .select({
      id: users.id,
      email: users.email,
      trialEndsAt: users.trialEndsAt,
      locale: users.locale,
      role: users.role,
      site: users.site,
      trialRestartedAt: users.trialRestartedAt,
    })
    .from(users)
    .where(
      and(
        accountTrialSite,
        eq(users.subscriptionStatus, "trialing"),
        isNotNull(users.trialEndsAt),
        lt(users.trialEndsAt, warningCutoff),
        gt(users.trialEndsAt, now),
        isNull(users.trialWarningSentAt),
        sql`not ${hasPaidOrderSql}`,
      ),
    );

  let warnedCount = 0; // e-mails tried, the failed ones included
  let warningsFailedCount = 0;
  for (const u of toWarn) {
    const warningDays = u.trialEndsAt ? trialWarningDays(u.trialEndsAt, now) : null;
    if (warningDays === null) continue; // ended meanwhile: the paused e-mail covers it
    // With the switch on, minutes used up = the trial ends now: Phase 2
    // pauses it and sends the paused e-mail instead.
    if (trialEndEmail === "on" && (await signupTrialSecondsUsed(u)) >= TRIAL_SECONDS_LIMIT) continue;
    if (!trialCleanupDeps.mayEmail({ hasPaidOrder: await hasPaidOrder(u.id), role: u.role })) continue;
    // Récupère un numéro associé pour le mettre dans l'email (best-effort).
    const [pn] = await db
      .select({ phoneNumber: phoneNumbers.phoneNumber })
      .from(phoneNumbers)
      .where(eq(phoneNumbers.userId, u.id))
      .limit(1);

    const minutesLeft = u.trialEndsAt
      ? Math.max(0, Math.round((u.trialEndsAt.getTime() - now.getTime()) / 60000))
      : 0;
    const res = await trialCleanupDeps.sendWarning(u.email, {
      phoneNumber: pn?.phoneNumber ?? null,
      minutesLeft,
      locale: u.locale,
      warningDays,
      site: accountSite(u.site),
    });

    if (res.ok) {
      // Stamp même en fallback console_log : on n'a aucun moyen de savoir
      // si Resend manque vraiment ou si c'est un test — mieux vaut ne
      // pas spammer (le warning ne se redéclenchera plus de toute façon).
      await db
        .update(users)
        .set({ trialWarningSentAt: now })
        .where(eq(users.id, u.id));
      warnedCount++;
      await logEvent({
        source: "auth",
        event: "trial_warning_sent",
        message: `Trial warning envoyé à ${u.id} (expire dans ${minutesLeft} min)`,
        userId: u.id,
        metadata: { minutesLeft, warningDays, tenantLine: pn?.phoneNumber ?? null, emailId: res.id },
      });
    } else {
      warnedCount++;
      warningsFailedCount++;
      await logEvent({
        source: "auth",
        event: "trial_warning_failed",
        level: "error",
        userId: u.id,
        // A closed outcome, never the e-mail supplier's text (lib/provider-failure-events.ts).
        ...trialWarningFailedEvent(u.id, res.error),
      });
    }
  }

  // ─── Phase 2 : pause (never delete) ──────────────────────────────────
  // 2026-11: an ended trial is PAUSED. Data and number are kept; calls are
  // refused (isTrialExhausted -> /api/agent/config 403 trial_exhausted). The
  // customer can pay any time and the same agent comes back.
  const toPause = await db
    .select({ id: users.id, email: users.email, role: users.role, trialEndsAt: users.trialEndsAt, subscriptionStatus: users.subscriptionStatus })
    .from(users)
    .where(
      and(
        accountTrialSite,
        eq(users.subscriptionStatus, "trialing"),
        isNotNull(users.trialEndsAt),
        lte(users.trialEndsAt, now),
        // A HYP payment in progress: never pause a tenant that is paying.
        or(isNull(users.deletionLockedUntil), lte(users.deletionLockedUntil, now)),
      ),
    );
  let pausedCount = 0;
  const pausedEmailed: string[] = [];
  // Phase 2b's counters: an account paused by THIS run (switch on) has its
  // connector number released right after the flip, BEFORE its paused e-mail
  // (which then says so: numberReleasedAtPause); the others in Phase 2b.
  let connectorNumbersReleased = 0;
  let connectorNumbersReleaseFailed = 0;
  const releaseBeforeEmail = async (acc: FlippedAccount) => {
    if (acc.hasPaidOrder) return; // as Phase 2b: an account with a paid order keeps it
    const r = await releaseTrialEndedNumbers(acc.id);
    connectorNumbersReleased += r.released;
    connectorNumbersReleaseFailed += r.failed;
  };
  let pausedForMinutesCount = 0;
  for (const u of toPause) {
    if (!isTrialPauseDue({ ...u, now })) continue; // admins, re-checked in code
    if (trialEndEmail !== "on") {
      // Switch off: the previous behaviour, byte for byte.
      await db
        .update(users)
        .set({ subscriptionStatus: TRIAL_PAUSED_STATUS })
        .where(and(eq(users.id, u.id), eq(users.subscriptionStatus, "trialing")));
      pausedCount++;
      await logEvent({
        source: "auth",
        event: "trial_paused",
        message: "trial_paused",
        userId: u.id,
        metadata: { trialEndsAt: u.trialEndsAt },
      });
      await recordTrialHistory(u.id, "trial_end");
      continue;
    }
    const flipped = await claimTrialPause(u.id, {});
    if (!flipped) continue; // another run paused it (and owns its e-mail)
    pausedCount++;
    await logEvent({
      source: "auth",
      event: "trial_paused",
      message: "trial_paused",
      userId: u.id,
      metadata: { trialEndsAt: u.trialEndsAt, cause: "time" },
    });
    await recordTrialHistory(u.id, "trial_end");
    await releaseBeforeEmail(flipped);
    if (await sendPausedEmailOnce(flipped)) pausedEmailed.push(u.email);
  }

  // Minutes used up before the end date (switch on only): the trial ends now.
  // Prefiltered in SQL, then decided by the gate's own count and predicate
  // (signupTrialSecondsUsed + trialExhaustionCause = "minutes").
  if (trialEndEmail === "on") {
    const toPauseForMinutes = await db
      .select({ id: users.id, email: users.email, role: users.role, trialEndsAt: users.trialEndsAt, subscriptionStatus: users.subscriptionStatus, trialRestartedAt: users.trialRestartedAt })
      .from(users)
      .where(
        and(
          accountTrialSite,
          eq(users.subscriptionStatus, "trialing"),
          or(isNull(users.role), ne(users.role, "admin")),
          or(isNull(users.trialEndsAt), gt(users.trialEndsAt, now)),
          or(isNull(users.deletionLockedUntil), lte(users.deletionLockedUntil, now)),
          // A paid order on a still-trialing account is an activation in
          // flight: never newly paused (nor e-mailed) for minutes.
          sql`not ${hasPaidOrderSql}`,
          sql`(select coalesce(sum(${calls.durationSeconds}), 0) from ${calls} where ${calls.userId} = ${users.id}) >= ${TRIAL_SECONDS_LIMIT}`,
        ),
      );
    for (const u of toPauseForMinutes) {
      const trialSecondsUsed = await signupTrialSecondsUsed(u);
      const cause = trialExhaustionCause({ ...u, trialSecondsUsed, now });
      if (cause !== "minutes") continue;
      // trial_ends_at moves to the pause: the trial ended now, the billing
      // page's "paused since" and Phase 3's 30 days count from here.
      const flipped = await claimTrialPause(u.id, { trialEndsAt: now });
      if (!flipped) continue;
      pausedCount++;
      pausedForMinutesCount++;
      await logEvent({
        source: "auth",
        event: "trial_paused",
        message: "trial_paused",
        userId: u.id,
        metadata: { trialEndsAt: now, previousTrialEndsAt: u.trialEndsAt, cause: "minutes", trialSecondsUsed },
      });
      await recordTrialHistory(u.id, "trial_end");
      await releaseBeforeEmail(flipped);
    if (await sendPausedEmailOnce(flipped)) pausedEmailed.push(u.email);
    }
  }

  // ─── Phase 2b : connector numbers of an ended trial (VP 04/12) ───────
  // A number bought through a connector claim (lib/connectors/numbers.ts)
  // is the trial's ONE number (lib/connectors/number-entitlement.ts): when
  // the trial ends unpaid (paused, by time or minutes), it is released NOW,
  // not after Phase 3's 30 days, through the connector delete's own path
  // (releaseAccountClaims: provider release + LiveKit removal + claim
  // "released"; a failure stays "releasing" + one admin alert, retried by
  // the hourly connector-numbers cleanup). The connector itself stays,
  // numberless. Every paused account still holding an active claim, so a
  // run that crashed half-way is caught by the next one. Admins, a HYP
  // payment in progress (deletion lock) and an account with a PAID order
  // are skipped; the pause is re-checked under the account lock.
  const pausedWithClaims = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(
      and(
        accountTrialSite,
        eq(users.subscriptionStatus, TRIAL_PAUSED_STATUS),
        or(isNull(users.role), ne(users.role, "admin")),
        or(isNull(users.deletionLockedUntil), lte(users.deletionLockedUntil, now)),
        sql`not ${hasPaidOrderSql}`,
        sql`exists (select 1 from ${connectorNumberClaims} where ${connectorNumberClaims.userId} = ${users.id} and ${connectorNumberClaims.status} = 'active')`,
      ),
    );
  for (const u of pausedWithClaims) {
    const r = await releaseTrialEndedNumbers(u.id);
    connectorNumbersReleased += r.released;
    connectorNumbersReleaseFailed += r.failed;
  }

  // ─── Phase 3 : number release after 30 days paused ───────────────────
  // The number costs money every month: after TRIAL_NUMBER_RELEASE_AFTER_MS
  // paused it goes back to Twilio (and leaves the LiveKit trunk). The account
  // and its data stay; if the customer pays later, a new number is provisioned.
  const releaseBefore = new Date(now.getTime() - TRIAL_NUMBER_RELEASE_AFTER_MS);
  const toRelease = await db
    .select({ id: users.id, email: users.email, role: users.role, trialEndsAt: users.trialEndsAt, subscriptionStatus: users.subscriptionStatus })
    .from(users)
    .where(
      and(
        accountTrialSite,
        eq(users.subscriptionStatus, TRIAL_PAUSED_STATUS),
        isNotNull(users.trialEndsAt),
        lte(users.trialEndsAt, releaseBefore),
        or(isNull(users.deletionLockedUntil), lte(users.deletionLockedUntil, now)),
      ),
    );
  let numbersReleasedCount = 0; // accounts
  const legacyDueIds: string[] = [];
  for (const u of toRelease) {
    if (!isTrialNumberReleaseDue({ ...u, now })) continue;
    const [hasNumber] = await db
      .select({ id: phoneNumbers.id })
      .from(phoneNumbers)
      .where(eq(phoneNumbers.userId, u.id))
      .limit(1);
    if (!hasNumber) continue; // already released
    legacyDueIds.push(u.id);
    try {
      const r = await trialCleanupDeps.releaseNumbers(u.id);
      if (r.failedCount === 0) {
        await db.delete(phoneNumbers).where(eq(phoneNumbers.userId, u.id));
      }
      numbersReleasedCount++;
      await logEvent({
        source: "auth",
        event: "trial_number_released",
        message: "trial_number_released",
        level: r.failedCount ? "warn" : "info",
        userId: u.id,
        // Audit row (lib/events/audit-events.ts): counts only; each failure is its own
        // twilio_number_release_failed { sid } row (lib/release-user.ts).
        metadata: { released: r.releasedCount, failed: r.failedCount },
      });
    } catch (e) {
      await logEvent({
        source: "auth",
        event: "trial_number_release_failed",
        level: "error",
        userId: u.id,
        // A closed outcome, never the provider's text (lib/provider-failure-events.ts).
        ...trialNumberReleaseFailedEvent(u.id, e),
      });
    }
  }

  // ─── Unresolved number releases (VP 17/12) ───────────────────────────
  // Every hour, how many numbers are still NOT released after a failure:
  //   - claims: connector numbers (connector_number_claims "releasing", or
  //     "failed" with a SID and no released_at), any account, deleted ones
  //     included (the claim rows outlive the account);
  //   - legacy: phone_numbers rows of the accounts Phase 3 just tried to
  //     release that are STILL there (Phase 3 deletes them only when every
  //     release succeeded). A DELETED account's legacy failure is not
  //     counted: its phone_numbers rows are gone with it and only its
  //     twilio_number_release_failed { sid } event remains (counting those
  //     hourly would scan the events table: no index on the name).
  // Fail-open: a DB error gives "failed", the run goes on.
  const unresolvedNumberReleases = await unresolvedNumberReleasesSafely(legacyDueIds);

  // ─── Phase 4 : the vox try's cleanup (#669) ──────────────────────────
  // Never throws, whatever happens inside (voiceTryCleanupSafely catches and
  // reports voice_try_purge_failed): this HOURLY run always answers. The try
  // account is never touched by Phases 1-3 (accountTrialSite excludes it).
  const voiceTryRun = await voiceTryCleanupSafely(now);
  // The detail block keeps its previous shape (the counts only); the step states feed the summary fields.
  const voiceTry = { calls: voiceTryRun.calls, events: voiceTryRun.events, ledgerEntries: voiceTryRun.ledgerEntries, failed: voiceTryRun.failed };

  // ─── Phase 4b : the call-center demo's voice try ─────────────────────
  // Never throws (a failed step is one cc_voice_try_purge_failed event).
  const ccVoiceTry = await ccTryCleanupSafely(now);

  // ─── Phase 5 : pre-#706 orphan events (#708) ─────────────────────────
  // Never throws (orphanEventsScrubSafely reports orphan_events_scrub_failed).
  // `startedAt`: the route's own start, so the step's route budget counts the phases above.
  const orphanEvents = orphanEventsSummary(await orphanEventsScrubSafely(now, startedAt));

  return NextResponse.json({
    ok: true,
    // Counts only: the caller prints this answer in its own logs.
    warnedCount,
    warningsFailedCount,
    pausedCount,
    numbersReleasedCount,
    // #689: the try's two steps, ALWAYS (0 when none; "skipped" outside the history hour; "failed" on a failure).
    ...voiceTrySummary(voiceTryRun),
    // #708: ALWAYS, one string (counts only): "orphan events: skipped" when it does not run (count-only outside its hour).
    orphanEvents,
    // VP 17/12: ALWAYS, the numbers still unreleased after a failure (counts only), or "failed".
    unresolvedNumberReleases,
    elapsedMs: Date.now() - startedAt,
    // Only when a connector number was due (Phase 2b), so the response is otherwise the previous one.
    ...(connectorNumbersReleased + connectorNumbersReleaseFailed > 0 ? { connectorNumbersReleased, connectorNumbersReleaseFailed } : {}),
    // Only with the switch on, so the off response is the previous one.
    ...(trialEndEmail === "on" ? { pausedForMinutesCount, pausedEmailedCount: pausedEmailed.length } : {}),
    // Only when the try's cleanup did something, so the response is otherwise the previous one.
    ...(voiceTry.calls + voiceTry.events + voiceTry.ledgerEntries + voiceTry.failed > 0 ? { voiceTry } : {}),
    ...(ccVoiceTry.events + ccVoiceTry.ledgerEntries + ccVoiceTry.failed > 0 ? { ccVoiceTry } : {}),
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────

/** The hourly count of numbers still unreleased after a failure (see Phase "Unresolved number releases"). Never throws. */
async function unresolvedNumberReleasesSafely(legacyDueIds: readonly string[]): Promise<{ claims: number; legacy: number } | "failed"> {
  try {
    const claims = await countUnresolvedClaimReleases();
    let legacy = 0;
    if (legacyDueIds.length > 0) {
      const [r] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(phoneNumbers)
        .where(inArray(phoneNumbers.userId, [...legacyDueIds]));
      legacy = Number(r?.n ?? 0);
    }
    return { claims, legacy };
  } catch {
    return "failed";
  }
}

/**
 * SITE10: only accounts the ACCOUNT trial applies to (lib/trial.ts
 * SITE_TRIAL_RULES): a leads account's one trial is its sales trial (the
 * dispatcher's cap), so this cron never warns, pauses or releases it.
 * Reception and vox: every row, as before, EXCEPT the vox try account
 * (#669, lib/voice-try/account.ts): it has no trial, never e-mailed, paused
 * or released.
 */
const accountTrialSite = and(notInArray(users.site, [...SITES_WITHOUT_ACCOUNT_TRIAL]), notTryAccount(users.id));

/** SQL: this users row has a PAID payment order (any kind, legacy or multi-line). */
const hasPaidOrderSql = sql`exists (select 1 from ${paymentOrders} where ${paymentOrders.userId} = ${users.id} and ${paymentOrders.status} = 'paid')`;

/** A fresh read, right before a send: does this account have a paid order? */
async function hasPaidOrder(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: paymentOrders.id })
    .from(paymentOrders)
    .where(and(eq(paymentOrders.userId, userId), eq(paymentOrders.status, "paid")))
    .limit(1);
  return !!row;
}

interface FlippedAccount {
  id: string;
  email: string;
  locale: string | null;
  role: string | null;
  /** users.site (SITE4). */
  site: string;
  hasPaidOrder: boolean;
}

/**
 * The claim: trialing -> trial_paused in ONE conditional UPDATE. Only the run
 * whose UPDATE actually flipped the row gets it back (and sends the e-mail);
 * a re-run or a concurrent run gets null.
 */
async function claimTrialPause(userId: string, extra: { trialEndsAt?: Date }): Promise<FlippedAccount | null> {
  const [row] = await db
    .update(users)
    .set({ subscriptionStatus: TRIAL_PAUSED_STATUS, ...extra })
    .where(and(eq(users.id, userId), eq(users.subscriptionStatus, "trialing")))
    .returning({
      id: users.id,
      email: users.email,
      locale: users.locale,
      role: users.role,
      site: users.site,
      hasPaidOrder: sql<boolean>`${hasPaidOrderSql}`,
    });
  return row ?? null;
}

/**
 * The paused e-mail, once, after the flip (already committed). Skipped for a
 * paid account: first by the flip's own RETURNING (the claim selects it),
 * then by the guard on a fresh read right before the send. A failure is logged
 * with its error class only, never retried: the flip is the claim, so no
 * later run sends it, and the pause stays.
 */
async function sendPausedEmailOnce(acc: FlippedAccount): Promise<boolean> {
  if (acc.hasPaidOrder) return false; // the selection: read by the claim itself
  if (!trialCleanupDeps.mayEmail({ hasPaidOrder: await hasPaidOrder(acc.id), role: acc.role })) return false;
  let ok = false;
  let errorClass = "unknown";
  try {
    const [pn] = await db
      .select({ phoneNumber: phoneNumbers.phoneNumber })
      .from(phoneNumbers)
      .where(eq(phoneNumbers.userId, acc.id))
      .limit(1);
    const res = await trialCleanupDeps.sendPaused(acc.email, {
      phoneNumber: pn?.phoneNumber ?? null,
      locale: acc.locale,
      site: accountSite(acc.site),
      // The SAME predicate as the vox billing page (lib/connectors/trial-end-number.ts).
      numberReleasedAtPause: await numberReleasedAtPause(acc.id),
    });
    ok = res.ok;
    if (!res.ok) errorClass = sendErrorClass(res.error);
  } catch (e) {
    errorClass = sendErrorClass(e);
  }
  await logEvent({
    source: "auth",
    event: ok ? "trial_paused_email_sent" : "trial_paused_email_failed",
    message: ok
      ? `E-mail de pause d'essai envoyé au compte ${acc.id}`
      : `Échec de l'e-mail de pause d'essai pour le compte ${acc.id} (${errorClass}), non renvoyé`,
    level: ok ? "info" : "error",
    userId: acc.id,
    metadata: ok ? {} : { errorClass },
  });
  return ok;
}

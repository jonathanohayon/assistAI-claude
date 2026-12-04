// An ADMIN alert (ours, lib/alerts.ts alertAdmins) when a vox account crosses
// 100 % and again 200 % of its included minutes in a period. PURE parts + the
// runner with every effect INJECTED (no lib/db here: the real deps are
// lib/minutes-admin-alerts-deps.ts), so the thresholds, the dedupe and the
// copy are tested without a database or a sender.
//
// Rules:
//   - ALWAYS on: independent of USAGE_WARNINGS_ENABLED (that switch governs
//     the CUSTOMER's e-mails only, lib/usage-warnings.ts);
//   - vox accounts only (users.site = "vox", the connect product); a
//     reception / leads account is never covered;
//   - paid: subscription_status "active" with a paid_until and a valid
//     products record: per owned entry, the period and the included minutes
//     of the customer warnings (lib/usage-warnings-deps.ts usageFor);
//   - trial (trialing / trial_paused, non-admin): the trial is ONE period
//     (from the account's creation), included = TRIAL_MINUTES_INCLUDED, used =
//     what the trial gate counts (all-time calls seconds);
//   - once per account × entry × period × threshold: a claim row keyed
//     `minutes_over:<account>:<entry>:<periodStart>:<100|200>`, inserted
//     BEFORE alerting (a lost claim = another run alerts);
//   - AT-LEAST-ONCE (VP): when the send FAILS (alertAdmins throws or returns
//     false = nothing delivered), every claim this run took for that
//     account / entry / period is RELEASED, so the next run retries; the
//     minutes_over_alert_failed event stays. A delivered alert keeps its
//     claims (no repeat). A quiet-hours deferral is never a failure: the
//     runner decides it BEFORE claiming (severity + quiet hours at `now`)
//     and never calls alertAdmins for it. alertAdmins' own quiet-hours
//     false can then only come from the seconds between the two clocks at
//     23:00; it is handled as a failure (claims released, retried next
//     tick: nothing sent, nothing lost). One run crossing
//     both claims both and sends ONE alert, for 200, whose text says both
//     were crossed;
//   - severity (VP): 100 % = "info", waits outside quiet hours (23:00-07:00
//     Israel: nothing claimed at night, the morning tick alerts); 200 % =
//     "critical", sent at any hour. A 200 % alert sent at night also claims
//     100, so the morning never sends a stale 100 % one;
//   - the alert names the account id, the entry, the used / included
//     minutes: no address, no phone number, no name.

import type { LogEvent } from "./logger";
import { type AlertSeverity, shouldDeliver } from "./monitoring-rules";
import type { ProductEntry } from "./product-values";

export const ADMIN_MINUTES_THRESHOLDS = [100, 200] as const;
export type AdminMinutesThreshold = (typeof ADMIN_MINUTES_THRESHOLDS)[number];

/**
 * The ledger window of alertAdmins. The claim row is the dedupe; the ledger
 * only absorbs a burst. It MUST stay shorter than the cron interval (hourly):
 * alertAdmins records its ledger slot before sending, so a longer window
 * would block the retry of a failed send.
 */
export const MINUTES_OVER_DEDUP_MS = 5 * 60 * 1000;

/** The thresholds crossed by `usedSeconds` out of `includedMinutes` (none when 0 included). */
export function adminThresholdsCrossed(usedSeconds: number, includedMinutes: number): AdminMinutesThreshold[] {
  if (!(includedMinutes > 0)) return [];
  const included = includedMinutes * 60;
  return ADMIN_MINUTES_THRESHOLDS.filter((t) => usedSeconds * 100 >= included * t);
}

export function minutesOverKey(userId: string, entry: ProductEntry, periodStart: Date, threshold: AdminMinutesThreshold): string {
  return `minutes_over:${userId}:${entry}:${periodStart.toISOString()}:${threshold}`;
}

export function minutesOverSeverity(threshold: AdminMinutesThreshold): AlertSeverity {
  return threshold === 200 ? "critical" : "info";
}

export type MinutesOverInput = {
  userId: string;
  kind: "paid" | "trial";
  entry: ProductEntry;
  threshold: AdminMinutesThreshold;
  /** Every threshold this alert reports (claimed in the same run), ascending; default [threshold]. */
  crossed?: AdminMinutesThreshold[];
  usedMinutes: number;
  includedMinutes: number;
  periodStart: Date;
};

/** The alert: account id, entry, used / included minutes. Never an address, a number or a name. */
export function minutesOverAlert(i: MinutesOverInput): { subject: string; body: string } {
  const who = i.kind === "trial" ? "Vox trial account" : "Vox account";
  const crossed = i.crossed && i.crossed.length > 0 ? i.crossed : [i.threshold];
  const both = crossed.length > 1;
  const pct = crossed.map((t) => `${t}%`).join(" and ");
  return {
    subject: both
      ? `${who} crossed ${pct} of its included minutes (${i.entry})`
      : `${who} over ${i.threshold}% of its included minutes (${i.entry})`,
    body:
      `Account ${i.userId} (${i.kind}) has used ${i.usedMinutes} of its ${i.includedMinutes} included minutes ` +
      `on ${i.entry} (crossed ${pct}${both ? " since the last check" : ""}), period from ${i.periodStart.toISOString()}.\n` +
      (i.kind === "trial"
        ? "The trial gate refuses calls past the included minutes."
        : "Paid accounts keep being answered past their included minutes (billed as overage)."),
  };
}

// ──────────────────────────────────────────────────────────────────────
//   Runner
// ──────────────────────────────────────────────────────────────────────

export type MinutesAccount = { id: string; kind: "paid" | "trial" };
export type MinutesEntryUsage = { entry: ProductEntry; usedSeconds: number; usedMinutes: number; includedMinutes: number };

export type MinutesAdminAlertDeps = {
  now: () => Date;
  /** vox accounts, paid or on the sign-up trial (the query keeps site = vox). */
  listAccounts: () => Promise<MinutesAccount[]>;
  /** The account's current period and its per-entry usage (owned entries only). */
  usageFor: (a: MinutesAccount, now: Date) => Promise<{ periodStart: Date; entries: MinutesEntryUsage[] }>;
  /** true = this run owns the claim (row inserted); false = already claimed. */
  claim: (key: string, now: Date) => Promise<boolean>;
  /** Deletes these claim rows (a failed send: the next run retries). */
  release: (keys: string[]) => Promise<void>;
  /** true = delivered (alertAdmins' return); false or a throw = failed. */
  alert: (args: { key: string; subject: string; body: string; dedupMs: number; severity: AlertSeverity }) => Promise<boolean>;
  logEvent: (e: LogEvent) => Promise<unknown>;
};

export type MinutesAdminAlertsResult = { accounts: number; claimed: number; alerted: number; deferred: number; failed: number; released: number };

export async function runMinutesAdminAlerts(deps: MinutesAdminAlertDeps): Promise<MinutesAdminAlertsResult> {
  const out: MinutesAdminAlertsResult = { accounts: 0, claimed: 0, alerted: 0, deferred: 0, failed: 0, released: 0 };
  const now = deps.now();
  for (const a of await deps.listAccounts()) {
    out.accounts++;
    try {
      const { periodStart, entries } = await deps.usageFor(a, now);
      for (const e of entries) {
        const crossed = adminThresholdsCrossed(e.usedSeconds, e.includedMinutes);
        // Quiet hours: an info threshold waits (nothing claimed, the first
        // tick after 07:00 alerts). A deliverable higher threshold (200 %,
        // critical) takes every lower one with it, so none is sent later.
        const deliverable = crossed.filter((t) => shouldDeliver(minutesOverSeverity(t), now));
        const top = deliverable.at(-1);
        const toClaim = top === undefined ? [] : crossed.filter((t) => t <= top);
        out.deferred += crossed.length - toClaim.length;
        const won: AdminMinutesThreshold[] = [];
        for (const t of toClaim) {
          if (await deps.claim(minutesOverKey(a.id, e.entry, periodStart, t), now)) won.push(t);
        }
        out.claimed += won.length;
        if (won.length === 0) continue;
        const threshold = won[won.length - 1];
        const key = minutesOverKey(a.id, e.entry, periodStart, threshold);
        const msg = minutesOverAlert({
          userId: a.id,
          kind: a.kind,
          entry: e.entry,
          threshold,
          crossed: won,
          usedMinutes: e.usedMinutes,
          includedMinutes: e.includedMinutes,
          periodStart,
        });
        let ok = false;
        try {
          ok = (await deps.alert({ key, ...msg, dedupMs: MINUTES_OVER_DEDUP_MS, severity: minutesOverSeverity(threshold) })) === true;
        } catch {
          ok = false;
        }
        if (ok) out.alerted++;
        else {
          out.failed++;
          // At-least-once: give back every claim this run took here.
          const keys = won.map((t) => minutesOverKey(a.id, e.entry, periodStart, t));
          try {
            await deps.release(keys);
            out.released += keys.length;
          } catch (err) {
            console.error("[minutes-admin-alerts] release failed:", (err as Error)?.name ?? "Error");
          }
        }
        await deps.logEvent({
          source: "admin",
          event: ok ? "minutes_over_alert_sent" : "minutes_over_alert_failed",
          message: `Admin alert: vox ${a.kind} account over ${threshold}% (${e.entry})`,
          level: ok ? "info" : "warn",
          userId: a.id,
          metadata: { entry: e.entry, threshold, periodStart: periodStart.toISOString(), claimed: won },
        });
      }
    } catch (err) {
      // One account never stops the others; the error class only.
      out.failed++;
      console.error("[minutes-admin-alerts] account failed:", (err as Error)?.name ?? "Error");
    }
  }
  return out;
}

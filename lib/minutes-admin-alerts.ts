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
//     BEFORE alerting (a lost claim = another run alerts). One run crossing
//     both claims both and sends ONE alert, for 200;
//   - severity: 100 % = "info", 200 % = "warning": both wait outside quiet
//     hours (23:00-07:00 Israel). During quiet hours NOTHING is claimed, so
//     the morning tick alerts;
//   - the alert names the account id, the entry, the used / included
//     minutes: no address, no phone number, no name.

import type { LogEvent } from "./logger";
import { type AlertSeverity, shouldDeliver } from "./monitoring-rules";
import type { ProductEntry } from "./product-values";

export const ADMIN_MINUTES_THRESHOLDS = [100, 200] as const;
export type AdminMinutesThreshold = (typeof ADMIN_MINUTES_THRESHOLDS)[number];

/** The ledger window of alertAdmins (a second guard: the claim row is the dedupe). */
export const MINUTES_OVER_DEDUP_MS = 24 * 60 * 60 * 1000;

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
  return threshold === 200 ? "warning" : "info";
}

export type MinutesOverInput = {
  userId: string;
  kind: "paid" | "trial";
  entry: ProductEntry;
  threshold: AdminMinutesThreshold;
  usedMinutes: number;
  includedMinutes: number;
  periodStart: Date;
};

/** The alert: account id, entry, used / included minutes. Never an address, a number or a name. */
export function minutesOverAlert(i: MinutesOverInput): { subject: string; body: string } {
  const who = i.kind === "trial" ? "Vox trial account" : "Vox account";
  return {
    subject: `${who} over ${i.threshold}% of its included minutes (${i.entry})`,
    body:
      `Account ${i.userId} (${i.kind}) has used ${i.usedMinutes} of its ${i.includedMinutes} included minutes ` +
      `on ${i.entry} (≥ ${i.threshold}%), period from ${i.periodStart.toISOString()}.\n` +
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
  alert: (args: { key: string; subject: string; body: string; dedupMs: number; severity: AlertSeverity }) => Promise<boolean>;
  logEvent: (e: LogEvent) => Promise<unknown>;
};

export type MinutesAdminAlertsResult = { accounts: number; claimed: number; alerted: number; deferred: number; failed: number };

export async function runMinutesAdminAlerts(deps: MinutesAdminAlertDeps): Promise<MinutesAdminAlertsResult> {
  const out: MinutesAdminAlertsResult = { accounts: 0, claimed: 0, alerted: 0, deferred: 0, failed: 0 };
  const now = deps.now();
  for (const a of await deps.listAccounts()) {
    out.accounts++;
    try {
      const { periodStart, entries } = await deps.usageFor(a, now);
      for (const e of entries) {
        const crossed = adminThresholdsCrossed(e.usedSeconds, e.includedMinutes);
        // Quiet hours: claim nothing, the first tick after 07:00 alerts.
        const deliverable = crossed.filter((t) => shouldDeliver(minutesOverSeverity(t), now));
        out.deferred += crossed.length - deliverable.length;
        const won: AdminMinutesThreshold[] = [];
        for (const t of deliverable) {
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
          usedMinutes: e.usedMinutes,
          includedMinutes: e.includedMinutes,
          periodStart,
        });
        const ok = await deps.alert({ key, ...msg, dedupMs: MINUTES_OVER_DEDUP_MS, severity: minutesOverSeverity(threshold) });
        if (ok) out.alerted++;
        else out.failed++;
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

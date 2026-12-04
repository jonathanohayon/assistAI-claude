// The real effects of the minutes admin alert runner
// (lib/minutes-admin-alerts.ts) — SERVER-ONLY (lib/db, lib/alerts). A mutable
// object: the DB suite swaps only `alert` (scripts/tests/minutes-admin-alert-db.test.ts).

import { and, eq, inArray, isNotNull, ne, or } from "drizzle-orm";

import { signupTrialSecondsUsed } from "@/lib/agent/session-config/trial-gate";
import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { appSettings, users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import type { MinutesAccount, MinutesAdminAlertDeps } from "@/lib/minutes-admin-alerts";
import { signupTrialGateApplies, TRIAL_MINUTES_INCLUDED, TRIAL_PAUSED_STATUS } from "@/lib/trial";
import { warnableAccount } from "@/lib/usage-warnings";
import { usageWarningDeps } from "@/lib/usage-warnings-deps";

type Row = {
  id: string;
  role: string | null;
  site: string;
  locale: string | null;
  createdAt: Date;
  paidUntil: Date | null;
  subscriptionPlan: string | null;
  subscriptionStatus: string;
  subscriptionPeriod: string | null;
  trialEndsAt: Date | null;
  products: unknown;
};
type Account = MinutesAccount & { row: Row };

/** vox accounts that are paid (active + paid_until + a record) or on the sign-up trial. No address read. */
export async function listMinutesAccounts(): Promise<Account[]> {
  const rows: Row[] = await db
    .select({
      id: users.id,
      role: users.role,
      site: users.site,
      locale: users.locale,
      createdAt: users.createdAt,
      paidUntil: users.paidUntil,
      subscriptionPlan: users.subscriptionPlan,
      subscriptionStatus: users.subscriptionStatus,
      subscriptionPeriod: users.subscriptionPeriod,
      trialEndsAt: users.trialEndsAt,
      products: users.products,
    })
    .from(users)
    .where(
      and(
        eq(users.site, "vox"),
        or(
          and(eq(users.subscriptionStatus, "active"), isNotNull(users.paidUntil), isNotNull(users.products)),
          and(inArray(users.subscriptionStatus, ["trialing", TRIAL_PAUSED_STATUS]), ne(users.role, "admin")),
        ),
      ),
    );
  const out: Account[] = [];
  for (const r of rows) {
    // Second lock, whatever the query returned.
    if (r.site !== "vox") continue;
    if (warnableAccount({ ...r, products: r.products as never })) out.push({ id: r.id, kind: "paid", row: r });
    else if (signupTrialGateApplies(r)) out.push({ id: r.id, kind: "trial", row: r });
  }
  return out;
}

export const minutesAdminAlertDeps: MinutesAdminAlertDeps = {
  now: () => new Date(),
  listAccounts: listMinutesAccounts,
  usageFor: async (a, now) => {
    const r = (a as Account).row;
    if (a.kind === "trial") {
      // The trial is ONE period from the account's creation; used = what the
      // trial gate counts (all-time calls seconds), included = the trial's.
      const usedSeconds = await signupTrialSecondsUsed(a.id);
      return {
        periodStart: r.createdAt,
        entries: [{ entry: "connect", usedSeconds, usedMinutes: Math.round(usedSeconds / 60), includedMinutes: TRIAL_MINUTES_INCLUDED }],
      };
    }
    // Paid: the customer warnings' period and per-entry usage (the same
    // numbers billing-stats shows). `email` is never read by usageFor.
    const { periodStart, usage } = await usageWarningDeps().usageFor({ ...r, email: "", products: r.products as never }, now);
    if (usage.kind !== "products") return { periodStart, entries: [] };
    return {
      periodStart,
      entries: usage.entries
        .filter((e) => e.owned)
        .map((e) => ({ entry: e.entry, usedSeconds: e.usedSeconds, usedMinutes: e.usedMinutes, includedMinutes: e.includedMinutes })),
    };
  },
  // The claim: one app_settings row per key (no migration), inserted BEFORE
  // alerting; never pruned, so the dedupe holds for the whole period.
  claim: async (key, now) => {
    const rows = await db
      .insert(appSettings)
      .values({ key, value: now.toISOString(), updatedAt: now })
      .onConflictDoNothing({ target: appSettings.key })
      .returning({ key: appSettings.key });
    return rows.length === 1;
  },
  alert: (args) => alertAdmins(args),
  logEvent,
};

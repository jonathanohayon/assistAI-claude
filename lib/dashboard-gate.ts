// The reception dashboard's full-screen gate (app/[locale]/dashboard/layout.tsx
// → TrialExpiredGate): WHETHER it shows, and WHICH variant. PURE (no DB, no
// env, `now` passed in).
//
//   - an EXPIRED PAID account (subscription_status "expired"): NO gate during
//     the grace (lib/expired-grace.ts: the dashboard works, the owner banner
//     reads `expiredGrace`); from the end of the grace on, or at once without
//     paid_until (the call gate's own fail-closed rule), the "subscription"
//     gate;
//   - every other status: exactly today's rule, the "trial" gate when the
//     period window is over (currentPeriodWindow(...).kind === "expired":
//     trialing past its end, trial_paused, …);
//   - admins never; a site without the account trial (leads) never, as today.

import { expiredGraceState, EXPIRED_STATUS } from "@/lib/expired-grace";
import type { Period } from "@/lib/billing-pricing";
import { currentPeriodWindow } from "@/lib/subscription";
import { accountTrialApplies } from "@/lib/trial";

/** "subscription": an expired paid account past its grace; "trial": an ended / paused trial. */
export type DashboardGateKind = "trial" | "subscription";

export type DashboardGateAccount = {
  subscriptionStatus: string;
  subscriptionPlan: string;
  subscriptionPeriod: string | null;
  trialEndsAt: Date | null;
  paidUntil: Date | null;
  role: string | null;
  site: string | null;
};

/** null = no gate. */
export function dashboardGateKind(me: DashboardGateAccount | null | undefined, now: Date): DashboardGateKind | null {
  if (!me || me.role === "admin" || !accountTrialApplies(me.site)) return null;
  if (me.subscriptionStatus === EXPIRED_STATUS) {
    return expiredGraceState(me, now).refused ? "subscription" : null;
  }
  const window = currentPeriodWindow(
    {
      subscriptionStatus: me.subscriptionStatus,
      subscriptionPlan: me.subscriptionPlan,
      // As the layout always passed it (an unknown stored value reads as monthly there).
      subscriptionPeriod: me.subscriptionPeriod as Period | null,
      trialEndsAt: me.trialEndsAt,
      paidUntil: me.paidUntil,
    },
    now,
  );
  return window.kind === "expired" ? "trial" : null;
}

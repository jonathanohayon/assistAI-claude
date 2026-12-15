// #725: what the app shell (components/vox/AppShell.tsx) needs, built on the
// SERVER. SERVER ONLY.
//   - the destinations, labels and links: copy (voxT) + routes, no read;
//   - the account's agents + their state: the SAME reader as « Mes agents »
//     (VoxAccountDeps.loadPage = loadConnectorsPage) through the same view
//     (voxAgentOf); fail-open: no session, no page or a read error → none;
//   - the account block: the session e-mail the /compte layout already reads,
//     and the plan line from the billing page's own account read
//     (VoxBillingDeps.loadAccount: ONE primary-key read of the users row; the
//     one read the shell adds on a non-billing page); fail-open → no line.
import { ACCOUNT_SECTIONS } from "@/components/vox/AccountNav";
import { agentName } from "@/components/vox/AgentList";
import { voxAgentOf } from "@/components/vox/agents";
import type { VoxAppShellProps, VoxRailState, VoxShellAgent } from "@/components/vox/AppShell";
import type { VoxBillingAccount } from "@/components/vox/billing";
import { voxT } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import { voxAgentHref, voxHref } from "@/components/vox/routes";
import type { ConnectorsPageView } from "@/lib/connectors/types";
import { siteTrialTerms } from "@/lib/trial";

import type { VoxAccountDeps } from "./account-source";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The rail's agents from the connectors page « Mes agents » reads: name, the state's look and its word (the Pill's own copy). */
export function voxShellAgents(locale: VoxLocale, page: ConnectorsPageView): VoxShellAgent[] {
  const t = voxT(locale);
  return page.connectors.map((c) => {
    const a = voxAgentOf(c);
    const state: VoxRailState = a.pill === "unknown" ? "check" : a.pill;
    return { id: a.id, name: agentName(a, t), href: voxAgentHref(locale, a.id), state, stateLabel: t(`kit.pill.${state}`) };
  });
}

/** Fail-open: any miss → no agent in the rail. */
export async function loadVoxShellAgents(locale: VoxLocale, deps: Pick<VoxAccountDeps, "userId" | "loadPage">): Promise<VoxShellAgent[]> {
  try {
    const userId = await deps.userId();
    if (!userId) return [];
    const page = await deps.loadPage(userId);
    return page ? voxShellAgents(locale, page) : [];
  } catch {
    return [];
  }
}

/**
 * (a) The plan line, SHORT so it never needs clipping: a running trial →
 * « Essai · 9 jours » (the billing page's day count: whole days to
 * trial_ends_at, rounded up; none stored → the vox trial length); a paused
 * trial → « Essai terminé »; any other status → no line (the billing page
 * holds the plan's details, minutes included).
 */
export function voxShellPlanLine(locale: VoxLocale, account: Pick<VoxBillingAccount, "subscriptionStatus" | "trialEndsAt"> | null, now: Date): string | null {
  if (!account) return null;
  const t = voxT(locale);
  if (account.subscriptionStatus === "trial_paused") return t("account.billing.plan.trialOver");
  if (account.subscriptionStatus !== "trialing") return null;
  const endsAt = account.trialEndsAt ? new Date(account.trialEndsAt) : null;
  if (endsAt && endsAt.getTime() <= now.getTime()) return t("account.billing.plan.trialOver");
  const days = endsAt ? Math.max(1, Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS)) : siteTrialTerms("vox").days;
  return t("account.shell.trialShort", { days });
}

export type VoxShellPlanDeps = {
  userId: () => Promise<string | null>;
  loadAccount: (userId: string) => Promise<Pick<VoxBillingAccount, "subscriptionStatus" | "trialEndsAt"> | null>;
  now: () => Date;
};

/** Fail-open: any miss → no plan line. */
export async function loadVoxShellPlan(locale: VoxLocale, deps: VoxShellPlanDeps): Promise<string | null> {
  try {
    const userId = await deps.userId();
    if (!userId) return null;
    return voxShellPlanLine(locale, await deps.loadAccount(userId), deps.now());
  } catch {
    return null;
  }
}

/** Everything but the children and the sign-out action: the shell's props for this locale. */
export function voxShellProps(
  locale: VoxLocale,
  agents: readonly VoxShellAgent[],
  account: { email: string | null; plan: string | null },
): Omit<VoxAppShellProps, "children" | "signOutAction"> {
  const t = voxT(locale);
  return {
    labels: {
      nav: t("account.nav.label"),
      home: t("shell.homeLabel"),
      menu: t("account.nav.menu"),
      menuTitle: t("account.shell.menuTitle"),
      close: t("account.shell.close"),
      collapse: t("account.shell.collapse"),
      expand: t("account.shell.expand"),
      agents: t("account.agents.listLabel"),
      statePrefix: t("account.shell.statePrefix"),
      newAgent: t("account.shell.newAgent"),
      allAgents: t("account.shell.allAgents"),
      account: t("account.rail"),
      signOut: t("shell.nav.signOut"),
    },
    homeHref: voxHref(locale, "home"),
    destinations: ACCOUNT_SECTIONS.map((s) => ({ section: s, href: voxHref(locale, s), label: t(`account.nav.${s}`) })),
    docs: { href: voxHref(locale, "help"), label: t("account.nav.docs") },
    agents,
    newAgentHref: voxHref(locale, "newAgent"),
    allAgentsHref: voxHref(locale, "agents"),
    account,
  };
}

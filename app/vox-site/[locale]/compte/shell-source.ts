// #725: what the app shell (components/vox/AppShell.tsx) needs, built on the
// SERVER. SERVER ONLY.
//   - the destinations, labels and links: copy (voxT) + routes, no read;
//   - the account's agents + their state: the SAME reader as « Mes agents »
//     (VoxAccountDeps.loadPage = loadConnectorsPage) through the same view
//     (voxAgentOf); fail-open: no session, no page or a read error → none;
//   - the account block: the session e-mail the /compte layout already reads,
//     and the plan line from the billing page's own reads (VoxBillingDeps:
//     loadAccount, ONE primary-key read of the users row, and, while trialing
//     only, trialSecondsUsed, the trial gate's count): the reads the shell
//     adds on a non-billing page; fail-open → no line.
import { ACCOUNT_SECTIONS } from "@/components/vox/AccountNav";
import { agentName } from "@/components/vox/AgentList";
import { voxAgentOf } from "@/components/vox/agents";
import type { VoxAppShellProps, VoxRailState, VoxShellAgent } from "@/components/vox/AppShell";
import type { VoxBillingAccount } from "@/components/vox/billing";
import { voxT } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import type { VoxShellRail } from "@/components/vox/rail-refresh";
import { voxAgentHref, voxHref } from "@/components/vox/routes";
import type { ConnectorsPageView } from "@/lib/connectors/types";
import { siteTrialTerms, TRIAL_SECONDS_LIMIT, trialExhaustionCause } from "@/lib/trial";

import { callsPausedOf, type VoxAccountDeps } from "./account-source";

const DAY_MS = 24 * 60 * 60 * 1000;

/** `callsPaused`: the account's calls are refused: « En pause » for every agent the customer did not switch off, as on « Mes agents ». */
/** The rail's agents from the connectors page « Mes agents » reads: name, the chosen avatar's id, the state's look and its word (the Pill's own copy). */
export function voxShellAgents(locale: VoxLocale, page: ConnectorsPageView, callsPaused = false): VoxShellAgent[] {
  const t = voxT(locale);
  return page.connectors.map((c) => {
    const a = voxAgentOf(c);
    const paused = callsPaused && a.pill !== "off";
    const state: VoxRailState = paused ? "off" : a.pill === "unknown" ? "check" : a.pill;
    return { id: a.id, name: agentName(a, t), href: voxAgentHref(locale, a.id), ...(a.avatar ? { avatar: a.avatar } : {}), state, stateLabel: paused ? t("account.agents.paused") : t(`kit.pill.${state}`) };
  });
}

/** Fail-open: any miss → no agent in the rail. */
export async function loadVoxShellAgents(locale: VoxLocale, deps: Pick<VoxAccountDeps, "userId" | "loadPage" | "loadCallsPaused">): Promise<VoxShellAgent[]> {
  try {
    const userId = await deps.userId();
    if (!userId) return [];
    const [page, callsPaused] = await Promise.all([deps.loadPage(userId), callsPausedOf(userId, deps)]);
    return page ? voxShellAgents(locale, page, callsPaused !== null) : [];
  } catch {
    return [];
  }
}

/**
 * (a) + PM (3): the plan line names what ACTUALLY limits the account, short so
 * it never needs clipping (lib/trial.ts trialExhaustionCause, the call path's
 * own rule, over the billing page's facts):
 *   trialing, minutes left 0 (cause "minutes", or under a minute left) → « Essai · minutes épuisées »;
 *   trialing, time up, or trial_paused                                  → « Essai terminé »;
 *   trialing otherwise → « Essai · N jours » (whole days to trial_ends_at, rounded up; none stored → the vox trial length);
 *   an admin (never runs out) or any other status → no line.
 */
export function voxShellPlanLine(
  locale: VoxLocale,
  account: Pick<VoxBillingAccount, "subscriptionStatus" | "trialEndsAt" | "role"> | null,
  trialSecondsUsed: number,
  now: Date,
): string | null {
  if (!account || account.role === "admin") return null;
  const t = voxT(locale);
  const endsAt = account.trialEndsAt ? new Date(account.trialEndsAt) : null;
  const cause = trialExhaustionCause({ subscriptionStatus: account.subscriptionStatus, trialEndsAt: endsAt, trialSecondsUsed, role: account.role, now });
  if (cause === "paused" || cause === "time") return t("account.billing.plan.trialOver");
  if (account.subscriptionStatus !== "trialing") return null;
  const minutesLeft = Math.max(0, Math.floor((TRIAL_SECONDS_LIMIT - Math.max(0, trialSecondsUsed)) / 60));
  if (cause === "minutes" || minutesLeft === 0) return t("account.shell.trialMinutesOut");
  const days = endsAt ? Math.max(1, Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS)) : siteTrialTerms("vox").days;
  return t("account.shell.trialShort", { days });
}

export type VoxShellPlanDeps = {
  userId: () => Promise<string | null>;
  /** The billing page's account read (VoxBillingDeps.loadAccount). */
  loadAccount: (userId: string) => Promise<Pick<VoxBillingAccount, "subscriptionStatus" | "trialEndsAt" | "role"> | null>;
  /** The billing page's trial count (VoxBillingDeps.trialSecondsUsed), asked only while trialing. */
  trialSecondsUsed: (userId: string) => Promise<number>;
  now: () => Date;
};

/** Fail-open: any miss → no plan line. */
export async function loadVoxShellPlan(locale: VoxLocale, deps: VoxShellPlanDeps): Promise<string | null> {
  try {
    const userId = await deps.userId();
    if (!userId) return null;
    const account = await deps.loadAccount(userId);
    const used = account?.subscriptionStatus === "trialing" && account.role !== "admin" ? await deps.trialSecondsUsed(userId) : 0;
    return voxShellPlanLine(locale, account, used, deps.now());
  } catch {
    return null;
  }
}

/**
 * The rail's reads, both fail-open: the /compte layout's render AND the re-read after an agent write
 * (compte/shell-actions.ts), so the two can never differ.
 */
export async function loadVoxShellRail(
  locale: VoxLocale,
  agentsDeps: () => Promise<Pick<VoxAccountDeps, "userId" | "loadPage" | "loadCallsPaused">>,
  planDeps: () => Promise<VoxShellPlanDeps>,
): Promise<VoxShellRail> {
  const [agents, plan] = await Promise.all([agentsDeps().then((d) => loadVoxShellAgents(locale, d)), planDeps().then((d) => loadVoxShellPlan(locale, d))]);
  return { agents, plan };
}

/** Everything but the children and the sign-out action: the shell's props for this locale. */
export function voxShellProps(
  locale: VoxLocale,
  agents: readonly VoxShellAgent[],
  account: { email: string | null; plan: string | null },
): Omit<VoxAppShellProps, "children" | "signOutAction" | "railAction"> {
  const t = voxT(locale);
  return {
    locale,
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
      account: t("account.rail"),
      signOut: t("shell.nav.signOut"),
      language: t("shell.footer.langLabel"),
    },
    homeHref: voxHref(locale, "home"),
    destinations: ACCOUNT_SECTIONS.map((s) => ({ section: s, href: voxHref(locale, s), label: t(`account.nav.${s}`) })),
    docs: { href: voxHref(locale, "help"), label: t("account.nav.docs") },
    agents,
    newAgentHref: voxHref(locale, "newAgent"),
    account,
  };
}

// #725: what the app shell (components/vox/AppShell.tsx) needs, built on the
// SERVER from reads the /compte pages already do. SERVER ONLY.
//   - the destinations, labels and docs link: copy (voxT) + routes, no read;
//   - the account's agents + their state: the SAME reader as « Mes agents »
//     (VoxAccountDeps.loadPage = loadConnectorsPage) through the same view
//     (voxAgentOf); no new query. Fail-open: no session, no page, or a read
//     error → no agent listed (the page itself still redirects or renders);
//   - the account block: the session e-mail the /compte layout already reads,
//     and the header's own sign-out action.
import type { ReactNode } from "react";

import { ACCOUNT_SECTIONS } from "@/components/vox/AccountNav";
import { agentName } from "@/components/vox/AgentList";
import { voxAgentOf } from "@/components/vox/agents";
import type { VoxAppShellProps, VoxShellAgent } from "@/components/vox/AppShell";
import { Button } from "@/components/vox/Button";
import { voxT } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import { voxAgentHref, voxHref } from "@/components/vox/routes";
import { Wordmark } from "@/components/vox/skin";
import type { ConnectorsPageView } from "@/lib/connectors/types";

import type { VoxAccountDeps } from "./account-source";

/** The rail's agents from the connectors page « Mes agents » reads: name + state as words (the Pill's own copy). */
export function voxShellAgents(locale: VoxLocale, page: ConnectorsPageView): VoxShellAgent[] {
  const t = voxT(locale);
  return page.connectors.map((c) => {
    const a = voxAgentOf(c);
    return { id: a.id, name: agentName(a, t), href: voxAgentHref(locale, a.id), state: t(`kit.pill.${a.pill === "unknown" ? "check" : a.pill}`) };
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

/** The account block slot: the signed-in e-mail (when read) and « Se déconnecter » (the header's action). */
export function VoxShellAccount({ locale, email, signOutAction }: { locale: VoxLocale; email: string | null; signOutAction: () => Promise<void> }) {
  const t = voxT(locale);
  return (
    <>
      {email ? (
        <p className="vx-app__email" data-account-email>
          {email}
        </p>
      ) : null}
      <form action={signOutAction}>
        <Button type="submit" size="sm" variant="secondary">
          {t("shell.nav.signOut")}
        </Button>
      </form>
    </>
  );
}

/** Everything but the children: the shell's props for this locale. */
export function voxShellProps(locale: VoxLocale, agents: readonly VoxShellAgent[], account: ReactNode): Omit<VoxAppShellProps, "children"> {
  const t = voxT(locale);
  return {
    labels: { nav: t("account.nav.label"), menu: t("account.nav.menu"), close: t("kit.close"), agents: t("account.agents.listLabel") },
    destinations: ACCOUNT_SECTIONS.map((s) => ({ section: s, href: voxHref(locale, s), label: t(`account.nav.${s}`) })),
    docs: { href: voxHref(locale, "help"), label: t("account.nav.docs") },
    agents,
    brand: <Wordmark locale={locale} />,
    account,
  };
}

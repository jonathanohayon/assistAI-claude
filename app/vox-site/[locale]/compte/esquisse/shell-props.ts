// #725 SKETCH ONLY: the shell's props for a sketch page, from the mock account.
// SERVER: reads messages/vox for the words that already exist.
import { voxT } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import { voxHref } from "@/components/vox/routes";

import type { ShellProps, ShellSection } from "./AppShell";
import { sketchCopy } from "./copy";
import { SKETCH_ACCOUNT, SKETCH_VIEW, type DocPlacement } from "./mock";

/** The sketch's own pages (clicks stay inside the sketch); the other destinations are the real routes. */
export function sketchHomeHref(locale: VoxLocale, doc: DocPlacement): string {
  return `/${locale}/compte/esquisse?doc=${doc}`;
}
export function sketchAgentHref(locale: VoxLocale, id: string, doc: DocPlacement): string {
  return `/${locale}/compte/esquisse/agent?id=${encodeURIComponent(id)}&doc=${doc}`;
}

export function sketchShellProps(
  locale: VoxLocale,
  o: { current: ShellSection; currentAgentId?: string; doc: DocPlacement; railStart: "icons" | null },
): Omit<ShellProps, "children"> {
  const t = voxT(locale);
  return {
    copy: sketchCopy(locale),
    words: {
      navLabel: t("account.nav.label"),
      skip: t("shell.skip"),
      signOut: t("shell.nav.signOut"),
      states: {
        online: t("kit.pill.online"),
        off: t("kit.pill.off"),
        unreachable: t("kit.pill.unreachable"),
        setup_incomplete: t("kit.pill.setup_incomplete"),
      },
    },
    homeHref: sketchHomeHref(locale, o.doc),
    items: [
      { key: "agents", href: sketchHomeHref(locale, o.doc), label: t("account.nav.agents") },
      { key: "calls", href: voxHref(locale, "calls"), label: t("account.nav.calls") },
      { key: "billing", href: voxHref(locale, "billing"), label: t("account.nav.billing") },
      { key: "settings", href: voxHref(locale, "settings"), label: t("account.nav.settings") },
    ],
    doc: { href: voxHref(locale, "help"), label: t("account.nav.docs"), placement: o.doc },
    agents: SKETCH_VIEW.agents.map((a) => ({ id: a.id, name: a.name, state: a.pill === "unknown" ? "setup_incomplete" : a.pill, href: sketchAgentHref(locale, a.id, o.doc) })),
    newAgentHref: voxHref(locale, "newAgent"),
    current: o.current,
    ...(o.currentAgentId ? { currentAgentId: o.currentAgentId } : {}),
    account: { email: SKETCH_ACCOUNT.email },
    railStart: o.railStart,
  };
}

// AccountNav (V9): the customer space's tabs, "Mes agents" and "Facturation".
// Links, not buttons: each tab is its own page; the current one carries
// aria-current="page" (the header nav's underline). Server component.
import Link from "next/link";

import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

export const ACCOUNT_TABS = ["agents", "billing"] as const;
export type AccountTab = (typeof ACCOUNT_TABS)[number];

export function AccountNav({ locale, current }: { locale: VoxLocale; current: AccountTab }) {
  const t = voxT(locale);
  return (
    <div className="vx-wrap">
      <nav className="vx-nav vx-accountnav" aria-label={t("account.nav.label")} data-account-nav>
        {ACCOUNT_TABS.map((tab) => (
          <Link key={tab} href={voxHref(locale, tab)} aria-current={tab === current ? "page" : undefined}>
            {t(`account.nav.${tab}`)}
          </Link>
        ))}
      </nav>
    </div>
  );
}

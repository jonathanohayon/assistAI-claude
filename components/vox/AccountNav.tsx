// V7: the customer space's sections, "Mes agents" | "Appels" (+ V9
// "Facturation", V8 "Paramètres"), under the
// page head. Plain links (44 px targets); the current one carries
// aria-current="page" and is a raised white row (direction C, 13/12: radius 16,
// a soft shadow, bold; shape + weight, never colour alone). Copy: Vox.account.nav (no figure in it).
import Link from "next/link";

import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

export const ACCOUNT_SECTIONS = ["agents", "calls", "billing", "settings"] as const;
export type AccountSection = (typeof ACCOUNT_SECTIONS)[number];

export function AccountNav({ locale, current }: { locale: VoxLocale; current: AccountSection }) {
  const t = voxT(locale);
  return (
    <nav className="vx-wrap vx-accnav" aria-label={t("account.nav.label")}>
      <ul>
        {ACCOUNT_SECTIONS.map((s) => (
          <li key={s}>
            <Link href={voxHref(locale, s)} aria-current={s === current ? "page" : undefined} data-section={s}>
              {t(`account.nav.${s}`)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

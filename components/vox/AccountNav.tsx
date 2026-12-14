// V7: the customer space's sections, "Mes agents" | "Appels" (+ V9
// "Facturation", V8 "Paramètres"), under the
// page head. Plain links (44 px targets); the current one carries
// aria-current="page" and is a raised white row (direction C, 13/12: radius 16,
// a soft shadow, bold; shape + weight, never colour alone). Copy: Vox.account.nav (no figure in it).
// After the sections, « Documentation » → /aide (a link out, styled as a
// non-current row, never aria-current).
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
        {/* The developer documentation (/aide): always one click away from the customer space. */}
        <li className="vx-accnav__docs">
          <Link href={voxHref(locale, "help")} data-docs>
            {t("account.nav.docs")}
          </Link>
        </li>
      </ul>
    </nav>
  );
}

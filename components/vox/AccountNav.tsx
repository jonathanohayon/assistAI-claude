// V7: the customer space's sections, "Mes agents" | "Appels" | "Paramètres" (V8), under the
// page head. Plain links (44 px targets); the current one carries
// aria-current="page" and a 3 px ultramarine rule (shape + weight, never
// colour alone). Copy: Vox.account.nav (no figure in it).
import Link from "next/link";

import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

export type AccountSection = "agents" | "calls" | "settings";

export function AccountNav({ locale, current }: { locale: VoxLocale; current: AccountSection }) {
  const t = voxT(locale);
  return (
    <nav className="vx-wrap vx-accnav" aria-label={t("account.nav.label")}>
      <ul>
        {(["agents", "calls", "settings"] as const).map((s) => (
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

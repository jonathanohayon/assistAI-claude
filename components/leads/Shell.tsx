// The leads shell (placeholder until the leads design): skip link and a
// one-line header (wordmark + product name + sign-in link). The header never
// names the other two sites (three-site plan rule, test-enforced).
import Link from "next/link";

import { leadsT } from "./i18n";
import type { LeadsLocale } from "./locales";
import { leadsHref } from "./routes";

export const LEADS_MAIN_ID = "ld-main";

export function LeadsSkipLink({ locale }: { locale: LeadsLocale }) {
  return (
    <a className="ld-skip" href={`#${LEADS_MAIN_ID}`}>
      {leadsT(locale)("shell.skip")}
    </a>
  );
}

export function LeadsHeader({ locale }: { locale: LeadsLocale }) {
  const t = leadsT(locale);
  return (
    <header className="ld-top">
      <div className="ld-wrap ld-top__in">
        <Link className="ld-mark" href={leadsHref(locale, "home")} aria-label={t("shell.homeLabel")}>
          Tamara <span className="ld-mark__product">{t("shell.product")}</span>
        </Link>
        <Link className="ld-top__login" href={leadsHref(locale, "login")}>
          {t("shell.login")}
        </Link>
      </div>
    </header>
  );
}

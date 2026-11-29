// The vox shell: skip link, header (C3 .top) and footer (C3 .foot).
// The wordmark is set in type (no logo image). Neither the header nor the
// footer mentions the other two sites (three-site plan rule).
import Link from "next/link";

import { Button } from "./Button";
import { voxT } from "./i18n";
import { LanguageSwitch } from "./LanguageSwitch";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

export const VOX_MAIN_ID = "vx-main";

export function SkipLink({ locale }: { locale: VoxLocale }) {
  const t = voxT(locale);
  return (
    <a className="vx-skip" href={`#${VOX_MAIN_ID}`}>
      {t("shell.skip")}
    </a>
  );
}

export function Wordmark({ locale }: { locale: VoxLocale }) {
  const t = voxT(locale);
  return (
    <Link className="vx-mark" href={voxHref(locale, "home")} aria-label={t("shell.homeLabel")}>
      Vox Tamara
    </Link>
  );
}

export function VoxHeader({ locale }: { locale: VoxLocale }) {
  const t = voxT(locale);
  return (
    <header className="vx-top">
      <div className="vx-wrap vx-top__in">
        <Wordmark locale={locale} />
        <nav className="vx-nav" aria-label={t("shell.navLabel")}>
          <Link href={voxHref(locale, "how")}>{t("shell.nav.how")}</Link>
          <Link href={voxHref(locale, "pricing")}>{t("shell.nav.pricing")}</Link>
          <Link href={voxHref(locale, "help")}>{t("shell.nav.help")}</Link>
          <Link className="vx-nav__login" href={voxHref(locale, "login")}>
            {t("shell.nav.login")}
          </Link>
        </nav>
        <Button href={voxHref(locale, "signup")} size="sm" className="vx-top__cta">
          {t("shell.nav.signup")}
        </Button>
      </div>
    </header>
  );
}

export function VoxFooter({ locale, year }: { locale: VoxLocale; year: number }) {
  const t = voxT(locale);
  return (
    <footer className="vx-foot">
      <div className="vx-wrap vx-foot__in">
        <Wordmark locale={locale} />
        <nav aria-label={t("shell.footer.legalLabel")} className="vx-foot__legal">
          <Link href={voxHref(locale, "legal")}>{t("shell.footer.legal")}</Link>
          <Link href={voxHref(locale, "privacy")}>{t("shell.footer.privacy")}</Link>
          <Link href={voxHref(locale, "terms")}>{t("shell.footer.terms")}</Link>
        </nav>
        <LanguageSwitch locale={locale} label={t("shell.footer.langLabel")} />
        <p className="vx-foot__copy">{t("shell.footer.copyright", { year })}</p>
      </div>
    </footer>
  );
}

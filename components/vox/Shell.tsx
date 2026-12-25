// The vox shell: skip link, header (C3 .top) and footer (C3 .foot).
// The wordmark is set in type (no logo image); it is a skin slot
// (components/vox/skin). Neither the header nor the
// footer mentions the other two sites (three-site plan rule).
import Link from "next/link";

import { SIGN_IN_PATH, signUpPath } from "@/lib/auth/sign-in-path";

import { VOX_ANCHORS } from "./anchors";
import { Button } from "./Button";
import { voxT } from "./i18n";
import { LanguageSwitch } from "./LanguageSwitch";
import type { VoxLocale } from "./locales";
import { NavHowLink } from "./NavHowLink";
import { voxHref } from "./routes";
import { SignOutForm } from "./SignOutForm";
import { VOX_MAIN_ID } from "./shell-ids";
import { Wordmark } from "./skin";

export { VOX_MAIN_ID };

export function SkipLink({ locale }: { locale: VoxLocale }) {
  const t = voxT(locale);
  return (
    <a className="vx-skip" href={`#${VOX_MAIN_ID}`}>
      {t("shell.skip")}
    </a>
  );
}

/**
 * V4: `signedIn` is the layout's server read of the vox session (no request
 * from the browser). Signed in: "Mes agents" + "Se déconnecter" (a form
 * posting `signOutAction`, a server action on this origin: the vox CSP's
 * form-action 'self' allows it). Signed out: "Connexion" + "Créer un compte".
 */
export function VoxHeader({
  locale,
  signedIn = false,
  signOutAction,
}: {
  locale: VoxLocale;
  signedIn?: boolean;
  signOutAction?: () => Promise<void>;
}) {
  const t = voxT(locale);
  const account = signedIn && signOutAction;
  return (
    <header className="vx-top">
      <div className="vx-wrap vx-top__in">
        <Wordmark locale={locale} />
        <nav className="vx-nav" aria-label={t("shell.navLabel")}>
          {/* VP 14/12: from the home, « Fonctionnement » lands on its three steps (home-nav.ts) */}
          <NavHowLink locale={locale} label={t("shell.nav.how")} />
          <Link href={voxHref(locale, "pricing")}>{t("shell.nav.pricing")}</Link>
          <Link href={voxHref(locale, "help")}>{t("shell.nav.help")}</Link>
          {account ? (
            <Link className="vx-nav__login" href={voxHref(locale, "agents")}>
              {t("shell.nav.agents")}
            </Link>
          ) : (
            <Link className="vx-nav__login" href={SIGN_IN_PATH.vox(locale)}>
              {t("shell.nav.login")}
            </Link>
          )}
        </nav>
        {account ? (
          <SignOutForm action={signOutAction} className="vx-top__cta">
            <Button type="submit" size="sm" variant="secondary">
              {t("shell.nav.signOut")}
            </Button>
          </SignOutForm>
        ) : (
          <Button href={signUpPath("vox", locale)} size="sm" className="vx-top__cta">
            {t("shell.nav.signup")}
          </Button>
        )}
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
        {/* 22/12: « Pour les développeurs » left the hero; the footer keeps the way to its section */}
        <Link className="vx-foot__dev" href={`${voxHref(locale, "home")}#${VOX_ANCHORS.tech}`}>
          {t("shell.footer.developers")}
        </Link>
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

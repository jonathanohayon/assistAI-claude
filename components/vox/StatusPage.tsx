"use client";

// Task G: the vox 404 and error pages, drawn INSIDE the vox shell (the vox
// root layout's header, footer and Vox messages). Client components: the
// error boundary must be one, and both read the locale and the copy from
// the layout's VoxIntlProvider, so they need no request read of their own.
//   - kit only (PageHead, Button, TextLink, the existing vx- classes): no
//     style of their own;
//   - links ONLY to vox paths (home, help, the vox sign-in page): never to
//     another site's origin;
//   - the error page shows NO detail of the error (no message, no digest),
//     only a retry.
// noindex ALWAYS, whatever the site-live flag: each renders its own robots
// <meta> (React hoists it into <head>), on top of the layout's noindex and
// Next's own on a not-found response; a public page that throws may already
// have emitted an indexable robots tag, and the stricter one wins.
import { useLocale, useTranslations } from "next-intl";

import { SIGN_IN_PATH } from "@/lib/auth/sign-in-path";

import { Button, TextLink } from "./Button";
import { isVoxLocale, type VoxLocale } from "./locales";
import { voxHref } from "./routes";
import { PageHead } from "./Section";

function useVoxLocale(): VoxLocale {
  const l = useLocale();
  return isVoxLocale(l) ? l : "fr";
}

export function VoxNotFound() {
  const locale = useVoxLocale();
  const t = useTranslations("Vox.status.notFound");
  return (
    <div data-status="not-found">
      <title>{t("title")}</title>
      <meta name="robots" content="noindex, nofollow" />
      <PageHead label={t("label")} title={t("h1")} lede={t("lede")} />
      <div className="vx-wrap vx-account__wrap">
        <div className="vx-acts">
          <Button href={voxHref(locale, "home")} size="sm">
            {t("home")}
          </Button>
          <TextLink href={voxHref(locale, "help")}>{t("help")}</TextLink>
          <TextLink href={SIGN_IN_PATH.vox(locale)}>{t("signIn")}</TextLink>
        </div>
      </div>
    </div>
  );
}

/** `retry`: Next's unstable_retry (re-fetches and re-renders the segment). */
export function VoxError({ retry }: { retry: () => void }) {
  const locale = useVoxLocale();
  const t = useTranslations("Vox.status.error");
  return (
    <div data-status="error">
      <title>{t("title")}</title>
      <meta name="robots" content="noindex, nofollow" />
      <PageHead label={t("label")} title={t("h1")} lede={t("lede")} />
      <div className="vx-wrap vx-account__wrap">
        <div className="vx-acts">
          <Button size="sm" onClick={() => retry()}>
            {t("retry")}
          </Button>
          <TextLink href={voxHref(locale, "home")}>{t("home")}</TextLink>
          <TextLink href={voxHref(locale, "help")}>{t("help")}</TextLink>
        </div>
      </div>
    </div>
  );
}

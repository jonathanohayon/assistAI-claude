"use client";

// The customer space's 404 and error pages (app/vox-site/[locale]/compte/not-found.tsx and
// error.tsx), drawn INSIDE the app shell: the shell holds the ONE <nav> and THE <main> (the skip
// link's target); these pages add the h1 (the kit's PageHead, no label inside the shell: one
// title), one line, and the way back to « Mes agents ».
//   - the 404 marks no rail destination current (shell-status.ts useVoxShellNotFound);
//   - the error page shows NO detail of the error and logs nothing: a retry and the link only;
//   - noindex, as the vox root's status pages (StatusPage.tsx).
// Copy: Vox.status.account (the status namespace is in every client scope).
import { useLocale, useTranslations } from "next-intl";

import { Button, TextLink } from "./Button";
import { isVoxLocale, type VoxLocale } from "./locales";
import { voxHref } from "./routes";
import { PageHead } from "./Section";
import { useVoxShellNotFound } from "./shell-status";

function useVoxLocale(): VoxLocale {
  const l = useLocale();
  return isVoxLocale(l) ? l : "fr";
}

export function VoxAccountNotFound() {
  const locale = useVoxLocale();
  const t = useTranslations("Vox.status.account");
  useVoxShellNotFound();
  return (
    <div data-status="not-found" data-account-status>
      <title>{t("notFound.title")}</title>
      <meta name="robots" content="noindex, nofollow" />
      <PageHead title={t("notFound.h1")} lede={t("notFound.lede")} />
      <div className="vx-wrap vx-account__wrap">
        <div className="vx-acts">
          <Button href={voxHref(locale, "agents")} size="sm">
            {t("agents")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** `retry`: Next's error-boundary retry (re-fetches and re-renders the segment). */
export function VoxAccountError({ retry }: { retry: () => void }) {
  const locale = useVoxLocale();
  const t = useTranslations("Vox.status.account");
  return (
    <div data-status="error" data-account-status>
      <title>{t("error.title")}</title>
      <meta name="robots" content="noindex, nofollow" />
      <PageHead title={t("error.h1")} lede={t("error.lede")} />
      <div className="vx-wrap vx-account__wrap">
        <div className="vx-acts">
          <Button size="sm" onClick={() => retry()}>
            {t("error.retry")}
          </Button>
          <TextLink href={voxHref(locale, "agents")}>{t("agents")}</TextLink>
        </div>
      </div>
    </div>
  );
}

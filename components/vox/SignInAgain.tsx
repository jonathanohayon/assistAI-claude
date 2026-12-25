// After « Votre session a expiré » (or another account opened in this browser): the sign-in page, in a NEW tab, so
// what was typed stays here and only the save is left to do. The link carries nothing of the page.
import { useTranslations } from "next-intl";

import { SIGN_IN_PATH } from "@/lib/auth/sign-in-path";

import { SWITCH_ACCOUNT_PARAM } from "./auth-state";
import type { VoxLocale } from "./locales";

/** The refusals a new sign-in clears. */
export function needsSignIn(refused: string | null | undefined): boolean {
  return refused === "signed_out" || refused === "account_changed";
}

/** `refused`: the page's refusal; any other than the two above = nothing. */
export function SignInAgain({ locale, refused }: { locale: VoxLocale; refused: string | null | undefined }) {
  const t = useTranslations("Vox.account.agent");
  if (!needsSignIn(refused)) return null;
  // Another account is open: the sign-in page must show its form, not that account (auth-render.tsx).
  const href = `${SIGN_IN_PATH.vox(locale)}${refused === "account_changed" ? `?${SWITCH_ACCOUNT_PARAM}=1` : ""}`;
  return (
    <>
      {" "}
      <a className="vx-lnk" href={href} target="_blank" rel="noopener noreferrer" data-sign-in-again="">
        {t("signInAgain")}
      </a>
    </>
  );
}

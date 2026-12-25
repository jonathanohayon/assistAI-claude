// V4: the vox account pages over injected dependencies (the page files pass
// the real ones; scripts/tests/vox-auth.test.ts passes mocks). SERVER ONLY.
//
//   /<locale>/connexion            sign-in (e-mail + password, Google)
//   /<locale>/inscription          sign-up (e-mail only, Google; the password comes after the code)
//   /<locale>/mot-de-passe-oublie  ask for a reset link
//   /<locale>/<RESET_PASSWORD_PATH> choose a new password (the e-mail link)
//   /<locale>/verification         the sign-up's check-inbox page (e-mail + code, then the password; no session until then)
// noindex like every vox page (page-metadata.ts); 404 off the vox site and
// in a locale vox does not have (requireVox).
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AuthNotice, AuthOr, AuthPanel } from "@/components/vox/AuthPanel";
import type { VoxFormAction, VoxSignInState, VoxSignUpState } from "@/components/vox/auth-state";
import { safeVoxCallback, signInHasAuthError, signInNotice, signUpUnavailableNotice } from "@/components/vox/auth-state";
import { TextLink } from "@/components/vox/Button";
import { ForgotPasswordForm } from "@/components/vox/ForgotPasswordForm";
import { GoogleButton } from "@/components/vox/GoogleButton";
import { voxT, type VoxMessages } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import { ResetPasswordForm } from "@/components/vox/ResetPasswordForm";
import { VoxMessagesScope } from "@/components/vox/MessagesScope";
import { showsAccountGone, showsPaymentFailed } from "@/lib/payment-account-gone";
import { voxSupportEmail } from "@/lib/vox-support-email";
import { voxHref } from "@/components/vox/routes";
import { PageHead } from "@/components/vox/Section";
import { SignInForm } from "@/components/vox/SignInForm";
import { SignUpForm } from "@/components/vox/SignUpForm";
import { VerifyEmailForm } from "@/components/vox/VerifyEmailForm";
import { checkInboxPageProps } from "@/lib/auth/check-inbox";
import { SIGN_IN_PATH, signUpPath } from "@/lib/auth/sign-in-path";

import { requireVox } from "./guard";
import { voxPageMetadata } from "./page-metadata";

export type VoxAuthPageDeps = {
  /** The signed-in vox user's id, or null (session-source.ts). */
  userId(): Promise<string | null>;
  signInAction(locale: VoxLocale): VoxFormAction<VoxSignInState>;
  signUpAction(locale: VoxLocale): VoxFormAction<VoxSignUpState>;
  /** lib/password-reset/policy.ts RESET_TOKEN_TTL_MINUTES. */
  resetLinkMinutes: number;
  /**
   * Google is offered only when its whole round trip stays on THIS site:
   * lib/auth/site-auth.ts perHostAuth() (SITE_HOSTS valid, no AUTH_URL, no
   * NEXTAUTH_URL), read on the server. Otherwise Auth.js runs the callback on
   * the pinned origin (reception), and the visitor would get a RECEPTION
   * account. false → no button and no "ou" separator.
   */
  googleOnThisSite: boolean;
};

export type VoxAuthPage = "signIn" | "signUp" | "forgot" | "reset" | "verify";

type MetaKey = keyof VoxMessages["Vox"]["auth"]["meta"];
const META_KEYS: Record<VoxAuthPage, [MetaKey, MetaKey]> = {
  signIn: ["signInTitle", "signInDescription"],
  signUp: ["signUpTitle", "signUpDescription"],
  forgot: ["forgotTitle", "forgotDescription"],
  reset: ["resetTitle", "resetDescription"],
  verify: ["verifyTitle", "verifyDescription"],
};

export async function voxAuthMetadata(locale: string, page: VoxAuthPage): Promise<Metadata> {
  const l = await requireVox(locale);
  const t = voxT(l);
  const [title, description] = META_KEYS[page];
  return voxPageMetadata(t(`auth.meta.${title}`), t(`auth.meta.${description}`));
}

/** Signed in already → "Mes agents" (sign-in and sign-up only). */
async function leaveIfSignedIn(l: VoxLocale, deps: Pick<VoxAuthPageDeps, "userId">) {
  if (await deps.userId()) redirect(voxHref(l, "agents"));
}

function Aside({ text, href, link }: { text: string; href: string; link: string }) {
  return (
    <p className="vx-note">
      {text} <TextLink href={href}>{link}</TextLink>
    </p>
  );
}

export type VoxSignInSearch = { notice?: string | string[]; error?: string | string[]; callbackUrl?: string | string[]; payment?: string | string[]; switch?: string | string[] };

export async function renderSignInPage(locale: string, search: VoxSignInSearch, deps: VoxAuthPageDeps) {
  const l = await requireVox(locale);
  // The open-redirect guard: only a relative vox path, else "Mes agents".
  const callbackUrl = safeVoxCallback(search.callbackUrl, voxHref(l, "agents"));
  // ?error= (a refused Google sign-in comes back with it alone, `switch` lost): the form and its sentence, not the open account.
  if (search.switch !== "1" && !signInHasAuthError(search.error) && (await deps.userId())) redirect(callbackUrl);
  const t = voxT(l);
  return (
    <VoxMessagesScope locale={l} scope="auth">
      <PageHead label={t("auth.rail")} title={t("auth.signIn.h1")} lede={t("auth.signIn.lede")} />
      <AuthPanel aside={<Aside text={t("auth.signIn.noAccount")} href={signUpPath("vox", l)} link={t("auth.signIn.signUpLink")} />}>
        {deps.googleOnThisSite ? (
          <>
            <GoogleButton callbackUrl={callbackUrl} />
            {/* The static line goes with the button: same condition, never alone. */}
            <p className="vx-note">{t("auth.signIn.googleHint")}</p>
            <AuthOr label={t("auth.or")} />
          </>
        ) : null}
        {/* A payment for an account that no longer exists (the HYP callback, PR 2): the fixed token only. */}
        {showsAccountGone(search.payment) ? <VoxAccountGone withContact={t("auth.signIn.paymentAccountGone")} withoutContact={t("auth.signIn.paymentAccountGoneNoContact")} /> : null}
        {showsPaymentFailed(search.payment) ? (
          <AuthNotice tone="info">
            <span data-vox-payment-failed>{t("auth.signIn.paymentFailed")}</span>
          </AuthNotice>
        ) : null}
        <SignInForm
          locale={l}
          action={deps.signInAction(l)}
          notice={signInNotice(search.notice)}
          authError={signInHasAuthError(search.error)}
          callbackUrl={callbackUrl}
        />
      </AuthPanel>
    </VoxMessagesScope>
  );
}

export async function renderSignUpPage(locale: string, deps: VoxAuthPageDeps, search: { notice?: string | string[] } = {}) {
  const l = await requireVox(locale);
  await leaveIfSignedIn(l, deps);
  const t = voxT(l);
  return (
    <VoxMessagesScope locale={l} scope="auth">
      <PageHead label={t("auth.rail")} title={t("auth.signUp.h1")} lede={t("auth.signUp.lede")} />
      <AuthPanel aside={<Aside text={t("auth.signUp.haveAccount")} href={SIGN_IN_PATH.vox(l)} link={t("auth.signUp.signInLink")} />}>
        {deps.googleOnThisSite ? (
          <>
            <GoogleButton callbackUrl={voxHref(l, "agents")} />
            {/* The static line goes with the button: same condition, never alone. */}
            <p className="vx-note">{t("auth.signUp.googleHint")}</p>
            <AuthOr label={t("auth.or")} />
          </>
        ) : null}
        <SignUpForm action={deps.signUpAction(l)} unavailable={signUpUnavailableNotice(search.notice)} />
      </AuthPanel>
    </VoxMessagesScope>
  );
}

export async function renderForgotPage(locale: string, deps: Pick<VoxAuthPageDeps, "resetLinkMinutes">) {
  const l = await requireVox(locale);
  const t = voxT(l);
  return (
    <VoxMessagesScope locale={l} scope="auth">
      <PageHead label={t("auth.rail")} title={t("auth.forgot.h1")} lede={t("auth.forgot.lede")} />
      <AuthPanel>
        <ForgotPasswordForm locale={l} minutes={deps.resetLinkMinutes} />
      </AuthPanel>
    </VoxMessagesScope>
  );
}

/** `pathOf`: lib/password-reset/policy.ts RESET_PASSWORD_PATH.vox (the page's own public path). */
export async function renderResetPage(locale: string, pathOf: (l: VoxLocale) => string) {
  const l = await requireVox(locale);
  const t = voxT(l);
  return (
    <VoxMessagesScope locale={l} scope="auth">
      <PageHead label={t("auth.rail")} title={t("auth.reset.h1")} lede={t("auth.reset.lede")} />
      <AuthPanel>
        <ResetPasswordForm locale={l} path={pathOf(l)} />
      </AuthPanel>
    </VoxMessagesScope>
  );
}

export type VoxVerifySearch = { email?: string | string[] };

/**
 * Neutral sign-up (VP): THE check-inbox page of vox. Every e-mail sign-up
 * lands here whatever the address, signed out: no session is read, no
 * account looked up. The address comes from ?email= (editable), the code's
 * shape from lib/verify-code.ts (lib/auth/check-inbox.ts SIGNUP_CODE). It
 * always offers « Se connecter » and « Mot de passe oublié ? ».
 */
export async function renderVerifyPage(locale: string, search: VoxVerifySearch = {}) {
  const l = await requireVox(locale);
  const p = checkInboxPageProps("vox", l, search.email);
  // The header, the panel and its aside all follow the step, so the client
  // form renders them (its first render, the code step, is this page's HTML).
  // J1: inside the auth messages scope, like every vox auth page.
  return (
    <VoxMessagesScope locale={l} scope="auth">
      <VerifyEmailForm {...p} />
    </VoxMessagesScope>
  );
}

/** The account-gone payment line. With vox's support e-mail set: the sentence + a mailto (V4 keeps vox's
 *  auth pages free of messaging-app and third-party links). Unset (prod today): the sentence WITHOUT its
 *  contact clause (VP 18/12): nothing to contact, and the admin alert triggers the refund from our side. */
function VoxAccountGone({ withContact, withoutContact }: { withContact: string; withoutContact: string }) {
  const email = voxSupportEmail();
  if (!email) {
    return (
      <AuthNotice tone="info">
        <span data-vox-account-gone>{withoutContact}</span>
      </AuthNotice>
    );
  }
  return (
    <AuthNotice tone="info">
      <span data-vox-account-gone>{withContact}</span>{" "}
      <a href={`mailto:${email}`} data-vox-account-gone-contact>
        {email}
      </a>
    </AuthNotice>
  );
}

// V4: the vox account pages over injected dependencies (the page files pass
// the real ones; scripts/tests/vox-auth.test.ts passes mocks). SERVER ONLY.
//
//   /<locale>/connexion            sign-in (e-mail + password, Google)
//   /<locale>/inscription          sign-up (e-mail + password, Google)
//   /<locale>/mot-de-passe-oublie  ask for a reset link
//   /<locale>/<RESET_PASSWORD_PATH> choose a new password (the e-mail link)
//   /<locale>/verification         the sign-up's e-mail code
// noindex like every vox page (page-metadata.ts); 404 off the vox site and
// in a locale vox does not have (requireVox).
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AuthOr, AuthPanel } from "@/components/vox/AuthPanel";
import type { VoxFormAction, VoxSignInState, VoxSignUpState } from "@/components/vox/auth-state";
import { safeVoxCallback, signInHasAuthError, signInNotice, signUpUnavailableNotice } from "@/components/vox/auth-state";
import { TextLink } from "@/components/vox/Button";
import { ForgotPasswordForm } from "@/components/vox/ForgotPasswordForm";
import { GoogleButton } from "@/components/vox/GoogleButton";
import { voxT, type VoxMessages } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import { ResetPasswordForm } from "@/components/vox/ResetPasswordForm";
import { VoxMessagesScope } from "@/components/vox/MessagesScope";
import { voxHref } from "@/components/vox/routes";
import { PageHead } from "@/components/vox/Section";
import { SignInForm } from "@/components/vox/SignInForm";
import { SignUpForm } from "@/components/vox/SignUpForm";
import { VerifyEmailForm } from "@/components/vox/VerifyEmailForm";
import { SIGN_IN_PATH, signUpPath } from "@/lib/auth/sign-in-path";

import { requireVox } from "./guard";
import { voxPageMetadata } from "./page-metadata";

export type VoxAuthPageDeps = {
  /** The signed-in vox user's id, or null (session-source.ts). */
  userId(): Promise<string | null>;
  signInAction(locale: VoxLocale): VoxFormAction<VoxSignInState>;
  signUpAction(locale: VoxLocale): VoxFormAction<VoxSignUpState>;
  /** The vox account behind a session (its e-mail and whether it is verified), or null. */
  readAccount(userId: string): Promise<{ email: string; emailVerified: boolean } | null>;
  /** lib/password-reset/policy.ts RESET_TOKEN_TTL_MINUTES. */
  resetLinkMinutes: number;
  /** lib/verify-code.ts CODE_LENGTH and CODE_TTL_MS in minutes. */
  code: { digits: number; minutes: number };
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

export type VoxSignInSearch = { notice?: string | string[]; error?: string | string[]; callbackUrl?: string | string[] };

export async function renderSignInPage(locale: string, search: VoxSignInSearch, deps: VoxAuthPageDeps) {
  const l = await requireVox(locale);
  // The open-redirect guard: only a relative vox path, else "Mes agents".
  const callbackUrl = safeVoxCallback(search.callbackUrl, voxHref(l, "agents"));
  if (await deps.userId()) redirect(callbackUrl);
  const t = voxT(l);
  return (
    <VoxMessagesScope locale={l} scope="auth">
      <PageHead label={t("auth.rail")} title={t("auth.signIn.h1")} lede={t("auth.signIn.lede")} />
      <AuthPanel aside={<Aside text={t("auth.signIn.noAccount")} href={signUpPath("vox", l)} link={t("auth.signIn.signUpLink")} />}>
        {deps.googleOnThisSite ? (
          <>
            <GoogleButton callbackUrl={callbackUrl} />
            <AuthOr label={t("auth.or")} />
          </>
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

export async function renderVerifyPage(locale: string, deps: Pick<VoxAuthPageDeps, "userId" | "readAccount" | "code">) {
  const l = await requireVox(locale);
  const id = await deps.userId();
  if (!id) redirect(SIGN_IN_PATH.vox(l));
  const account = await deps.readAccount(id);
  if (!account) redirect(SIGN_IN_PATH.vox(l));
  if (account.emailVerified) redirect(voxHref(l, "agents"));
  const t = voxT(l);
  return (
    <VoxMessagesScope locale={l} scope="auth">
      <PageHead
        label={t("auth.rail")}
        title={t("auth.verify.h1")}
        lede={account.email ? t("auth.verify.lede", { email: account.email }) : t("auth.verify.ledeNoEmail")}
      />
      <AuthPanel aside={<p className="vx-note">{t("auth.verify.expires", { minutes: deps.code.minutes })}</p>}>
        <VerifyEmailForm locale={l} email={account.email} digits={deps.code.digits} />
      </AuthPanel>
    </VoxMessagesScope>
  );
}

import { AuthError } from "next-auth";
import { getTranslations } from "next-intl/server";
import NextLink from "next/link";
import { redirect } from "next/navigation";

import { auth, signIn } from "@/auth";
import { Logo } from "@/components/ui/Logo";
import { siteAuthAvailable } from "@/lib/auth/site-auth";
import { isSignInRateLimited, SIGN_IN_RATE_LIMITED_CODE, SIGN_IN_RATE_LIMITED_ERROR } from "@/lib/auth/sign-in-limit";
import { FORGOT_PASSWORD_PATH } from "@/lib/auth/sign-in-path";
import { Link } from "@/i18n/navigation";
import { withDoorParam } from "@/lib/doors-ui";
import { currentSite } from "@/lib/site-from-headers";
import { supportContact } from "@/lib/support-contact";

import { AccountGoneNotice, showsAccountGone, showsPaymentFailed } from "./account-gone-notice";
import { AlreadyRegisteredModal } from "./already-registered-modal";
import { LoginGoogleBlock } from "./google-block";

// Page localisée /<fr|he|en>/login — la version racine /login a été
// déplacée ici pour bénéficier du NextIntlClientProvider de [locale]/layout
// et exposer la copy via useTranslations/getTranslations. Une page racine
// /login reste comme back-compat redirect pour les anciens redirects
// server-side (auth middleware, page guards, etc.).
export default async function LoginPage(props: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    error?: string;
    code?: string;
    callbackUrl?: string;
    reason?: string;
    notice?: string;
    door?: string;
    payment?: string | string[];
  }>;
}) {
  const { locale } = await props.params;
  const session = await auth();
  if (session?.user?.id) redirect("/dashboard");

  const {
    error,
    code,
    callbackUrl = "/dashboard",
    reason,
    notice,
    door,
    payment,
  } = await props.searchParams;
  const t = await getTranslations({ locale, namespace: "Login" });
  // Computed on the server for the request's site (proxy header).
  const googleOnThisSite = siteAuthAvailable(await currentSite());
  // ?error=RateLimited (the action above), or Auth.js's own redirect after a
  // direct POST to the credentials callback (?error=CredentialsSignin&code=rate_limited).
  const retrySoon =
    error === SIGN_IN_RATE_LIMITED_ERROR || (error === "CredentialsSignin" && code === SIGN_IN_RATE_LIMITED_CODE);

  async function handleLogin(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    try {
      await signIn("credentials", {
        email,
        password: formData.get("password"),
        redirectTo: "/dashboard",
      });
    } catch (e) {
      if (e instanceof AuthError) {
        // Guess limit reached, or the limiter unavailable (lib/auth/sign-in-limit.ts):
        // one neutral outcome, the same for every address.
        if (isSignInRateLimited(e)) redirect(`/${locale}/login?error=${SIGN_IN_RATE_LIMITED_ERROR}`);
        // Every other refusal (unknown address, wrong password, an account
        // without a password such as a Google-only one) is ONE answer: no
        // hint that tells whether an address has an account.
        redirect(`/${locale}/login?error=${e.type}`);
      }
      throw e;
    }
  }

  async function signInWithGoogle() {
    "use server";
    // Pas de cookie plan ici : un nouveau compte cree depuis le login prend le
    // plan par defaut (cf. auth.ts → callbacks.signIn). Un compte existant est
    // simplement relié par email.
    await signIn("google", { redirectTo: "/dashboard" });
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center px-4 py-12">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 gradient-mesh"
      />

      {notice === "exists" && <AlreadyRegisteredModal />}

      <div className="w-full max-w-sm">
        <div className="mb-8 flex justify-center">
          <Link href="/">
            <Logo />
          </Link>
        </div>

        {/* Same order as signup: Google first, then the email form. The card
            is a div because the two forms cannot nest. */}
        <div className="relative flex flex-col gap-4 rounded-3xl border border-[var(--color-border)] bg-white/85 p-7 shadow-lg backdrop-blur">
          <div className="space-y-1">
            <h1 className="font-display text-2xl tracking-tight text-[var(--color-foreground)]">
              {t("title")}
            </h1>
            <p className="text-sm text-[var(--color-muted-foreground)]">
              {t("subtitle")}
            </p>
          </div>

          {/* The guess limit is calm news (amber status, like the idle
              notice); every other error stays a red alert. */}
          {error && retrySoon && (
            <p
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
            >
              {t("errRetrySoon")}
            </p>
          )}
          {error && !retrySoon && (
            <p
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              {t("errBadCredentials")}
            </p>
          )}
          {reason === "idle" && !error && (
            <p
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
            >
              {t("idleNotice")}
            </p>
          )}
          {/* A payment for an account that no longer exists (the HYP callback): the fixed token only. */}
          {showsAccountGone(payment) && !error && (
            <AccountGoneNotice
              withContact={t("paymentAccountGone")}
              withoutContact={t("paymentAccountGoneNoContact")}
              contact={supportContact("reception", locale)}
            />
          )}
          {showsPaymentFailed(payment) && !error && (
            <p role="status" data-login-payment-failed className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {t("paymentFailed")}
            </p>
          )}
          {/* After a password reset (components/password-reset/ResetPasswordForm.tsx):
              not signed in, a neutral notice. */}
          {notice === "reset" && !error && (
            <p
              role="status"
              className="rounded-lg border border-[#22d3ee]/40 bg-[#ecfeff] px-3 py-2 text-xs text-[#0e7490]"
            >
              {t("resetNotice")}
            </p>
          )}

          {/* Google only where its round trip can run for THIS request's site
              (lib/auth/site-auth.ts siteAuthAvailable: reception always,
              leads only per host, as vox's googleOnThisSite). The block keeps
              the button, its static line and the separator together. */}
          <LoginGoogleBlock
            show={googleOnThisSite}
            action={signInWithGoogle}
            buttonLabel={t("continueWithGoogle")}
            hint={t("googleHint")}
            orLabel={t("orDivider")}
          />

          <form action={handleLogin} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-[var(--color-foreground)]">{t("emailLabel")}</span>
              <input
                name="email"
                type="email"
                required
                autoFocus
                autoComplete="email"
                className="rounded-lg border border-[var(--color-border)] bg-white px-3 py-2.5 text-sm text-[var(--color-foreground)] shadow-xs transition-colors hover:border-[var(--color-primary)]/40 focus:border-[var(--color-primary)] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/15"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-[var(--color-foreground)]">{t("passwordLabel")}</span>
              <input
                name="password"
                type="password"
                required
                autoComplete="current-password"
                className="rounded-lg border border-[var(--color-border)] bg-white px-3 py-2.5 text-sm text-[var(--color-foreground)] shadow-xs transition-colors hover:border-[var(--color-primary)]/40 focus:border-[var(--color-primary)] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/15"
              />
              <NextLink
                href={FORGOT_PASSWORD_PATH.reception(locale)}
                className="self-end text-xs text-[var(--color-primary)] hover:underline"
              >
                {t("forgotLink")}
              </NextLink>
            </label>

            <input type="hidden" name="callbackUrl" value={callbackUrl} />

            <button
              type="submit"
              className="mt-1 inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#be185d] to-[#db2777] px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#ec4899]/30 ring-2 ring-[#22d3ee]/40 transition-transform hover:scale-[1.01] active:scale-[0.99]"
            >
              {t("submitButton")}
              <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4 rtl:-scale-x-100">
                <path d="M5 12h14M13 5l7 7-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </form>

          <p className="text-center text-xs text-[var(--color-muted-foreground)]">
            {t("noAccount")}{" "}
            <Link
              href={withDoorParam("/signup", door)}
              className="text-[var(--color-primary)] hover:underline"
            >
              {t("signupLink")}
            </Link>
          </p>
        </div>


        <p className="mt-6 text-center text-xs text-[var(--color-muted-foreground)]">
          <Link href="/" className="hover:text-[var(--color-foreground)]">
            {t("backHome")}
          </Link>
        </p>
      </div>
    </main>
  );
}

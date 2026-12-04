"use client";

// Reception's password-reset form (SITE7's link: <site>/<reset path>#token=…,
// lib/password-reset/policy.ts RESET_PASSWORD_PATH.reception; leads uses the
// same path on its own origin). The rules, in order:
//   1. on mount, the token is read from location.hash and the URL is replaced
//      by its bare path (lib/password-reset/client.ts takeResetToken:
//      history.replaceState(null, "", location.pathname)) BEFORE this page
//      makes any request or navigation;
//   2. the token stays in memory only (this module's variable: no storage, no
//      URL, no cookie, no log), and is POSTed in the request BODY to
//      /api/auth/password-reset/confirm;
//   3. 200 → the sign-in page (a full load: the reset ended every older
//      session) with the "password changed" notice, never an automatic
//      sign-in; ONE neutral state for every invalid token (bad, used, expired,
//      missing), with a link to ask for a new one; too_short / mismatch are
//      field errors (checked here before any request); 429 a calm "try later".
// The proxy serves the page with no-referrer, no-store and a CSP that allows
// no third party (lib/password-reset/page-headers.ts).
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";

import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rules";
import { checkNewPasswordPair, confirmReset, takeResetToken, type NewPasswordCheck } from "@/lib/password-reset/client";

import { INPUT_CLASS, LINK_CLASS, Notice, SUBMIT_CLASS } from "./AuthCard";

// The token, in memory only. Kept across a re-render; dropped once the server
// has used or refused it.
let heldToken: string | null = null;

/** Reads (and scrubs) the fragment; the held token otherwise. Browser only. */
function holdToken(): string | null {
  const fresh = takeResetToken(window);
  if (fresh) heldToken = fresh;
  return heldToken;
}

type FieldError = Exclude<NewPasswordCheck, "ok">;

/**
 * `path`: this page's public path (RESET_PASSWORD_PATH.reception);
 * `signInHref`: the sign-in page of the page's locale (SIGN_IN_PATH.reception);
 * `forgotHref`: the request page (FORGOT_PASSWORD_PATH.reception).
 */
export function ResetPasswordForm({ path, signInHref, forgotHref }: { path: string; signInHref: string; forgotHref: string }) {
  const t = useTranslations("PasswordReset.reset");
  const [linkValid, setLinkValid] = useState(true);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [notice, setNotice] = useState<"rate_limited" | "generic" | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    // FIRST: take the token and clean the URL (before anything else runs).
    const hadFragment = window.location.hash !== "";
    holdToken();
    const id = window.setTimeout(() => {
      // Next's router read the URL (fragment included) when it started, and
      // its history patch is installed by an effect that runs after this one:
      // now that it is, tell it the clean URL too, so no later router update
      // writes the fragment back. The URL is already clean; no token here.
      if (hadFragment) window.history.replaceState(null, "", path);
      // No token (no fragment, or one without a token): the invalid-link state.
      if (!heldToken) setLinkValid(false);
    }, 0);
    return () => window.clearTimeout(id);
  }, [path]);

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const token = heldToken;
    if (!token) {
      setLinkValid(false);
      return;
    }
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password") ?? "");
    const check = checkNewPasswordPair(password, String(form.get("confirm") ?? ""), MIN_PASSWORD_LENGTH);
    setNotice(null);
    if (check !== "ok") {
      setFieldError(check);
      return;
    }
    setFieldError(null);
    setPending(true);
    const outcome = await confirmReset(token, password, { fetch: (u, i) => fetch(u, i) });
    if (outcome === "ok") {
      heldToken = null;
      window.location.replace(`${signInHref}?notice=reset`);
      return;
    }
    setPending(false);
    if (outcome === "invalid_token") {
      heldToken = null;
      setLinkValid(false);
      return;
    }
    if (outcome === "too_short") setFieldError("too_short");
    else setNotice(outcome);
  };

  if (!linkValid) {
    return (
      <>
        <Notice tone="error">{t("invalidLink")}</Notice>
        <p className="text-center text-xs">
          <Link href={forgotHref} className={LINK_CLASS}>
            {t("newLink")}
          </Link>
        </p>
      </>
    );
  }

  const shortErr = fieldError === "too_short";
  const mismatchErr = fieldError === "mismatch";
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {notice === "rate_limited" ? <Notice tone="calm">{t("rateLimited")}</Notice> : null}
      {notice === "generic" ? <Notice tone="error">{t("generic")}</Notice> : null}
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium text-[var(--color-foreground)]">{t("newPasswordLabel")}</span>
        <input
          name="password"
          type="password"
          required
          autoFocus
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          aria-invalid={shortErr || undefined}
          aria-describedby="reset-password-help"
          className={INPUT_CLASS}
        />
        <span id="reset-password-help" className={shortErr ? "text-xs text-red-700" : "text-xs text-[var(--color-muted-foreground)]"}>
          {shortErr ? t("tooShort", { min: MIN_PASSWORD_LENGTH }) : t("help", { min: MIN_PASSWORD_LENGTH })}
        </span>
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium text-[var(--color-foreground)]">{t("confirmLabel")}</span>
        <input
          name="confirm"
          type="password"
          required
          autoComplete="new-password"
          aria-invalid={mismatchErr || undefined}
          aria-describedby={mismatchErr ? "reset-confirm-error" : undefined}
          className={INPUT_CLASS}
        />
        {mismatchErr ? (
          <span id="reset-confirm-error" className="text-xs text-red-700">
            {t("mismatch")}
          </span>
        ) : null}
      </label>
      <button type="submit" className={SUBMIT_CLASS} disabled={pending} aria-busy={pending || undefined}>
        {pending ? t("pending") : t("submit")}
      </button>
      <p className="text-center text-xs">
        <Link href={signInHref} className={LINK_CLASS}>
          {t("back")}
        </Link>
      </p>
    </form>
  );
}

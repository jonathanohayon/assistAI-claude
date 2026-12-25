"use client";

// V4: the password-reset page's form (SITE7's link: <vox>/<locale>/<reset
// path>#token=…, lib/password-reset/policy.ts RESET_PASSWORD_PATH).
//
// The VP's rules, in order:
//   1. on mount, the token is read from location.hash and the URL is
//      replaced by its bare path (auth-client.ts takeResetToken:
//      history.replaceState(null, "", location.pathname)) BEFORE this page
//      makes any request or navigation;
//   2. the token stays in memory only (this module's variable: no storage,
//      no URL, no cookie, no log), and is POSTed in the request BODY to
//      /api/auth/password-reset/confirm;
//   3. 200 → the vox sign-in page (a full load) with a neutral notice (no automatic
//      sign-in); ONE sentence for every token the server refuses;
//      no token left in the page (a reload) has its own: open the link again;
//      too_short and 429 have their own sentence.
// The page itself has no script of its own beyond this bundle, and the
// proxy serves it with no-referrer + a CSP that allows no third party
// (lib/password-reset/page-headers.ts).
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";

import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rules";
import { SIGN_IN_PATH } from "@/lib/auth/sign-in-path";

import { AuthNotice } from "./AuthPanel";
import { confirmReset, takeResetToken, type ResetOutcome } from "./auth-client";
import { Button } from "./Button";
import { Field, Input } from "./Field";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

// The token, in memory only. Kept across a re-render or a language switch of
// this page; dropped once the server has used or refused it.
let heldToken: string | null = null;
// The server refused this page's link (expired, already used): a language switch must not then say to open it again.
let linkRefused = false;

/** Reads (and scrubs) the fragment; the held token otherwise. Browser only. */
function holdToken(): string | null {
  const fresh = takeResetToken(window);
  if (fresh) {
    heldToken = fresh;
    linkRefused = false;
  }
  return heldToken;
}

/** `path`: this page's public path (lib/password-reset/policy.ts RESET_PASSWORD_PATH.vox(locale)). */
export function ResetPasswordForm({ locale, path }: { locale: VoxLocale; path: string }) {
  const t = useTranslations("Vox");
  // "missing": the page no longer has the link's content (a reload: the token is never kept anywhere), the link itself
  // may still be good. "refused": the server said it is expired or used.
  const [link, setLink] = useState<"ok" | "missing" | "refused">("ok");
  const [error, setError] = useState<Exclude<ResetOutcome, "ok" | "invalid_token"> | null>(null);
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
      if (!heldToken) setLink(linkRefused ? "refused" : "missing");
    }, 0);
    return () => window.clearTimeout(id);
  }, [path]);

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const token = heldToken;
    if (!token) {
      setLink("missing");
      return;
    }
    const newPassword = String(new FormData(e.currentTarget).get("password") ?? "");
    setPending(true);
    setError(null);
    const outcome = await confirmReset(token, newPassword, { fetch: (u, i) => fetch(u, i) });
    if (outcome === "ok") {
      heldToken = null;
      // A FULL load, not a client navigation: the reset ended every older
      // session (#461), and only a full load re-renders the layout (its header
      // would otherwise still read "Mes agents").
      window.location.replace(`${SIGN_IN_PATH.vox(locale)}?notice=reset`);
      return;
    }
    setPending(false);
    if (outcome === "invalid_token") {
      heldToken = null;
      linkRefused = true;
      setLink("refused");
      return;
    }
    setError(outcome);
  };

  if (link !== "ok") {
    return (
      <div className="vx-auth__form">
        <AuthNotice tone="error">{t(link === "missing" ? "auth.reset.errors.no_link" : "auth.reset.errors.invalid_token")}</AuthNotice>
        <p className="vx-auth__line">
          <Link className="vx-lnk" href={voxHref(locale, "forgot")}>
            {t("auth.reset.newLink")}
          </Link>
        </p>
      </div>
    );
  }
  return (
    <form onSubmit={onSubmit} className="vx-auth__form">
      {error ? <AuthNotice tone="error">{t(`auth.reset.errors.${error}`, { min: MIN_PASSWORD_LENGTH })}</AuthNotice> : null}
      <Field id="vx-reset-new" label={t("auth.fields.newPassword")} help={t("auth.fields.passwordHelp", { min: MIN_PASSWORD_LENGTH })}>
        <Input name="password" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH} />
      </Field>
      <Button type="submit" className="vx-auth__wide" disabled={pending} aria-busy={pending || undefined}>
        {pending ? t("auth.reset.pending") : t("auth.reset.submit")}
      </Button>
    </form>
  );
}

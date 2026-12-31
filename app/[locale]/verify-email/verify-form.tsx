"use client";

// Neutral sign-up (VP): reception's check-inbox page body (leads uses it too).
// No session: the visitor keeps (or corrects) the address and types the code.
// Every refused code reads ONE sentence; the resend always reads ONE neutral
// sentence (a per-IP flood: a calm "try later").
// A right code opens step 2 on this same page, « Choisissez votre mot de
// passe »: the password is chosen AFTER the code (VP). The step-2 token lives
// in lib/auth/signup-flow.ts's memory only; the server's answer to the
// password signs in and names where to go (`next`, a full page load).
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { Logo } from "@/components/ui/Logo";
import type { CheckInboxProps } from "@/lib/auth/check-inbox";
import { codeInputPattern, resendSignupCode } from "@/lib/auth/signup-code-client";
import { createSignupFlow } from "@/lib/auth/signup-flow";

type NoticeKey = "errInvalidCode" | "codeLimited" | "resendNeutral" | "resendRateLimited" | "successRedirect" | "setupExpired" | "retryLater" | "retrySoon";
type Notice = { tone: "error" | "info"; key: NoticeKey };
type FieldError = { field: "password" | "confirmation"; key: "errTooShort" | "errMismatch" };

const FIELD =
  "min-h-11 rounded-lg border border-[var(--color-border)] bg-white px-3 py-2.5 text-sm text-[var(--color-foreground)] shadow-xs transition-colors hover:border-[var(--color-primary)]/40 focus:border-[var(--color-primary)] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/15 aria-[invalid=true]:border-red-400";
const TEXT_LINK =
  "inline-flex min-h-11 items-center font-medium text-[var(--color-primary)] underline-offset-2 hover:underline focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--color-primary)]/25 disabled:cursor-not-allowed disabled:opacity-60";
const SUBMIT =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#be185d] to-[#db2777] px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#ec4899]/30 ring-2 ring-[#22d3ee]/40 transition-transform hover:scale-[1.01] active:scale-[0.99] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/25 disabled:cursor-not-allowed disabled:opacity-60";

/**
 * `initialStep`: where the form starts (tests render step 2 this way). The
 * page always starts on "code"; a "password" start holds no token, so its
 * submit goes back to the code step.
 */
export function CheckInbox({
  email: initialEmail,
  digits,
  minutes,
  signInHref,
  forgotHref,
  minPassword,
  setupMinutes,
  initialStep = "code",
}: CheckInboxProps & { initialStep?: "code" | "password" }) {
  const t = useTranslations("VerifyEmail");
  const [email, setEmail] = useState(initialEmail);
  const [step, setStep] = useState<"code" | "password">(initialStep);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [pending, setPending] = useState(false);
  // Where the keyboard goes once the answer is on the page: the field to correct, or the button just pressed
  // (disabled while it waits, it lost the focus). A new object per answer: the same one twice moves it twice.
  const [back, setBack] = useState<{ id: string } | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);
  // One flow per page view: the token never outlives it.
  const [flow] = useState(() =>
    createSignupFlow({ fetch: (u, i) => fetch(u, i), navigate: (u) => window.location.assign(u) }),
  );

  useEffect(() => {
    if (step === "password") passwordRef.current?.focus();
  }, [step]);
  useEffect(() => {
    if (back) document.getElementById(back.id)?.focus();
  }, [back]);

  const submitCode = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\D/g, "");
    setPending(true);
    setNotice(null);
    const r = await flow.submitCode(email.trim(), code);
    setPending(false);
    if (r === "password") {
      setFieldError(null);
      setStep("password");
      return;
    }
    setNotice({ tone: "error", key: r === "rate_limited" ? "codeLimited" : "errInvalidCode" });
    codeRef.current?.select();
    setBack({ id: r === "rate_limited" ? "signup-code-submit" : "signup-code" });
  };

  const submitPassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setPending(true);
    setNotice(null);
    setFieldError(null);
    const r = await flow.submitPassword(String(fd.get("password") ?? ""), String(fd.get("confirmation") ?? ""));
    if (r === "navigating") {
      // The page is leaving; the button stays disabled.
      setNotice({ tone: "info", key: "successRedirect" });
      return;
    }
    setPending(false);
    if (r === "too_short") {
      setFieldError({ field: "password", key: "errTooShort" });
      passwordRef.current?.focus();
    } else if (r === "mismatch") {
      setFieldError({ field: "confirmation", key: "errMismatch" });
      confirmationRef.current?.focus();
    } else if (r === "setup_expired") {
      setStep("code");
      setNotice({ tone: "error", key: "setupExpired" });
      setBack({ id: "signup-resend" });
    } else {
      // Step 2 stays, the token kept: a 429 → « dans quelques minutes », else « plus tard ».
      setNotice({ tone: "info", key: r === "rate_limited" ? "retrySoon" : "retryLater" });
      setBack({ id: "signup-password-submit" });
    }
  };

  const resend = async () => {
    // The address is needed to send anything: the browser says so on the field.
    if (!emailRef.current?.reportValidity()) return;
    setPending(true);
    setNotice(null);
    const r = await resendSignupCode(email.trim(), { fetch: (u, i) => fetch(u, i) });
    setNotice({ tone: "info", key: r === "rate_limited" ? "resendRateLimited" : "resendNeutral" });
    setPending(false);
    setBack({ id: "signup-resend" });
  };

  const noticeLine = notice ? (
    <p
      role={notice.tone === "error" ? "alert" : "status"}
      className={
        notice.tone === "error"
          ? "rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
          : "rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900"
      }
    >
      {t(notice.key)}
    </p>
  ) : null;

  const errorOf = (field: FieldError["field"]) =>
    fieldError?.field === field ? (
      <span id={`signup-${field}-error`} className="text-xs text-red-700">
        {t(fieldError.key, { min: minPassword })}
      </span>
    ) : null;
  const describedBy = (field: FieldError["field"], help?: string) =>
    [help, fieldError?.field === field ? `signup-${field}-error` : ""].filter(Boolean).join(" ") || undefined;

  return (
    <div className="w-full max-w-sm">
      <div className="mb-8 flex justify-center">
        <Link href="/" className="inline-block">
          <Logo />
        </Link>
      </div>
      <div className="flex flex-col gap-5 rounded-3xl border border-[var(--color-border)] bg-white/85 p-7 shadow-lg backdrop-blur">
        {step === "code" ? (
          <>
            <div className="space-y-1">
              <h1 className="font-display text-2xl tracking-tight text-[var(--color-foreground)]">{t("title")}</h1>
              <p className="text-sm text-[var(--color-muted-foreground)]">{t("lede", { digits })}</p>
            </div>

            <form key="code" onSubmit={submitCode} className="flex flex-col gap-4">
              {noticeLine}

              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium text-[var(--color-foreground)]">{t("emailLabel")}</span>
                <input
                  ref={emailRef}
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={FIELD}
                />
              </label>

              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium text-[var(--color-foreground)]">{t("codeLabel")}</span>
                {/* dir="ltr": a code reads left to right, in Hebrew too. */}
                <input
                  ref={codeRef}
                  id="signup-code"
                  name="code"
                  type="text"
                  required
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern={codeInputPattern(digits)}
                  aria-describedby="verify-code-help"
                  className={`${FIELD} text-center font-display text-2xl tracking-[0.4em]`}
                />
                <span id="verify-code-help" className="text-xs text-[var(--color-muted-foreground)]">
                  {t("codeHelp", { digits, minutes })}
                </span>
              </label>

              <button type="submit" id="signup-code-submit" disabled={pending} aria-busy={pending || undefined} className={SUBMIT}>
                {pending ? t("verifying") : t("submitButton")}
              </button>

              <p className="flex flex-wrap items-center justify-center gap-x-1.5 text-xs text-[var(--color-muted-foreground)]">
                <span>{t("notReceived")}</span>
                <button type="button" id="signup-resend" onClick={resend} disabled={pending} className={TEXT_LINK}>
                  {t("resendButton")}
                </button>
              </p>
            </form>
          </>
        ) : (
          <>
            <div className="space-y-1">
              <h1 className="font-display text-2xl tracking-tight text-[var(--color-foreground)]">{t("passwordTitle")}</h1>
              <p className="text-sm text-[var(--color-muted-foreground)]">{t("passwordLede", { minutes: setupMinutes })}</p>
            </div>

            {/* A key per step: without it React turns the code's input into the password's, the typed code still inside. */}
            <form key="password" onSubmit={submitPassword} className="flex flex-col gap-4" noValidate>
              {noticeLine}

              {/* The address, for the password manager (it saves the pair). */}
              <input type="email" name="username" autoComplete="username" value={email.trim()} readOnly hidden />

              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium text-[var(--color-foreground)]">{t("passwordLabel")}</span>
                <input
                  ref={passwordRef}
                  name="password"
                  type="password"
                  required
                  autoComplete="new-password"
                  minLength={minPassword}
                  aria-invalid={fieldError?.field === "password" || undefined}
                  aria-describedby={describedBy("password", "signup-password-help")}
                  className={FIELD}
                />
                <span id="signup-password-help" className="text-xs text-[var(--color-muted-foreground)]">
                  {t("passwordHelp", { min: minPassword })}
                </span>
                {errorOf("password")}
              </label>

              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium text-[var(--color-foreground)]">{t("confirmationLabel")}</span>
                <input
                  ref={confirmationRef}
                  name="confirmation"
                  type="password"
                  required
                  autoComplete="new-password"
                  aria-invalid={fieldError?.field === "confirmation" || undefined}
                  aria-describedby={describedBy("confirmation")}
                  className={FIELD}
                />
                {errorOf("confirmation")}
              </label>

              <button type="submit" id="signup-password-submit" disabled={pending} aria-busy={pending || undefined} className={SUBMIT}>
                {pending ? t("passwordPending") : t("passwordSubmit")}
              </button>
            </form>
          </>
        )}

        <div className="flex flex-col items-center border-t border-[var(--color-border)]/60 pt-2 text-xs text-[var(--color-muted-foreground)]">
          <p className="flex flex-wrap items-center justify-center gap-x-1.5">
            <span>{t("haveAccount")}</span>
            <Link href={signInHref} className={TEXT_LINK}>
              {t("signInLink")}
            </Link>
          </p>
          <Link href={forgotHref} className={TEXT_LINK}>
            {t("forgotLink")}
          </Link>
        </div>
      </div>
    </div>
  );
}

"use client";

// Neutral sign-up (VP): reception's check-inbox page body. No session: the
// visitor keeps (or corrects) the address and types the code. Every refused
// code reads ONE sentence; the resend always reads ONE neutral sentence (a
// per-IP flood: a calm "try later"). The calls are lib/auth/signup-code-client.ts.
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";

import { Logo } from "@/components/ui/Logo";
import type { CheckInboxProps } from "@/lib/auth/check-inbox";
import { resendSignupCode, verifySignupCode } from "@/lib/auth/signup-code-client";

/** Where a verified visitor continues (reception's post-verify destination). */
export const AFTER_VERIFY_PATH = "/onboarding";

type Notice = { tone: "error" | "info"; key: "errInvalidCode" | "resendNeutral" | "resendRateLimited" | "successRedirect" };

const FIELD =
  "min-h-11 rounded-lg border border-[var(--color-border)] bg-white px-3 py-2.5 text-sm text-[var(--color-foreground)] shadow-xs transition-colors hover:border-[var(--color-primary)]/40 focus:border-[var(--color-primary)] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/15";
const TEXT_LINK =
  "inline-flex min-h-11 items-center font-medium text-[var(--color-primary)] underline-offset-2 hover:underline focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--color-primary)]/25 disabled:cursor-not-allowed disabled:opacity-60";

export function CheckInbox({ email: initialEmail, digits, minutes, signInHref, forgotHref }: CheckInboxProps) {
  const t = useTranslations("VerifyEmail");
  const [email, setEmail] = useState(initialEmail);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, setPending] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const deps = { fetch: (u: string, i?: RequestInit) => fetch(u, i) };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\D/g, "");
    setPending(true);
    setNotice(null);
    if ((await verifySignupCode(email.trim(), code, deps)) === "ok") {
      setNotice({ tone: "info", key: "successRedirect" });
      window.location.assign(AFTER_VERIFY_PATH);
      return;
    }
    setPending(false);
    setNotice({ tone: "error", key: "errInvalidCode" });
    codeRef.current?.select();
  };

  const resend = async () => {
    // The address is needed to send anything: the browser says so on the field.
    if (!emailRef.current?.reportValidity()) return;
    setPending(true);
    setNotice(null);
    const r = await resendSignupCode(email.trim(), deps);
    setNotice({ tone: "info", key: r === "rate_limited" ? "resendRateLimited" : "resendNeutral" });
    setPending(false);
  };

  return (
    <div className="w-full max-w-sm">
      <div className="mb-8 flex justify-center">
        <Link href="/" className="inline-block">
          <Logo />
        </Link>
      </div>
      <div className="flex flex-col gap-5 rounded-3xl border border-[var(--color-border)] bg-white/85 p-7 shadow-lg backdrop-blur">
        <div className="space-y-1">
          <h1 className="font-display text-2xl tracking-tight text-[var(--color-foreground)]">{t("title")}</h1>
          <p className="text-sm text-[var(--color-muted-foreground)]">{t("lede", { digits })}</p>
        </div>

        <form onSubmit={submit} className="flex flex-col gap-4">
          {notice ? (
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
          ) : null}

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
              name="code"
              type="text"
              required
              dir="ltr"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern={`[0-9]{${digits}}`}
              minLength={digits}
              maxLength={digits}
              aria-describedby="verify-code-help"
              className={`${FIELD} text-center font-display text-2xl tracking-[0.4em]`}
            />
            <span id="verify-code-help" className="text-xs text-[var(--color-muted-foreground)]">
              {t("codeHelp", { digits, minutes })}
            </span>
          </label>

          <button
            type="submit"
            disabled={pending}
            aria-busy={pending || undefined}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#be185d] to-[#db2777] px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#ec4899]/30 ring-2 ring-[#22d3ee]/40 transition-transform hover:scale-[1.01] active:scale-[0.99] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/25 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? t("verifying") : t("submitButton")}
          </button>

          <p className="flex flex-wrap items-center justify-center gap-x-1.5 text-xs text-[var(--color-muted-foreground)]">
            <span>{t("notReceived")}</span>
            <button type="button" onClick={resend} disabled={pending} className={TEXT_LINK}>
              {t("resendButton")}
            </button>
          </p>
        </form>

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

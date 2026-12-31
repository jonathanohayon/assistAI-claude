"use client";

// V4 + neutral sign-up (VP): the vox check-inbox form. No session: the
// visitor keeps (or corrects) the address from ?email= and types the code
// the sign-up e-mailed. Every refused code reads ONE sentence; the resend
// always reads ONE neutral sentence (a per-IP flood: a calm "try later").
// A right code opens step 2 here, « Choisissez votre mot de passe »: the
// password is chosen AFTER the code (VP). This component renders the whole
// page body (PageHead, panel, aside) so the page header follows the step:
// the code step reads « Vérifiez votre boîte mail » + the code lede + the
// code's validity hint (in the server HTML too, no JS needed); the password
// step reads « Choisissez votre mot de passe » (its ONE heading, the h1) +
// the SETUP_TTL_MINUTES sentence, and the code hint is gone. The step-2 token lives in
// lib/auth/signup-flow.ts's memory only; the server's answer to the password
// signs in and names where to go (`next`), by a full navigation so the
// header reads the new session. Calls: lib/auth/signup-code-client.ts
// (relative URLs, the vox CSP's connect-src 'self').
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import { codeInputPattern, resendSignupCode, type ResendCodeOutcome } from "@/lib/auth/signup-code-client";
import { createSignupFlow } from "@/lib/auth/signup-flow";

import type { CheckInboxProps } from "@/lib/auth/check-inbox";

import { AuthNotice, AuthPanel } from "./AuthPanel";
import { Button, TextLink } from "./Button";
import { Field, Input } from "./Field";
import { PageHead } from "./Section";

export type Message =
  | { tone: "error"; key: "invalid" | "codeLimited" | "setupExpired" }
  | { tone: "info"; key: "resent" | "rateLimited" | "retryLater" | "retrySoon" | "redirecting" };

export const resendMessage = (r: ResendCodeOutcome): Message => ({ tone: "info", key: r === "rate_limited" ? "rateLimited" : "resent" });

// The address typed here, in memory only: the FR / EN switch opens the other page without ?email=, and must neither
// lose it nor write it in the web address. Set in the browser only (an effect), gone on a full load.
let heldEmail = "";

/** Where the keyboard goes once the answer is on the page: the field to correct, or the button just pressed. */
type Back = { id: "vx-verify-code" | "vx-verify-password" | "vx-verify-confirmation" | "vx-verify-submit" | "vx-verify-resend" };

type FieldError = { field: "password" | "confirmation"; key: "tooShort" | "mismatch" };

/**
 * The props: lib/auth/check-inbox.ts checkInboxPageProps, as the server page
 * gets them. `initialStep`: where the form starts (tests render step 2 this
 * way). The page always starts on "code"; a "password" start holds no token,
 * so its submit goes back to the code step.
 */
export function VerifyEmailForm({
  email: initialEmail,
  digits,
  minutes,
  signInHref,
  forgotHref,
  minPassword,
  setupMinutes,
  initialStep = "code",
}: CheckInboxProps & { initialStep?: "code" | "password" }) {
  const t = useTranslations("Vox");
  const [email, setEmail] = useState(() => initialEmail || heldEmail);
  const [step, setStep] = useState<"code" | "password">(initialStep);
  const [message, setMessage] = useState<Message | null>(null);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [pending, setPending] = useState(false);
  const [back, setBack] = useState<Back | null>(null);
  // One flow per page view: the token never outlives it.
  const [flow] = useState(() =>
    createSignupFlow({ fetch: (u, i) => fetch(u, i), navigate: (u) => window.location.assign(u) }),
  );

  useEffect(() => {
    heldEmail = email;
  }, [email]);

  useEffect(() => {
    if (step === "password") document.getElementById("vx-verify-password")?.focus();
  }, [step]);

  // A new object per answer: the same refusal twice moves the focus twice.
  useEffect(() => {
    if (back) document.getElementById(back.id)?.focus();
  }, [back]);

  const onSubmitCode = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\D/g, "");
    setPending(true);
    setMessage(null);
    const r = await flow.submitCode(email.trim(), code);
    setPending(false);
    if (r === "password") {
      setFieldError(null);
      setStep("password");
      return;
    }
    setMessage({ tone: "error", key: r === "rate_limited" ? "codeLimited" : "invalid" });
    setBack({ id: r === "rate_limited" ? "vx-verify-submit" : "vx-verify-code" });
  };

  const onSubmitPassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setPending(true);
    setMessage(null);
    setFieldError(null);
    const r = await flow.submitPassword(String(fd.get("password") ?? ""), String(fd.get("confirmation") ?? ""));
    if (r === "navigating") {
      setMessage({ tone: "info", key: "redirecting" });
      return;
    }
    setPending(false);
    if (r === "too_short") {
      setFieldError({ field: "password", key: "tooShort" });
      setBack({ id: "vx-verify-password" });
    } else if (r === "mismatch") {
      setFieldError({ field: "confirmation", key: "mismatch" });
      setBack({ id: "vx-verify-confirmation" });
    } else if (r === "setup_expired") {
      setStep("code");
      setMessage({ tone: "error", key: "setupExpired" });
      setBack({ id: "vx-verify-resend" });
    } else {
      setMessage({ tone: "info", key: r === "rate_limited" ? "retrySoon" : "retryLater" });
      setBack({ id: "vx-verify-submit" });
    }
  };

  const onResend = async () => {
    // The address is needed to send anything: the browser says so on the field.
    const field = document.getElementById("vx-verify-email");
    if (field instanceof HTMLInputElement && !field.reportValidity()) return;
    setPending(true);
    setMessage(null);
    setMessage(resendMessage(await resendSignupCode(email.trim(), { fetch: (u, i) => fetch(u, i) })));
    setPending(false);
    setBack({ id: "vx-verify-resend" });
  };

  const notice = message ? <AuthNotice tone={message.tone}>{t(`auth.verify.${message.key}`)}</AuthNotice> : null;
  const errorOf = (field: FieldError["field"]) =>
    fieldError?.field === field ? t(`auth.verify.${fieldError.key}`, { min: minPassword }) : undefined;

  const passwordStep = step === "password";

  const page = (head: ReactNode, form: ReactNode) => (
    <>
      {head}
      <AuthPanel
        aside={
          <>
            {/* The code's validity: the code step only. */}
            {passwordStep ? null : <p className="vx-note">{t("auth.verify.expires", { minutes })}</p>}
            <p className="vx-note">
              {t("auth.verify.haveAccount")} <TextLink href={signInHref}>{t("auth.verify.signInLink")}</TextLink>
            </p>
            <p className="vx-note">
              <TextLink href={forgotHref}>{t("auth.verify.forgot")}</TextLink>
            </p>
          </>
        }
      >
        {form}
      </AuthPanel>
    </>
  );

  if (passwordStep) {
    return page(
      // The step's one heading (the page's h1) and its lede; the kicker stays.
      <PageHead label={t("auth.rail")} title={t("auth.verify.passwordH2")} lede={t("auth.verify.passwordLede", { minutes: setupMinutes })} />,
      // A key per step: without it React turns the code's input into the password's, the typed code still inside.
      <form key="password" onSubmit={onSubmitPassword} className="vx-auth__form" noValidate>
        {notice}
        {/* The address, for the password manager (it saves the pair). */}
        <input type="email" name="username" autoComplete="username" value={email.trim()} readOnly hidden />
        <Field
          id="vx-verify-password"
          label={t("auth.fields.password")}
          help={t("auth.fields.passwordHelp", { min: minPassword })}
          error={errorOf("password")}
        >
          <Input name="password" type="password" autoComplete="new-password" required minLength={minPassword} />
        </Field>
        <Field id="vx-verify-confirmation" label={t("auth.fields.passwordConfirmation")} error={errorOf("confirmation")}>
          <Input name="confirmation" type="password" autoComplete="new-password" required />
        </Field>
        <Button id="vx-verify-submit" type="submit" className="vx-auth__wide" disabled={pending} aria-busy={pending || undefined}>
          {pending ? t("auth.verify.passwordPending") : t("auth.verify.passwordSubmit")}
        </Button>
      </form>,
    );
  }

  return page(
    <PageHead label={t("auth.rail")} title={t("auth.verify.h1")} lede={t("auth.verify.lede", { digits })} />,
    <form key="code" onSubmit={onSubmitCode} className="vx-auth__form">
      {notice}
      <Field id="vx-verify-email" label={t("auth.fields.email")}>
        <Input
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <Field id="vx-verify-code" label={t("auth.fields.code")} help={t("auth.fields.codeHelp", { digits })}>
        <Input
          name="code"
          mono
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern={codeInputPattern(digits)}
          required
        />
      </Field>
      <Button id="vx-verify-submit" type="submit" className="vx-auth__wide" disabled={pending} aria-busy={pending || undefined}>
        {pending ? t("auth.verify.pending") : t("auth.verify.submit")}
      </Button>
      <p className="vx-auth__line">
        <button id="vx-verify-resend" type="button" className="vx-textaction" onClick={onResend} disabled={pending}>
          {t("auth.verify.resend")}
        </button>
      </p>
    </form>,
  );
}

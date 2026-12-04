"use client";

// V4 + neutral sign-up (VP): the vox check-inbox form. No session: the
// visitor keeps (or corrects) the address from ?email= and types the code
// the sign-up e-mailed. Every refused code reads ONE sentence; the resend
// always reads ONE neutral sentence (a per-IP flood: a calm "try later").
// The calls: lib/auth/signup-code-client.ts (relative URLs, the vox CSP's
// connect-src 'self'). A correct code sets the session cookie → "Mes agents",
// by a full navigation so the header reads the new session.
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";

import { resendSignupCode, verifySignupCode, type ResendCodeOutcome } from "@/lib/auth/signup-code-client";

import { AuthNotice } from "./AuthPanel";
import { Button } from "./Button";
import { Field, Input } from "./Field";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

export type Message = { tone: "error"; key: "invalid" } | { tone: "info"; key: "resent" | "rateLimited" };

export const resendMessage = (r: ResendCodeOutcome): Message => ({ tone: "info", key: r === "rate_limited" ? "rateLimited" : "resent" });

export function VerifyEmailForm({ locale, email: initialEmail, digits }: { locale: VoxLocale; email: string; digits: number }) {
  const t = useTranslations("Vox");
  const [email, setEmail] = useState(initialEmail);
  const [message, setMessage] = useState<Message | null>(null);
  const [pending, setPending] = useState(false);
  const deps = { fetch: (u: string, i?: RequestInit) => fetch(u, i) };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\D/g, "");
    setPending(true);
    setMessage(null);
    if ((await verifySignupCode(email.trim(), code, deps)) === "ok") {
      window.location.assign(voxHref(locale, "agents"));
      return;
    }
    setPending(false);
    setMessage({ tone: "error", key: "invalid" });
  };
  const onResend = async () => {
    // The address is needed to send anything: the browser says so on the field.
    const field = document.getElementById("vx-verify-email");
    if (field instanceof HTMLInputElement && !field.reportValidity()) return;
    setPending(true);
    setMessage(null);
    setMessage(resendMessage(await resendSignupCode(email.trim(), deps)));
    setPending(false);
  };

  return (
    <form onSubmit={onSubmit} className="vx-auth__form">
      {message ? <AuthNotice tone={message.tone}>{t(`auth.verify.${message.key}`)}</AuthNotice> : null}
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
          pattern={`[0-9]{${digits}}`}
          minLength={digits}
          maxLength={digits}
          required
        />
      </Field>
      <Button type="submit" className="vx-auth__wide" disabled={pending} aria-busy={pending || undefined}>
        {pending ? t("auth.verify.pending") : t("auth.verify.submit")}
      </Button>
      <p className="vx-auth__line">
        <button type="button" className="vx-textaction" onClick={onResend} disabled={pending}>
          {t("auth.verify.resend")}
        </button>
      </p>
    </form>
  );
}

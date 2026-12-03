"use client";

// V4: the code check after a vox sign-up (the 4-digit code the sign-up
// e-mails, lib/verification-limits/signup.ts). POST /api/auth/verify-email
// and /api/auth/resend-verification are site-scoped (the account of this
// address on the vox site only) and neutral (they never say whether an
// address has an account). Verified → "Mes agents".
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";

import { AuthNotice } from "./AuthPanel";
import { resendCode, verifyCode, type ResendOutcome, type VerifyOutcome } from "./auth-client";
import { Button } from "./Button";
import { Field, Input } from "./Field";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

export type Message =
  | { tone: "error"; key: Exclude<VerifyOutcome, "ok"> | "bad_length" }
  | { tone: "error"; key: "cooldown"; seconds: number }
  | { tone: "info"; key: "resent" | "unavailable" };

export const resendMessage = (r: ResendOutcome): Message =>
  r.kind === "sent"
    ? { tone: "info", key: "resent" }
    : r.kind === "unavailable"
      ? { tone: "info", key: "unavailable" }
      : r.kind === "cooldown"
        ? { tone: "error", key: "cooldown", seconds: r.seconds }
        : { tone: "error", key: r.kind };

export function VerifyEmailForm({ locale, email, digits }: { locale: VoxLocale; email: string; digits: number }) {
  const t = useTranslations("Vox");
  const router = useRouter();
  const [message, setMessage] = useState<Message | null>(null);
  const [pending, setPending] = useState(false);
  const deps = { fetch: (u: string, i?: RequestInit) => fetch(u, i) };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\D/g, "");
    if (code.length !== digits) {
      setMessage({ tone: "error", key: "bad_length" });
      return;
    }
    setPending(true);
    setMessage(null);
    const r = await verifyCode(email, code, deps);
    if (r === "ok") {
      router.replace(voxHref(locale, "agents"));
      return;
    }
    setPending(false);
    setMessage({ tone: "error", key: r });
  };
  const onResend = async () => {
    setPending(true);
    setMessage(resendMessage(await resendCode(email, deps)));
    setPending(false);
  };

  const text =
    message === null
      ? null
      : message.tone === "info"
        ? t(`auth.verify.${message.key}`)
        : message.key === "cooldown"
          ? t("auth.verify.errors.cooldown", { seconds: message.seconds })
          : t(`auth.verify.errors.${message.key}`, { digits });

  return (
    <form onSubmit={onSubmit} className="vx-auth__form">
      {message && text ? <AuthNotice tone={message.tone}>{text}</AuthNotice> : null}
      <Field id="vx-verify-code" label={t("auth.fields.code")} help={t("auth.fields.codeHelp", { digits })}>
        <Input name="code" mono inputMode="numeric" autoComplete="one-time-code" pattern={`[0-9]{${digits}}`} maxLength={digits} required />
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

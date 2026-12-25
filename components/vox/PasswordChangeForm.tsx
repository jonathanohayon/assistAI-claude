"use client";

// V8: the password change on "/compte/parametres", for an account that HAS a
// password (a Google-only account gets a sentence, no form: the page decides
// on the server's hasPassword). The current password is required, by this
// form and by the server (settings-client.ts). The three inputs are
// uncontrolled: their values are read from the form at submit and never
// kept in state, rendered back or logged; a success clears them.
//   wrong current password → its sentence on the current field;
//   new too short / confirmation differs → on their field;
//   429, 409, anything else → one sentence above the form; an expired
//   session, or another account opened since, adds the way back in, in a new tab (./SignInAgain.tsx);
//   changed but this session could not follow → a FULL load of the sign-in
//   page with its "password changed" notice.
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";

import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rules";
import { SIGN_IN_PATH } from "@/lib/auth/sign-in-path";
import { accountFetch } from "@/lib/connectors/expected-account";

import { AuthNotice } from "./AuthPanel";
import { Button } from "./Button";
import { Field, Input } from "./Field";
import type { VoxLocale } from "./locales";
import { SignInAgain } from "./SignInAgain";
import { changePassword, checkPasswordForm, passwordErrorField, type PasswordFormMessage } from "./settings-client";

/** The account this page was opened with: its request names it, and is refused if another one is open since. */
export function PasswordChangeForm({ locale, accountId }: { locale: VoxLocale; accountId: string }) {
  const t = useTranslations("Vox.account.settings.password");
  const form = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<PasswordFormMessage | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const current = String(data.get("current") ?? "");
    const next = String(data.get("password") ?? "");
    const confirm = String(data.get("confirm") ?? "");
    setDone(false);
    const refused = checkPasswordForm({ current, next, confirm });
    if (refused) {
      setError(refused);
      return;
    }
    setPending(true);
    setError(null);
    const outcome = await changePassword(current, next, { fetch: accountFetch(accountId) });
    if (outcome === "signed_out") {
      window.location.replace(`${SIGN_IN_PATH.vox(locale)}?notice=reset`);
      return;
    }
    setPending(false);
    if (outcome === "ok") {
      form.current?.reset();
      setDone(true);
      return;
    }
    setError(outcome);
  };

  const sentence = error ? t(`errors.${error}`, { min: MIN_PASSWORD_LENGTH }) : null;
  const field = error ? passwordErrorField(error) : null;
  const on = (f: "current" | "next" | "confirm") => (field === f ? sentence : null);
  const general = error && !field ? sentence : null;

  return (
    <form ref={form} onSubmit={onSubmit} className="vx-acct-form" noValidate data-password-form>
      {done ? <AuthNotice tone="info">{t("saved")}</AuthNotice> : null}
      {general ? (
        <AuthNotice tone="error">
          {general}
          <SignInAgain locale={locale} refused={error === "session" ? "signed_out" : error} />
        </AuthNotice>
      ) : null}
      <Field id="vx-pw-current" label={t("current")} error={on("current")}>
        <Input name="current" type="password" autoComplete="current-password" required />
      </Field>
      <Field id="vx-pw-new" label={t("new")} help={t("help", { min: MIN_PASSWORD_LENGTH })} error={on("next")}>
        <Input name="password" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH} />
      </Field>
      <Field id="vx-pw-confirm" label={t("confirm")} error={on("confirm")}>
        <Input name="confirm" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH} />
      </Field>
      <div>
        <Button type="submit" waiting={pending} aria-busy={pending || undefined}>
          {pending ? t("pending") : t("submit")}
        </Button>
      </div>
    </form>
  );
}

import { getMessages } from "next-intl/server";

import { ResetPasswordView } from "@/components/password-reset/views";
import { RESET_PASSWORD_PATH } from "@/lib/password-reset/policy";
import { resolveRequestLocale } from "@/lib/request-locale";

// Reception's password-reset page, the link SITE7 e-mails
// (lib/password-reset/policy.ts passwordResetLink). Its public path IS
// RESET_PASSWORD_PATH.reception: this folder's name is that path
// (scripts/tests/reception-password-reset.test.ts pins the two together; the
// literal is written nowhere else, site7-reset-page-headers.test.ts), and the
// page hands the constant to the form (its clean URL once the token is taken).
// The token is in the URL fragment, read in the browser only
// (components/password-reset/ResetPasswordForm.tsx).
export default async function ReceptionResetPasswordPage() {
  const locale = await resolveRequestLocale();
  return <ResetPasswordView locale={locale} path={RESET_PASSWORD_PATH.reception} messages={await getMessages({ locale })} />;
}

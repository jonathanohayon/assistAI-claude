import type { Metadata } from "next";

import { RESET_PASSWORD_PATH } from "@/lib/password-reset/policy";

import { renderResetPage, voxAuthMetadata } from "../auth-render";

// V4: the password-reset page, the link SITE7 e-mails
// (lib/password-reset/policy.ts passwordResetLink). Its public path IS
// RESET_PASSWORD_PATH.vox(locale): this folder's name is that path's last
// segment (scripts/tests/vox-auth.test.ts pins the two together; the path is
// written nowhere else, site7-reset-page-headers.test.ts), and the page hands
// the constant to the form (its clean URL once the token is taken). The proxy
// serves it with no-referrer, no-store and a CSP that allows no third party
// (lib/password-reset/page-headers.ts). The token is in the URL fragment,
// read in the browser only (components/vox/ResetPasswordForm.tsx).
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  return voxAuthMetadata((await params).locale, "reset");
}

export default async function VoxResetPasswordPage({ params }: { params: Promise<{ locale: string }> }) {
  return renderResetPage((await params).locale, RESET_PASSWORD_PATH.vox);
}

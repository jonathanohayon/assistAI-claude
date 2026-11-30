import type { Metadata } from "next";

import { RESET_TOKEN_TTL_MINUTES } from "@/lib/password-reset/policy";

import { renderForgotPage, voxAuthMetadata } from "../auth-render";

// V4: "/mot-de-passe-oublie", the reset-link request (SITE7's
// POST /api/auth/password-reset/request, called from the browser).
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  return voxAuthMetadata((await params).locale, "forgot");
}

export default async function VoxForgotPasswordPage({ params }: { params: Promise<{ locale: string }> }) {
  return renderForgotPage((await params).locale, { resetLinkMinutes: RESET_TOKEN_TTL_MINUTES });
}

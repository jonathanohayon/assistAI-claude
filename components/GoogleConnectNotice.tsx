"use client";

// The page the Google OAuth callback sends back to (?google=error) says what
// happened, in our words (W1): the callback no longer puts Google's text in
// the URL (app/api/onboarding/google/callback/route.ts), so this sentence is
// all the tenant reads. Rendered by the dashboard layout and the onboarding
// page (the two places the callback returns to), inside a Suspense boundary
// (useSearchParams).

import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";

import { GOOGLE_CONNECT_FAILED_KEY, SAFE_ERRORS_NAMESPACE } from "@/lib/safe-error-codes";

/** The notice for one `google` query value: a sentence for "error", else nothing. */
export function GoogleConnectNotice({ status }: { status: string | null }) {
  const t = useTranslations(SAFE_ERRORS_NAMESPACE);
  if (status !== "error") return null;
  return (
    <div
      role="alert"
      data-google-connect-notice
      className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800 sm:text-sm"
    >
      {t(GOOGLE_CONNECT_FAILED_KEY)}
    </div>
  );
}

/** GoogleConnectNotice for the current URL's `?google=`. Wrap in <Suspense>. */
export function GoogleConnectNoticeFromUrl({ className }: { className?: string }) {
  const status = useSearchParams()?.get("google") ?? null;
  if (status !== "error") return null;
  return (
    <div className={className}>
      <GoogleConnectNotice status={status} />
    </div>
  );
}

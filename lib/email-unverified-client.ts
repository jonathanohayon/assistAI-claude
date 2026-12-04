// CLIENT side of the verified gate (lib/api/verified-gate.ts): every write
// API answers an unverified account 403 { error: "email_unverified" }; the
// browser then sends the user to the verification page, the same place the
// dashboard / onboarding layouts send an unverified session
// (app/[locale]/dashboard/layout.tsx → /<locale>/verify-email?email=…;
// vox: /<locale>/verification).
//
// installEmailUnverifiedRedirect() wraps window.fetch once, so EVERY client
// write (whatever component makes it) is covered without a per-call change.
// Pure and injectable: no React, no Next import.
import { EMAIL_UNVERIFIED } from "@/lib/api/unverified-code";

export { EMAIL_UNVERIFIED };

/** True for the gate's refusal body. */
export function isEmailUnverifiedBody(body: unknown): boolean {
  return !!body && typeof body === "object" && (body as { error?: unknown }).error === EMAIL_UNVERIFIED;
}

/** True when this response is the gate's refusal (reads a clone: the caller's body stays unread). */
export async function isEmailUnverifiedResponse(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  try {
    return isEmailUnverifiedBody(await res.clone().json());
  } catch {
    return false;
  }
}

/** The verification page for this site, the address prefilled when known. */
export function verifyEmailHref(opts: { site: "reception" | "vox"; locale: string; email?: string | null }): string {
  const page = opts.site === "vox" ? "verification" : "verify-email";
  const q = opts.email ? `?email=${encodeURIComponent(opts.email)}` : "";
  return `/${opts.locale}/${page}${q}`;
}

type FetchFn = typeof fetch;
interface WindowLike {
  fetch: FetchFn;
  location: { origin: string; assign(url: string): void };
}

function apiUrl(input: Parameters<FetchFn>[0], origin: string): boolean {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  try {
    const u = new URL(raw, origin);
    return u.origin === origin && u.pathname.startsWith("/api/");
  } catch {
    return false;
  }
}

/**
 * Wraps win.fetch: a same-origin /api/ answer that is the gate's refusal
 * sends the browser to `href` (once). The response is still returned to the
 * caller unchanged. Returns the uninstall function.
 * Not idempotent: mount ONLY through lib/email-unverified-guard.ts (mountEmailUnverifiedRedirect).
 */
export function installEmailUnverifiedRedirect(win: WindowLike, href: string): () => void {
  const original = win.fetch;
  let sent = false;
  const wrapped: FetchFn = async (input, init) => {
    const res = await original(input, init);
    if (!sent && apiUrl(input, win.location.origin) && (await isEmailUnverifiedResponse(res))) {
      sent = true;
      win.location.assign(href);
    }
    return res;
  };
  win.fetch = wrapped;
  return () => {
    if (win.fetch === wrapped) win.fetch = original;
  };
}

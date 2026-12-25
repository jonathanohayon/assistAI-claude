// V8: the browser side of the password change on "/compte/parametres", pure
// over injected I/O so the unit suite drives every branch
// (scripts/tests/vox-settings.test.ts).
//
// The ONE server route: POST /api/dashboard/set-password (the session's
// account, never a body id). It REQUIRES the current password of an account
// that has one (403 current_password_required / current_password_invalid),
// rate-limits wrong guesses (429), and ends every OTHER session of the
// account; the caller's own session is moved to the new password
// (sessionKept). Same origin, JSON body, like every other vox write (the vox
// CSP's connect-src 'self'). The passwords travel in the body only: never in
// a URL, a log, a storage or the page's state.
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rules";

export const SET_PASSWORD_PATH = "/api/dashboard/set-password";

export type VoxFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The form's own refusals, before any request. */
export type PasswordFormError = "current_missing" | "too_short" | "mismatch";

/** What the server answered. "signed_out": changed, but this session could not follow (sign in again); "session": expired, nothing changed; "account_changed": another account is open in this browser, nothing changed. */
export type PasswordChangeOutcome = "ok" | "signed_out" | "current_invalid" | "too_short" | "rate_limited" | "conflict" | "session" | "account_changed" | "generic";

/** Every sentence the form can show, one key each (Vox.account.settings.password.errors.*). */
export type PasswordFormMessage = PasswordFormError | Exclude<PasswordChangeOutcome, "ok" | "signed_out">;

/** Where a sentence shows: on its field, or (null) once above the form. */
export function passwordErrorField(m: PasswordFormMessage): "current" | "next" | "confirm" | null {
  if (m === "current_missing" || m === "current_invalid") return "current";
  if (m === "too_short") return "next";
  if (m === "mismatch") return "confirm";
  return null;
}

/** The form's check: current first, then the new one's length, then the confirmation. */
export function checkPasswordForm(f: { current: string; next: string; confirm: string }): PasswordFormError | null {
  if (!f.current) return "current_missing";
  if (f.next.length < MIN_PASSWORD_LENGTH) return "too_short";
  if (f.next !== f.confirm) return "mismatch";
  return null;
}

/** The page's outcome for a set-password answer. */
export function passwordChangeOutcome(status: number, body: Record<string, unknown>): PasswordChangeOutcome {
  if (status === 200 && body.ok === true) return body.sessionKept === false ? "signed_out" : "ok";
  if (status === 403 && (body.error === "current_password_invalid" || body.error === "current_password_required")) return "current_invalid";
  if (status === 400 && body.error === "too_short") return "too_short";
  if (status === 429) return "rate_limited";
  if (status === 401) return "session";
  // Two 409s: the body says which.
  if (status === 409 && body.error === "account_changed") return "account_changed";
  if (status === 409) return "conflict";
  return "generic";
}

const readJson = async (res: Response): Promise<Record<string, unknown>> => {
  try {
    const body = (await res.json()) as unknown;
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** POST the change. The current password is ALWAYS sent: this form exists only for an account that has one. */
export async function changePassword(currentPassword: string, password: string, deps: { fetch: VoxFetch }): Promise<PasswordChangeOutcome> {
  try {
    const res = await deps.fetch(SET_PASSWORD_PATH, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, currentPassword }),
    });
    return passwordChangeOutcome(res.status, await readJson(res));
  } catch {
    return "generic";
  }
}

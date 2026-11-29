// The ONE password rule of every place a user chooses a password from the
// API: POST /api/dashboard/set-password and SITE7's
// POST /api/auth/password-reset/confirm. (The signup action and the settings
// form apply the same 8-character minimum on their side.)

export const MIN_PASSWORD_LENGTH = 8;

/** The new password from a body field, or "too_short" (missing / non-string counts as ""). */
export function checkNewPassword(raw: unknown): { ok: true; password: string } | { ok: false; error: "too_short" } {
  const password = String(raw ?? "");
  return password.length < MIN_PASSWORD_LENGTH ? { ok: false, error: "too_short" } : { ok: true, password };
}

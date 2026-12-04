// The browser side of RECEPTION's password-reset pages (/<locale>/forgot-password
// and the reset page, lib/password-reset/policy.ts RESET_PASSWORD_PATH.reception),
// pure over injected I/O so the unit suite drives every branch
// (scripts/tests/reception-password-reset.test.ts).
//
// The same contract as vox's components/vox/auth-client.ts (kept separate: the
// vox site shares nothing with reception's, and this module must stay free of
// node:crypto, so it never imports policy.ts). Every call goes to the page's
// OWN origin (relative URLs): the reset page's CSP allows nothing else.

export type ResetFetch = (input: string, init?: RequestInit) => Promise<Response>;

export const PASSWORD_RESET_REQUEST_URL = "/api/auth/password-reset/request";
export const PASSWORD_RESET_CONFIRM_URL = "/api/auth/password-reset/confirm";

const readJson = async (res: Response): Promise<Record<string, unknown>> => {
  try {
    const body = (await res.json()) as unknown;
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

export type ResetWindow = {
  location: { hash: string; pathname: string };
  history: { replaceState(data: unknown, unused: string, url?: string | null): void };
};

/**
 * The reset link's token: read from the URL FRAGMENT (#token=…), then the URL
 * is replaced by its bare path (history.replaceState(null, "", pathname))
 * BEFORE this returns, so no later request, navigation or script sees it in
 * location. null when the fragment holds no token (the URL is cleaned all the
 * same). The caller keeps the token in memory only.
 */
export function takeResetToken(win: ResetWindow): string | null {
  const hash = win.location.hash;
  if (!hash) return null;
  win.history.replaceState(null, "", win.location.pathname);
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token");
  return token ? token : null;
}

export type ResetOutcome = "ok" | "invalid_token" | "too_short" | "rate_limited" | "generic";

/** POST /api/auth/password-reset/confirm: the token in the BODY, never in a URL. */
export async function confirmReset(token: string, newPassword: string, deps: { fetch: ResetFetch }): Promise<ResetOutcome> {
  try {
    const res = await deps.fetch(PASSWORD_RESET_CONFIRM_URL, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, newPassword }),
    });
    return resetOutcome(res.status, await readJson(res));
  } catch {
    return "generic";
  }
}

/** The page's state for a confirm answer: ONE state for every invalid token (bad, used, expired). */
export function resetOutcome(status: number, body: Record<string, unknown>): ResetOutcome {
  if (status === 200 && body.ok === true) return "ok";
  if (status === 429) return "rate_limited";
  if (status === 400 && body.error === "too_short") return "too_short";
  if (status === 400 && body.error === "invalid_token") return "invalid_token";
  return "generic";
}

export type ForgotOutcome = "sent" | "invalid_email" | "rate_limited" | "generic";

/** POST /api/auth/password-reset/request. Every 200 reads "sent": the page never says whether an account exists. */
export async function requestReset(email: string, deps: { fetch: ResetFetch }): Promise<ForgotOutcome> {
  try {
    const res = await deps.fetch(PASSWORD_RESET_REQUEST_URL, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    return forgotOutcome(res.status, await readJson(res));
  } catch {
    return "generic";
  }
}

export function forgotOutcome(status: number, body: Record<string, unknown>): ForgotOutcome {
  // 503: the sender is not configured (the server guard). Still the neutral
  // answer: the page never says whether, or why, nothing was sent.
  if (status === 200 || status === 503) return "sent";
  if (status === 429) return "rate_limited";
  if (status === 400 && body.error === "invalid_email") return "invalid_email";
  return "generic";
}

export type NewPasswordCheck = "ok" | "too_short" | "mismatch";

/** The form's own check before any request: the minimum (MIN_PASSWORD_LENGTH), then the confirmation. */
export function checkNewPasswordPair(password: string, confirm: string, min: number): NewPasswordCheck {
  if (password.length < min) return "too_short";
  if (password !== confirm) return "mismatch";
  return "ok";
}

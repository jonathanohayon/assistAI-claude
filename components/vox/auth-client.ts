// V4: the browser side of the vox account pages, pure over injected I/O so
// the unit suite drives every branch (scripts/tests/vox-auth.test.ts).
//
// Every call here goes to the vox site's OWN origin (relative URLs): the vox
// CSP allows nothing else (connect-src 'self'). The one navigation that leaves
// the site is Google's consent page, reached by setting location (a
// navigation, not a form post: the vox CSP's form-action 'self' would block a
// form whose redirect lands on accounts.google.com).

/** auth.ts basePath (Auth.js handlers). A test pins the two equal. */
export const VOX_AUTH_BASE_PATH = "/api/admin/auth";

export type VoxFetch = (input: string, init?: RequestInit) => Promise<Response>;

const readJson = async (res: Response): Promise<Record<string, unknown>> => {
  try {
    const body = (await res.json()) as unknown;
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

// ── "Continuer avec Google" ──────────────────────────────────────────────────
// next-auth/react's signIn("google", { callbackUrl }), the same two requests
// (GET csrf, POST signin/google with X-Auth-Return-Redirect), against this
// app's basePath (next-auth/react would call /api/auth, which is the Calendar
// OAuth flow here). Auth.js answers { url }: Google's consent page, or its
// error page (pages.error, with ?error=…) when the provider is not usable.

export type GoogleStart = { ok: true; url: string } | { ok: false };

export async function startGoogleSignIn(callbackUrl: string, deps: { fetch: VoxFetch }): Promise<GoogleStart> {
  try {
    const csrf = await readJson(await deps.fetch(`${VOX_AUTH_BASE_PATH}/csrf`, { credentials: "same-origin" }));
    const csrfToken = typeof csrf.csrfToken === "string" ? csrf.csrfToken : "";
    if (!csrfToken) return { ok: false };
    const res = await deps.fetch(`${VOX_AUTH_BASE_PATH}/signin/google`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Auth-Return-Redirect": "1" },
      body: new URLSearchParams({ csrfToken, callbackUrl }).toString(),
    });
    const data = await readJson(res);
    if (!res.ok || typeof data.url !== "string") return { ok: false };
    // An Auth.js error page is never followed: it is reception's sign-in path
    // (auth.ts pages.error), which the vox site does not have.
    const target = new URL(data.url, "https://vox.invalid");
    if (target.searchParams.has("error") || target.pathname.startsWith(`${VOX_AUTH_BASE_PATH}/error`)) return { ok: false };
    return { ok: true, url: data.url };
  } catch {
    return { ok: false };
  }
}

// ── Password reset (SITE7) ───────────────────────────────────────────────────

export type ResetWindow = {
  location: { hash: string; pathname: string };
  history: { replaceState(data: unknown, unused: string, url?: string | null): void };
};

/**
 * The reset link's token: read from the URL FRAGMENT (#token=…), then the
 * URL is replaced by its bare path (history.replaceState(null, "", pathname))
 * BEFORE this returns, so no later request, navigation or script ever sees
 * it in location. null when the fragment holds no token (the URL is cleaned
 * all the same). The token then lives in memory only.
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
export async function confirmReset(token: string, newPassword: string, deps: { fetch: VoxFetch }): Promise<ResetOutcome> {
  try {
    const res = await deps.fetch("/api/auth/password-reset/confirm", {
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

/** The page's sentence for a confirm answer: ONE error for every invalid token. */
export function resetOutcome(status: number, body: Record<string, unknown>): ResetOutcome {
  if (status === 200 && body.ok === true) return "ok";
  if (status === 429) return "rate_limited";
  if (status === 400 && body.error === "too_short") return "too_short";
  if (status === 400 && body.error === "invalid_token") return "invalid_token";
  return "generic";
}

export type ForgotOutcome = "sent" | "invalid_email" | "rate_limited" | "generic";

/** POST /api/auth/password-reset/request. Every 200 reads "sent": the page never says whether an account exists. */
export async function requestReset(email: string, deps: { fetch: VoxFetch }): Promise<ForgotOutcome> {
  try {
    const res = await deps.fetch("/api/auth/password-reset/request", {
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
  // sentence: the page never says whether, or why, nothing was sent.
  if (status === 200 || status === 503) return "sent";
  if (status === 429) return "rate_limited";
  if (status === 400 && body.error === "invalid_email") return "invalid_email";
  return "generic";
}

// ── E-mail verification (the 4-digit code of the sign-up) ────────────────────

export type VerifyOutcome = "ok" | "invalid_code" | "rate_limited" | "generic";

export async function verifyCode(email: string, code: string, deps: { fetch: VoxFetch }): Promise<VerifyOutcome> {
  try {
    const res = await deps.fetch("/api/auth/verify-email", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code }),
    });
    const body = await readJson(res);
    if (res.ok && body.ok === true) return "ok";
    if (res.status === 429 || body.error === "rate_limited") return "rate_limited";
    if (body.error === "invalid_code") return "invalid_code";
    return "generic";
  } catch {
    return "generic";
  }
}

// "unavailable": the code was not sent (a refused / unconfigured sender, a
// 503, any non-ok answer, the network): a calm "try a little later", never
// an error, never an automatic retry.
export type ResendOutcome = { kind: "sent" } | { kind: "cooldown"; seconds: number } | { kind: "rate_limited" } | { kind: "unavailable" };

export async function resendCode(email: string, deps: { fetch: VoxFetch }): Promise<ResendOutcome> {
  try {
    const res = await deps.fetch("/api/auth/resend-verification", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const body = await readJson(res);
    if (res.ok && body.ok === true) return { kind: "sent" };
    if (body.error === "cooldown") {
      const s = Number(body.cooldownSeconds);
      return { kind: "cooldown", seconds: Number.isFinite(s) && s > 0 ? Math.ceil(s) : 60 };
    }
    if (res.status === 429 || body.error === "rate_limited") return { kind: "rate_limited" };
    return { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}

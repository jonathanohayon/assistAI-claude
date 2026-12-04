// Neutral sign-up (VP): THE browser calls of the sign-up code page, for every
// site (reception and leads /<l>/verify-email, vox /<l>/verification). The one
// module the back-end PR swaps: no other file names these routes.
//
// No session is needed: the page sends the e-mail and the code. The server
// resolves the site from the request; the body NEVER carries a site.
// Relative URLs only (the vox CSP allows connect-src 'self').
//
// Client-safe: imports nothing.

// TODO(tamaraVlad, neutral sign-up BE PR): these two routes land with that PR
// (POST, no session). Until then they 404 and the page shows its neutral
// sentences, which is the intended degraded state.
export const VERIFY_CODE_PATH = "/api/auth/verify-code";
export const RESEND_CODE_PATH = "/api/auth/resend-code";

export type CodeFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** "ok": the session cookie is set, go on. Anything else is ONE neutral answer. */
export type VerifyCodeOutcome = "ok" | "invalid_code";

/**
 * POST { email, code }. 200 { ok: true } → "ok". EVERY other answer (400
 * invalid_code, a 429, a 5xx, a network failure, a malformed body) →
 * "invalid_code": the page has one sentence for all of them, so it never says
 * whether the address has an account, is verified, or why the code failed.
 */
export async function verifySignupCode(email: string, code: string, deps: { fetch: CodeFetch }): Promise<VerifyCodeOutcome> {
  try {
    const res = await deps.fetch(VERIFY_CODE_PATH, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code }),
    });
    if (res.status !== 200) return "invalid_code";
    const body = (await res.json().catch(() => null)) as { ok?: unknown } | null;
    return body !== null && typeof body === "object" && body.ok === true ? "ok" : "invalid_code";
  } catch {
    return "invalid_code";
  }
}

/** "sent": THE neutral sentence. "rate_limited": the calm "try later" (a per-IP flood only). */
export type ResendCodeOutcome = "sent" | "rate_limited";

/**
 * POST { email }. The server always answers 200 { ok: true } except a per-IP
 * flood (429). Every other answer, the network included, reads "sent": the
 * neutral sentence already says « Réessayez plus tard sinon ».
 */
export async function resendSignupCode(email: string, deps: { fetch: CodeFetch }): Promise<ResendCodeOutcome> {
  try {
    const res = await deps.fetch(RESEND_CODE_PATH, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    return res.status === 429 ? "rate_limited" : "sent";
  } catch {
    return "sent";
  }
}

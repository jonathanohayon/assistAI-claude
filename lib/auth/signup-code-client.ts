// Neutral sign-up (VP): THE browser calls of the sign-up code page, for every
// site (reception and leads /<l>/verify-email, vox /<l>/verification). The one
// module that names these routes.
//
// The password is chosen AFTER the code (VP decision, 04/12):
//   1. POST VERIFY_CODE_PATH { email, code } → 200 { ok: true, setup }: the
//      code is consumed, NO session yet, the account is not yet verified;
//      `setup` is an opaque, short-lived token for step 2;
//   2. POST SET_PASSWORD_PATH { setup, password, timeZone? } → 200 { ok: true,
//      next } and the session cookie: the ONE response that signs anybody in.
//      `timeZone` (F4) is the browser's IANA zone, sent when readable; the
//      server keeps it on a vox account only and never fails on it.
// `setup` lives in the page's MEMORY only (lib/auth/signup-flow.ts): never in
// the URL, storage, a log or the DOM.
//
// No session is needed: the server resolves the site from the request; the
// body NEVER carries a site. Relative URLs only (the vox CSP allows
// connect-src 'self').
//
// Client-safe: imports nothing.

// app/api/auth/verify-code, app/api/auth/resend-code and
// app/api/auth/set-password (POST, no session).
export const VERIFY_CODE_PATH = "/api/auth/verify-code";
export const RESEND_CODE_PATH = "/api/auth/resend-code";
export const SET_PASSWORD_PATH = "/api/auth/set-password";

export type CodeFetch = (input: string, init?: RequestInit) => Promise<Response>;

const post = (deps: { fetch: CodeFetch }, url: string, body: Record<string, string>) =>
  deps.fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const readJson = async (res: Response): Promise<Record<string, unknown>> => {
  try {
    const body = (await res.json()) as unknown;
    return body !== null && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** "ok" carries the step-2 token; "rate_limited": a 429, the same for any address; anything else is ONE neutral answer. */
export type VerifyCodeOutcome = { kind: "ok"; setup: string } | { kind: "invalid_code" } | { kind: "rate_limited" };

/** The code field's `pattern`: the digits, with spaces anywhere (a pasted « 123 456 »); no maxLength, it would cut the paste. */
export const codeInputPattern = (digits: number): string => `\\s*(?:[0-9]\\s*){${digits}}`;

/** An opaque token as the page accepts it: a non-empty string, bounded. */
const isSetup = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 512;

/**
 * POST { email, code }. 200 { ok: true, setup } → "ok". EVERY other answer
 * (400 invalid_code, a 5xx, a network failure, a malformed body, a 200
 * without a setup token) → "invalid_code": the page has one sentence for all
 * of them, so it never says whether the address has an account or why.
 * A 429 → "rate_limited": the limits run BEFORE the account lookup
 * (lib/verification-limits/verify.ts), so it says nothing about the address,
 * and « not valid » would be false for a right code.
 */
export async function verifySignupCode(email: string, code: string, deps: { fetch: CodeFetch }): Promise<VerifyCodeOutcome> {
  try {
    const res = await post(deps, VERIFY_CODE_PATH, { email, code });
    if (res.status === 429) return { kind: "rate_limited" };
    if (res.status !== 200) return { kind: "invalid_code" };
    const body = await readJson(res);
    return body.ok === true && isSetup(body.setup) ? { kind: "ok", setup: body.setup } : { kind: "invalid_code" };
  } catch {
    return { kind: "invalid_code" };
  }
}

/**
 * Step 2's answers:
 *   "ok"            the session cookie is set; go to `next` (the server's);
 *   "too_short"     the server's password rule refused it (the page checks first);
 *   "invalid_setup" expired / used / unknown token: back to the code step;
 *   "rate_limited"  a 429: the token is kept, the visitor stays on step 2
 *                   (« Réessayez dans quelques minutes. »);
 *   "retry_later"   a 5xx, the network: the token may still be good, the
 *                   visitor stays on step 2 (« Réessayez plus tard. »).
 */
export type SetPasswordOutcome =
  | { kind: "ok"; next: string }
  | { kind: "too_short" }
  | { kind: "invalid_setup" }
  | { kind: "rate_limited" }
  | { kind: "retry_later" };

/**
 * The server's `next`, kept only when it is a path of THIS origin ("/x",
 * never "//host", a backslash, a scheme or a control character): the guard
 * against a redirect off the site. Anything else → "/" (the site's home, now
 * signed in): the page never invents a product destination of its own.
 */
export function safeNext(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 512) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  if ([...raw].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return "/";
  return raw;
}

/**
 * F4: the browser's own IANA zone (`Intl.DateTimeFormat().resolvedOptions()
 * .timeZone`), or null when it cannot be read. Never throws: the sign-up never
 * fails on a zone (the server stores NULL for an absent / invalid one, and on
 * a vox account only).
 */
export function browserTimeZone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof tz === "string" && tz.length > 0 && tz.length <= 64 ? tz : null;
  } catch {
    return null;
  }
}

/** POST { setup, password, timeZone? } (timeZone = the browser's, when readable). See SetPasswordOutcome. */
export async function setSignupPassword(setup: string, password: string, deps: { fetch: CodeFetch }): Promise<SetPasswordOutcome> {
  try {
    const timeZone = browserTimeZone();
    const res = await post(deps, SET_PASSWORD_PATH, timeZone ? { setup, password, timeZone } : { setup, password });
    const body = await readJson(res);
    if (res.status === 200 && body.ok === true) return { kind: "ok", next: safeNext(body.next) };
    if (res.status === 400 && body.error === "too_short") return { kind: "too_short" };
    // invalid_setup, and any other 400: the token is not usable; a new code.
    if (res.status === 400) return { kind: "invalid_setup" };
    if (res.status === 429) return { kind: "rate_limited" };
    return { kind: "retry_later" };
  } catch {
    return { kind: "retry_later" };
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
    const res = await post(deps, RESEND_CODE_PATH, { email });
    return res.status === 429 ? "rate_limited" : "sent";
  } catch {
    return "sent";
  }
}

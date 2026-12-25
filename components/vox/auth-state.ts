// V4: the states the vox sign-in / sign-up server actions hand back to their
// forms (app/vox-site/[locale]/auth-actions.ts). Plain data: a password is
// never sent back, only the e-mail the visitor typed.

// "rate_limited": the sign-in guess limit (or its limiter unavailable), the
// same for every address: « Réessayez dans quelques minutes. »
export type VoxSignInError = "credentials" | "missing" | "generic" | "auth_unavailable" | "rate_limited";
export type VoxSignInState = { error?: VoxSignInError; email?: string };

// Neutral sign-up (VP): no code says an address has an account (an existing
// address lands on the check-inbox page like a new one).
export type VoxSignUpError = "invalid" | "rate_limited" | "generic" | "signup_unavailable" | "auth_unavailable";

/**
 * Sign-ups are closed for now (the server refuses BEFORE creating any
 * account while the vox sender is not configured: the e-mail action answers
 * error "signup_unavailable", Google lands on /<l>/inscription?notice=
 * signup_unavailable). Not an error for the visitor: a calm info line.
 * The ONE code allow-listed for that notice.
 */
export const SIGNUP_UNAVAILABLE = "signup_unavailable";

/**
 * The server may refuse the vox auth server actions while per-host auth is
 * not on ({ ok: false, error: "auth_unavailable" }): a calm info line too,
 * on /connexion ("La connexion ouvre très bientôt.") and /inscription (the
 * sign-up line). Never the raw code.
 */
// The page-state code; equal to lib/auth/site-auth.ts AUTH_UNAVAILABLE.error
// (the server's one owner; pinned by vox-auth.test.ts, since this module
// is imported by client components and stays env-free).
export const AUTH_UNAVAILABLE = "auth_unavailable";

/** /inscription?notice=…: only SIGNUP_UNAVAILABLE shows anything. */
export function signUpUnavailableNotice(raw: unknown): boolean {
  return raw === SIGNUP_UNAVAILABLE;
}
export type VoxSignUpState = { error?: VoxSignUpError; email?: string };

export type VoxFormAction<S> = (state: S, formData: FormData) => Promise<S>;

/**
 * The vox sign-in page's notices (?notice=…): anything else shows nothing.
 * "exists": a Google sign-up on an address that already has a vox account
 * (lib/auth/google-sign-in.ts, sent here by the proxy's per-site sign-in path).
 */
export const VOX_SIGN_IN_NOTICES = ["reset", "created", "exists"] as const;
export type VoxSignInNotice = (typeof VOX_SIGN_IN_NOTICES)[number];

export function signInNotice(raw: unknown): VoxSignInNotice | null {
  return (VOX_SIGN_IN_NOTICES as readonly unknown[]).includes(raw) ? (raw as VoxSignInNotice) : null;
}

/**
 * ?error=<Auth.js code> (Auth.js's pages.error, sent here by the proxy): ONE
 * neutral sentence for ANY value, empty or unknown included. The value itself
 * is never rendered nor matched against a list: only its presence counts.
 */
export function signInHasAuthError(raw: unknown): boolean {
  return raw !== undefined && raw !== null;
}

/**
 * ?callbackUrl=… honoured ONLY when it is a relative path of this vox site:
 * "/fr" or "/en" then "/", "?", "#" or the end; no "//" or "\" anywhere, no
 * scheme, no control character, and the same after percent-decoding (an
 * encoded "%2F%2F" or "%5C" is refused). Anything else → `fallback`
 * ("Mes agents"). The open-redirect guard of the vox sign-in page.
 */
export function safeVoxCallback(raw: unknown, fallback: string): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 512) return fallback;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return fallback;
  }
  for (const s of [raw, decoded]) {
    if (!/^\/(?:fr|en)(?:[/?#]|$)/.test(s)) return fallback;
    if (s.includes("//") || s.includes("\\") || [...s].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) || /^[a-z][a-z0-9+.-]*:/i.test(s)) return fallback;
  }
  // Last word: resolved against a vox origin, it must stay on that origin.
  const base = "https://vox.invalid";
  try {
    if (new URL(raw, base).origin !== base) return fallback;
  } catch {
    return fallback;
  }
  return raw;
}

/** /connexion?switch=1 (./SignInAgain.tsx): the form shows even to a signed-in person; signing in replaces the open session. */
export const SWITCH_ACCOUNT_PARAM = "switch";

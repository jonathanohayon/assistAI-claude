// auth.ts → callbacks.jwt, with its I/O injected so the DB suite drives it.
//
// SITE2: a session belongs to the site it was opened on.
//   - At sign-in the account is resolved WITHIN the current site: Google's
//     `user` does not carry our DB id, so it is matched by (site, e-mail);
//     a credentials `user` already comes from a (site, e-mail) lookup
//     (credentials-deps.ts), so its id is taken as is.
//   - The site is recorded in the token as `site`, but ONLY for a site other
//     than "reception": a reception token keeps today's exact shape, and a
//     token without `site` (every token issued before SITE2) reads as
//     "reception".
//   - On every later call the token's site must equal currentSite(), else
//     the callback returns null and Auth.js clears the session cookie.
// With currentSite() = "reception" (until SITE3) every token passes and none
// gains a field: behaviour is unchanged.

import { isSite, type Site } from "@/lib/sites";

export interface JwtCallbackDeps {
  site(): Promise<Site>;
  /** Our user id for `email` on `site`, or null. */
  findUserIdBySiteEmail(site: Site, email: string): Promise<string | null>;
}

type TokenLike = { sub?: string; email?: string | null; site?: unknown };

/** The site a token belongs to; null when its `site` is not a known site. */
export function tokenSite(token: TokenLike): Site | null {
  if (token.site === undefined) return "reception";
  return isSite(token.site) ? token.site : null;
}

export async function jwtCallback<T extends TokenLike>(
  { token, user, account }: { token: T; user?: { id?: string } | null; account?: { provider?: string } | null },
  deps: JwtCallbackDeps,
): Promise<T | null> {
  const site = await deps.site();
  if (account?.provider === "google" && token.email) {
    const id = await deps.findUserIdBySiteEmail(site, token.email.toLowerCase());
    if (id) token.sub = id;
    if (site !== "reception") token.site = site;
  } else if (user) {
    token.sub = user.id;
    if (site !== "reception") token.site = site;
  }
  if (tokenSite(token) !== site) return null;
  return token;
}

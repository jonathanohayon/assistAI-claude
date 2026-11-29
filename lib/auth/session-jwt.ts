// auth.ts → callbacks.jwt, with its I/O injected so the unit suite drives
// every branch and the DB suite runs it against a real Postgres.
//
// Runs at sign-in (user/account set) and on EVERY later request that reads
// the session (auth(), the session endpoint). Returning null makes Auth.js
// treat the request as signed out and clear the cookie (@auth/core
// lib/actions/session.js: `token !== null` else `sessionStore.clean()`).
//
// The password binding (lib/auth/password-fingerprint.ts): at sign-in the
// token gets `pwfp` = fingerprint(current password_hash); on every request
// the CURRENT row is re-read (one explicit-pick read) and a mismatch, a
// missing claim or a deleted account ends the session.
//
// SITE2: a session belongs to one site. Both reads run within currentSite()
// (deps.site): Google's e-mail is matched by (site, e-mail), and every
// id read is `id AND site`, so an account of another site reads as "no row"
// and the session ends, exactly like a deleted account. With currentSite() =
// "reception" (until SITE3) and every row on reception, nothing changes: same
// rows read, same token fields.

import type { JWT } from "next-auth/jwt";

import type { Site } from "@/lib/sites";

import {
  passwordFingerprint,
  rotationProofValid,
  sessionPasswordValid,
} from "@/lib/auth/password-fingerprint";

export interface SessionJwtDeps {
  /** The site of this request (lib/auth/account-lookup.ts currentSite). */
  site(): Promise<Site>;
  /** Google sign-in: the account (id + current hash) by lower-cased email, on `site` only. */
  findByEmail(email: string, site: Site): Promise<{ id: string; passwordHash: string } | null | undefined>;
  /** Every other call: the current hash of the account behind token.sub, if it is on `site`. */
  findPasswordHash(userId: string, site: Site): Promise<string | null | undefined>;
}

export interface SessionJwtParams {
  token: JWT;
  user?: { id?: string | null } | null;
  account?: { provider?: string } | null;
  trigger?: "signIn" | "signUp" | "update";
  session?: unknown;
}

/** The key the server-side update() carries; see app/api/dashboard/set-password. */
export const ROTATION_FIELD = "pwfpRotation";

export async function sessionJwt(params: SessionJwtParams, deps: SessionJwtDeps): Promise<JWT | null> {
  const { token, user, account } = params;
  const site = await deps.site();

  // ── Sign-in: bind the new token to the account's current password ──────
  if (account?.provider === "google") {
    // The Google `user` does not carry our DB id: resolve it by email so
    // token.sub (and so session.user.id) points at our tenant.
    const email = typeof token.email === "string" ? token.email.toLowerCase() : "";
    const row = email ? await deps.findByEmail(email, site) : undefined;
    if (!row || typeof row.passwordHash !== "string") return null;
    token.sub = row.id;
    token.pwfp = passwordFingerprint(row.passwordHash);
    return token;
  }
  if (user) {
    if (!user.id) return null;
    const hash = await deps.findPasswordHash(user.id, site);
    if (typeof hash !== "string") return null;
    token.sub = user.id;
    token.pwfp = passwordFingerprint(hash);
    return token;
  }

  // ── Every later request: the token must match the CURRENT password ─────
  if (typeof token.sub !== "string" || !token.sub) return null;
  const current = await deps.findPasswordHash(token.sub, site);
  // A deleted account (no row), an account of another site (no row on this
  // site) or an unreadable hash ends the session.
  if (typeof current !== "string") return null;

  // The caller's own session after set-password: the route hands a proof
  // only the server can compute (old → new fingerprint for this user). Any
  // other update payload (the client-reachable session endpoint) is ignored.
  if (params.trigger === "update") {
    const proof = (params.session as Record<string, unknown> | null | undefined)?.[ROTATION_FIELD];
    const next = passwordFingerprint(current);
    if (proof !== undefined && rotationProofValid(proof, token.sub, token.pwfp, next)) {
      token.pwfp = next;
    }
  }

  if (!sessionPasswordValid(token.pwfp, current)) return null;
  return token;
}

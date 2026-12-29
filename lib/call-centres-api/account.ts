// The account acting through a session of the internal call-centres API.
// SERVER-ONLY. It comes from the signed token only, and is read again on
// every call, so a password change, a deletion or a sign-out takes effect at
// the next one.

import type { NextRequest, NextResponse } from "next/server";

import { canonicalTimeZone } from "@/lib/account-timezone";
import { userIdOnSite } from "@/lib/auth/account-lookup";
import { sessionPasswordValid } from "@/lib/auth/password-fingerprint";
import { accountChanged } from "@/lib/connectors/expected-account";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";

import { accountChangedAnswer, signedOut } from "./answers";
import { sessionEnded } from "./ended-sessions";
import { readSession, type SessionClaims } from "./session-token";
import { CALL_CENTRES_SITE } from "./site";

/** GET /account's answer. */
export type Account = {
  id: string;
  email: string;
  displayName: string;
  locale: "fr" | "en";
  timeZone: string;
  country: string;
};

const DEFAULT_TIME_ZONE = "Europe/Paris";
// Accounts store no country.
const COUNTRY = "FR";

/**
 * The account of a session whose token was read as live, or null: the session
 * was ended, or the account is gone, on another site, not a plain user, not
 * verified, or its password changed since. A database error throws.
 */
export async function accountOfSession(claims: SessionClaims): Promise<Account | null> {
  if (await sessionEnded(claims.sessionId)) return null;
  const [u] = await db
    .select({
      id: users.id,
      email: users.email,
      role: users.role,
      emailVerified: users.emailVerified,
      passwordHash: users.passwordHash, // read for its fingerprint, never returned
      displayName: users.displayName,
      locale: users.locale,
      timeZone: users.timeZone,
    })
    .from(users)
    .where(userIdOnSite(CALL_CENTRES_SITE, claims.userId))
    .limit(1);
  if (!u || u.role !== "user" || u.emailVerified !== true) return null;
  if (!sessionPasswordValid(claims.fingerprint, u.passwordHash)) return null;
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    locale: u.locale === "en" ? "en" : "fr",
    timeZone: canonicalTimeZone(u.timeZone) ?? DEFAULT_TIME_ZONE,
    country: COUNTRY,
  };
}

/**
 * The acting account of a request (x-cc-session), or the answer to send: 401
 * signed_out, the same for every reason; or 409 account_changed when
 * x-cc-expected-account, the account the page was opened with, is present and
 * is not the session's. That header is only compared: it never chooses.
 */
export async function requireAccount(
  req: NextRequest,
): Promise<{ ok: true; account: Account; claims: SessionClaims } | { ok: false; response: NextResponse }> {
  const reading = readSession(req.headers.get("x-cc-session"));
  const account = reading.state === "live" ? await accountOfSession(reading.claims) : null;
  if (reading.state !== "live" || !account) return { ok: false, response: signedOut() };
  if (accountChanged(req.headers.get("x-cc-expected-account"), account.id)) return { ok: false, response: accountChangedAnswer() };
  return { ok: true, account, claims: reading.claims };
}

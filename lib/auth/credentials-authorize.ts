// The Credentials provider's authorize (auth.ts), with its I/O injected so the
// unit suite drives every branch. An account with no usable password (the ""
// sentinel set by provisionTenant for Google accounts and by a Google link
// that cleared a pre-verification password, or a NULL read defensively) is
// ALWAYS refused: no hash is ever compared against a missing one.
//
// Guess limits (lib/auth/sign-in-limit.ts), on every site (one path):
//   - the counters are checked (and a slot reserved) BEFORE any compare; a
//     limited attempt, or a limiter that cannot answer (DB down, AUTH_SECRET
//     unset), throws SignInRateLimited: Auth.js CredentialsSignin with code
//     "rate_limited", no compare, the same for a known and an unknown address;
//   - past the limiter, EVERY outcome runs exactly one bcrypt compare: the
//     stored hash, or SIGN_IN_DUMMY_HASH (same cost) for an unknown address or
//     an account without a password; every refusal is the same `null`
//     (CredentialsSignin, code "credentials");
//   - an UNVERIFIED account is refused like a wrong password (same compare,
//     same null): its password is chosen at verification;
//   - a success gives its reserved slot back (it never counts); a failure
//     keeps it, and a known account's failure counts toward the daily alert.

import type { LogEvent } from "@/lib/logger";
import { emailFields } from "@/lib/event-pii";
import { clientIp } from "@/lib/rate-limit";
import {
  SIGN_IN_DUMMY_HASH,
  SIGN_IN_LIMIT,
  SignInRateLimited,
  signInLimitKeys,
  type SignInLimitKeys,
} from "@/lib/auth/sign-in-limit";
import type { Site } from "@/lib/sites";
import { isTryAccount } from "@/lib/voice-try/ids";

export interface SignInLimitDeps {
  /** The counters' HMAC key (signInLimitKey); null → every attempt refused. */
  hashKey(): Buffer | null;
  /** reserveSignInAttempt (lib/auth/sign-in-limit-db.ts). */
  reserve(keys: SignInLimitKeys): Promise<{ ok: true; at: number } | { ok: false }>;
  /** refundSignInAttempt: a successful attempt gives its slot back. */
  refund(keys: SignInLimitKeys, at: number): Promise<void>;
  /** countAccountSignInFailure: today's failures of a known account. */
  countAccountFailure(accountId: string): Promise<{ day: string; count: number }>;
  /** The admin alert (account id + count only). Must not throw. */
  alert(a: { accountId: string; count: number; day: string }): Promise<unknown>;
}

export interface CredentialsAuthorizeDeps {
  /** The site of this sign-in (lib/auth/account-lookup.ts currentSite). */
  site(): Promise<Site>;
  /** The account of `email` on `site` only. */
  findUser(
    email: string,
    site: Site,
  ): Promise<{ id: string; email: string; passwordHash: string | null; emailVerified?: boolean | null } | null | undefined>;
  compare(password: string, hash: string): Promise<boolean>;
  log(e: LogEvent): Promise<unknown>;
  limit: SignInLimitDeps;
}

export async function credentialsAuthorize(
  creds: Partial<Record<string, unknown>> | undefined,
  deps: CredentialsAuthorizeDeps,
  request?: { headers: Headers },
): Promise<{ id: string; email: string } | null> {
  const email = String(creds?.email ?? "").trim().toLowerCase();
  const password = String(creds?.password ?? "");
  if (!email || !password) return null;

  const site = await deps.site();
  // The database cannot hold a NUL character, so no account has such an
  // address: unknown, without a lookup, then the same path as any other.
  const user = email.includes("\0") ? null : await deps.findUser(email, site);

  // ── The limiter, before any compare. Fail closed. ──────────────────────
  const refuse = async (why: "limited" | "unavailable") => {
    await deps.log({
      source: "auth",
      event: why === "limited" ? "login_rate_limited" : "login_limiter_unavailable",
      message: why === "limited" ? "Login refusé — trop d'échecs (limite)" : "Login refusé — limiteur indisponible",
      level: why === "limited" ? "warn" : "error",
      ...(user ? { userId: user.id } : {}),
    });
    return new SignInRateLimited();
  };
  const key = deps.limit.hashKey();
  if (!key) throw await refuse("unavailable");
  const ip = clientIp(request?.headers ?? new Headers());
  const keys = signInLimitKeys(key, ip, user ? { accountId: user.id } : { site, email });
  let slot: { ok: true; at: number } | { ok: false };
  try {
    slot = await deps.limit.reserve(keys);
  } catch {
    throw await refuse("unavailable");
  }
  if (!slot.ok) throw await refuse("limited");

  // ── Exactly one compare on every path from here. ────────────────────────
  // An UNVERIFIED account never signs in with a password (neutral sign-up,
  // VP): the password is chosen at verification (POST /api/auth/set-password),
  // so an unverified row's password, if any (a legacy row), may be a
  // stranger's. It is refused exactly like a wrong password: the same
  // compare (against the dummy hash), the same null.
  const verified = !!user && user.emailVerified === true;
  // The vox try account (#669) never signs in: the lookup already excludes it
  // (lib/auth/account-lookup.ts siteEmailMatch); this is the second lock.
  const usable = !!user && verified && !isTryAccount(user.id) && typeof user.passwordHash === "string" && user.passwordHash !== "";
  let ok = false;
  try {
    ok = await deps.compare(password, usable ? (user.passwordHash as string) : SIGN_IN_DUMMY_HASH);
  } catch {
    // A malformed stored hash refuses the sign-in, it never throws.
    ok = false;
  }
  ok = ok && usable;

  if (ok && user) {
    try {
      await deps.limit.refund(keys, slot.at);
    } catch {
      // The slot then expires with the window; the sign-in still succeeds.
    }
    await deps.log({
      source: "auth",
      event: "login_success",
      message: "Login réussi",
      userId: user.id,
    });
    return { id: user.id, email: user.email };
  }

  // A failure: its reserved slot stays counted.
  if (!user) {
    await deps.log({
      source: "auth",
      event: "login_failed",
      message: "Login refusé — email inconnu",
      level: "warn",
      // No account, so no personal field at all: this row is reached by no
      // scrub (ACCOUNTLESS_EVENTS). Nothing reads the address hash.
    });
    return null;
  }

  try {
    const { day, count } = await deps.limit.countAccountFailure(user.id);
    if (count === SIGN_IN_LIMIT.alertPerDay) await deps.limit.alert({ accountId: user.id, count, day });
  } catch {
    // The daily alert is best effort; the refusal stands either way.
  }

  if (!verified) {
    await deps.log({
      source: "auth",
      event: "login_unverified",
      message: "Login email refusé — compte non vérifié",
      level: "warn",
      userId: user.id,
      metadata: emailFields(email),
    });
    return null;
  }

  // No usable password (Google account, or a Google link that cleared the
  // password set before verification). The dedicated event lets the login
  // page say "sign in with Google" rather than "wrong credentials".
  if (!usable) {
    await deps.log({
      source: "auth",
      event: "login_no_password",
      message: "Login email refusé — compte sans mot de passe (Google)",
      level: "warn",
      userId: user.id,
      metadata: emailFields(email),
    });
    return null;
  }
  await deps.log({
    source: "auth",
    event: "login_failed",
    message: `Login refusé — mot de passe incorrect`,
    level: "warn",
    userId: user.id,
    metadata: emailFields(email),
  });
  return null;
}

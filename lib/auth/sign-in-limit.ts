// Guess limits on the credentials sign-in (lib/auth/credentials-authorize.ts),
// shared by every site (reception, vox, leads: one authorize path). Pure part:
// the rule, the hashed keys, the "limited" error. The DB part is
// lib/auth/sign-in-limit-db.ts.
//
// The rule (VP spec):
//   1. per client IP: 20 failures / 15 min → refused WITHOUT a bcrypt compare;
//   2. per (account × client IP) pair: 10 failures / 15 min → refused without
//      a compare. An UNKNOWN address keys the "account" part on the submitted
//      (normalised) address, on its site, with the same thresholds, so a
//      limited unknown address looks exactly like a limited account;
//   3. an admin alert when one account reaches 50 failures in a day (UTC):
//      the account id and the count, never an address, an IP or a password.
//      No alert for an unknown address.
//
// Only failures count. Each attempt RESERVES one slot in both counters before
// its compare (so concurrent guesses can never run more compares than the
// limit), and a SUCCESSFUL sign-in gives its own slot back: a success never
// counts, and it resets nothing else (no other counter, not even its own
// earlier failures).
//
// Keys: HMAC-SHA256 under a key derived from AUTH_SECRET (HKDF, own info
// label), base64url. No raw IP, no address, no password is stored.
// AUTH_SECRET unset → no key → every attempt refused (fail closed).
//
// The client IP is lib/rate-limit.ts clientIp: the relayed client IP ONLY
// when the vox relay pair is valid (lib/site-resolve.ts relayedClientIp, the
// one reader of the relay headers), else the direct peer IP the app uses.

import { createHmac, hkdfSync } from "node:crypto";

import { CredentialsSignin } from "next-auth";

import type { Site } from "@/lib/sites";

export const SIGN_IN_LIMIT = {
  windowMs: 15 * 60_000,
  /** Failures per client IP per window. */
  perIp: 20,
  /** Failures per (account or submitted address) × client IP per window. */
  perPair: 10,
  /** Failures per account per UTC day that raise the admin alert. */
  alertPerDay: 50,
} as const;

/**
 * The Auth.js error `code` of a refused-as-limited sign-in (limited OR
 * limiter unavailable: one neutral outcome, the same for a known and an
 * unknown address). A direct POST to the Auth.js callback redirects to
 * `/login?error=CredentialsSignin&code=rate_limited`.
 */
export const SIGN_IN_RATE_LIMITED_CODE = "rate_limited";
/** The reception sign-in page's ?error= value for that outcome. */
export const SIGN_IN_RATE_LIMITED_ERROR = "RateLimited";

/** Thrown by authorize when the attempt is refused before any compare. */
export class SignInRateLimited extends CredentialsSignin {
  code = SIGN_IN_RATE_LIMITED_CODE;
}

/** True for the "limited" refusal, whatever carries it (instance or plain shape). */
export function isSignInRateLimited(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const x = e as { type?: unknown; code?: unknown };
  return x.type === "CredentialsSignin" && x.code === SIGN_IN_RATE_LIMITED_CODE;
}

/**
 * A bcrypt hash (cost 12, the cost of every stored password hash) of a random
 * value nobody knows. Compared against for an unknown address or an account
 * without a password, so every attempt past the limiter runs exactly ONE
 * compare at the same cost: the timing does not tell those apart from a
 * wrong password. Its result is ignored (always a refusal).
 */
export const SIGN_IN_DUMMY_HASH = "$2b$12$BgxJV8cErVhL7SVVsmMAROXzkExYJe894A9UVbkep3CEorf4MJCtG";

const HKDF_INFO = "tamara-sign-in-limit-v1";
let keyCache: { secret: string; key: Buffer } | null = null;

/** The limiter's HMAC key: HKDF-SHA256(AUTH_SECRET); null when AUTH_SECRET is unset. */
export function signInLimitKey(env: Record<string, string | undefined> = process.env): Buffer | null {
  const secret = env.AUTH_SECRET;
  if (!secret) return null;
  if (keyCache?.secret !== secret) {
    keyCache = { secret, key: Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), HKDF_INFO, 32)) };
  }
  return keyCache.key;
}

const mac = (key: Buffer, value: string) => createHmac("sha256", key).update(value, "utf8").digest("base64url");

export type SignInSubject = { accountId: string } | { site: Site; email: string };

export interface SignInLimitKeys {
  ipKey: string;
  pairKey: string;
}

/** The two counter keys of one attempt. Hashes only. */
export function signInLimitKeys(key: Buffer, ip: string, subject: SignInSubject): SignInLimitKeys {
  const ipKey = mac(key, `ip:${ip}`);
  const who = "accountId" in subject ? `account:${subject.accountId}` : `address:${subject.site}\n${subject.email}`;
  return { ipKey, pairKey: mac(key, `pair:${ipKey}\n${who}`) };
}

/** The admin alert for one account (no address, no IP, no password). */
export function signInFailureAlert(accountId: string, count: number, day: string) {
  return {
    key: `sign_in_failures:${accountId}:${day}`,
    subject: "Échecs de connexion répétés sur un compte",
    body:
      `Le compte ${accountId} a ${count} échecs de connexion par mot de passe aujourd'hui (${day}, UTC). ` +
      `Les limites par IP et par compte × IP refusent déjà les essais au-delà ; ` +
      `une attaque répartie sur de nombreuses IP est signalée ici, pas bloquée.`,
    dedupMs: 24 * 60 * 60_000,
  };
}

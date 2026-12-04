// Caps on the public paths of the neutral sign-up (no session on any of them):
//   - the signup server action (each new address = a trial tenant + 1 code);
//   - POST /api/auth/resend-code (address from the body);
//   - POST /api/auth/verify-code (address + code from the body).
// Counts live in the shared DB limiter (lib/rate-limit-db.ts). IP keys are
// sha256 hex digests; the per-ADDRESS keys of the code cap and the owner
// notice are HMACs under a key derived from AUTH_SECRET (signupAddressKey),
// so no address and no IP is stored in clear, and a leaked ledger cannot be
// matched against a list of addresses.

import { createHash, createHmac, hkdfSync } from "node:crypto";

import type { Site } from "@/lib/sites";

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

// Resend: ALWAYS answered 200 { ok: true }, except a per-IP flood (429).
// Behind it, silently: a 60 s per-address cooldown, the route-wide hourly ceiling, the per-address daily
// cap on codes ISSUED (CODES_ISSUED_*, shared with the sign-up) and the 60 s
// DB cooldown of lib/verify-code.ts. Over any of them: 200, nothing sent.
export const RESEND_IP_BUCKET = "verif_resend_ip";
// 1 per 60 s per address (atomic: a burst of parallel resends issues one code),
// keyed by signupAddressKey. Silent too.
export const RESEND_COOLDOWN_BUCKET = "verif_resend_cooldown";
export const RESEND_COOLDOWN_MS = MINUTE_MS;
export const RESEND_PER_IP_PER_HOUR = 20;
export const RESEND_GLOBAL_BUCKET = "verif_resend_global";
export const RESEND_GLOBAL_PER_HOUR = 200;
/** One shared key for the route-wide ceiling. */
export const GLOBAL_ACCOUNT_ID = "all";

// Codes ISSUED per address per day (a rolling 24 h), counted on the
// sign-up AND on resend, so an address can never be sent more than 5 codes a
// day whatever mix of the two asks. Keyed by signupAddressKey.
export const CODES_ISSUED_BUCKET = "verif_codes_issued";
export const CODES_ISSUED_PER_ADDRESS_PER_DAY = 5;
export const CODES_ISSUED_GLOBAL_PER_DAY = 10_000;

// The owner notice (« Quelqu'un a essayé de créer un compte avec votre
// adresse ») to an address that already has a verified account: at most ONE
// per address per rolling day. Keyed by signupAddressKey.
export const OWNER_NOTICE_BUCKET = "signup_owner_notice";
export const OWNER_NOTICE_PER_ADDRESS_PER_DAY = 1;
export const OWNER_NOTICE_GLOBAL_PER_DAY = 2_400;

// Signup: 5 per hour per client IP, 100 per hour in total.
export const SIGNUP_BUCKET = "signup";
export const SIGNUP_PER_IP_PER_HOUR = 5;
export const SIGNUP_GLOBAL_PER_HOUR = 100;

// Verify: 10 per hour per client IP, 10 per hour per address (a code allows 5
// tries, so a real user who mistypes and asks for a new code still fits),
// 300 per hour in total.
export const VERIFY_IP_BUCKET = "verif_verify_ip";
export const VERIFY_PER_IP_PER_HOUR = 10;
export const VERIFY_ADDRESS_BUCKET = "verif_verify_address";
export const VERIFY_PER_ADDRESS_PER_HOUR = 10;
export const VERIFY_GLOBAL_BUCKET = "verif_verify_global";
export const VERIFY_GLOBAL_PER_HOUR = 300;

/** Neutral error codes these paths may return. No supplier, no env var, no raw error. */
export const VERIFICATION_ERRORS = ["rate_limited", "invalid_code"] as const;
export type VerificationError = (typeof VERIFICATION_ERRORS)[number];

/** Limiter key for an address or an IP: sha256 hex of the normalised value. */
export const limiterKey = (value: string): string =>
  createHash("sha256").update(value.trim().toLowerCase()).digest("hex");

/**
 * SITE2: limiter key for an e-mail address ON A SITE (each site counts its
 * own accounts). The reception key is BYTE-IDENTICAL to the key used before
 * sites existed (limiterKey(email)), so no counter resets at deploy; any other
 * site hashes "<site>\n<email>". No plausible address contains a newline
 * (isPlausibleEmail refuses whitespace), so a reception address can never
 * share a key with another site's.
 */
export const addressLimiterKey = (site: Site, email: string): string =>
  site === "reception" ? limiterKey(email) : limiterKey(`${site}\n${email}`);

export const normaliseEmail = (raw: unknown): string =>
  typeof raw === "string" ? raw.trim().toLowerCase() : "";

/** Same bar the signup form already used (an "@"), plus a sane length. */
export const isPlausibleEmail = (email: string): boolean =>
  email.length >= 3 && email.length <= 320 && email.includes("@") && !/\s/.test(email);

const ADDRESS_HKDF_INFO = "tamara-signup-address-v1";
let addressKeyCache: { secret: string; key: Buffer } | null = null;

/**
 * The per-address key of the code cap and of the owner notice: HMAC-SHA256
 * (base64url) of "<site>\n<normalised address>" under HKDF(AUTH_SECRET, own
 * info label). null when AUTH_SECRET is unset: the callers then send NOTHING
 * (fail closed: no code, no notice), and still answer the neutral outcome.
 */
export function signupAddressKey(site: Site, email: string, env: Record<string, string | undefined> = process.env): string | null {
  const secret = env.AUTH_SECRET;
  if (!secret) return null;
  if (addressKeyCache?.secret !== secret) {
    addressKeyCache = { secret, key: Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), ADDRESS_HKDF_INFO, 32)) };
  }
  return createHmac("sha256", addressKeyCache.key).update(`${site}\n${email.trim().toLowerCase()}`, "utf8").digest("base64url");
}

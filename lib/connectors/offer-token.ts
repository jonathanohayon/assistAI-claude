// The signed number OFFER (connector numbers, propose → claim) — SERVER-ONLY.
//
// propose answers ≤ OFFER_MAX_NUMBERS numbers + an offer token naming them;
// the claim buys ONLY a number named by a valid token issued to THIS account
// for THIS connector, less than OFFER_TTL_MS ago. So nobody buys a number the
// product never offered them (an arbitrary +972 sent to the claim route).
//
// Format: base64url(JSON { v: 2, u: userId, c: connectorId, n: [e164…],
//         g: country, t: number type, exp })
//         + "." + base64url(HMAC-SHA256(offerKey, <the first part>)).
//   exp = milliseconds since the epoch (issued at + OFFER_TTL_MS).
// SIGNED, not encrypted: anyone can read it in the browser. It carries ids and
// the numbers already shown to the same account; never a secret, never our price.
//
// Key: the current SECRETS_KEY (E1's master key, parsed and validated by
// lib/crypto/secret-box.ts currentKeyForDerivation: the repo's one master
// secret, every server purpose key derives from it; never a new env var),
// DERIVED with its own label before use:
//   offerKey = HMAC-SHA256(SECRETS_KEY bytes, OFFER_KEY_LABEL)
//   mac      = HMAC-SHA256(offerKey, body)
// The raw secret never signs a token, so an offer token can never verify as
// any other value made with SECRETS_KEY, nor the reverse.
// No SECRETS_KEY (or a malformed one) → no key: propose refuses (503
// offer_unavailable) and every claim fails closed (400 offer_invalid).
// Rotating SECRETS_KEY voids the offers in flight (the customer asks again).
// The key is never logged, returned or put in an error message.
import { createHmac, timingSafeEqual } from "node:crypto";

import { currentKeyForDerivation } from "@/lib/crypto/secret-box";
// Installs E1's misconfigured-key reporter, as lib/crypto/derived-keys.ts does.
import "@/lib/crypto/unreadable-secret";

import type { NumberTerms } from "./number-countries";

type Env = Record<string, string | undefined>;

/** The derivation label: the ONE place it is written. */
export const OFFER_KEY_LABEL = "connector-number-offer-v1";
export const OFFER_TOKEN_VERSION = 2;
/** An offer is valid for 10 minutes. */
export const OFFER_TTL_MS = 10 * 60_000;
/** The most numbers one proposal shows (and one token names): ./offer-limits.ts, client-safe, shared with the wizard. */
export { OFFER_MAX_NUMBERS } from "./offer-limits";
/** A token longer than this is refused before any parsing. */
const MAX_TOKEN_LENGTH = 2048;

/** The clock, swappable by the tests (fixed instants); production never reassigns it. */
export const offerTokenDeps = { now: (): number => Date.now() };

/** The offer key (derived from SECRETS_KEY), or null when SECRETS_KEY is unset / malformed. Never throws. */
export function offerKey(env: Env = process.env): Buffer | null {
  const master = currentKeyForDerivation(env);
  if (!master) return null;
  return createHmac("sha256", master).update(OFFER_KEY_LABEL, "utf8").digest();
}

const b64u = (b: Buffer) => b.toString("base64url");
const mac = (key: Buffer, body: string) => createHmac("sha256", key).update(body, "utf8").digest();
const norm = (id: string) => id.toLowerCase();

/** What the token says of the offer. The price stays on the server (numberTerms at claim). */
export type OfferedTerms = Pick<NumberTerms, "country" | "type">;

export type OfferClaims = { userId: string; connectorId: string; e164s: readonly string[]; terms: OfferedTerms; exp: number };

/** Signs an offer with `key` (offerKey(); the tests pass others to prove they are refused). */
export function signOffer(claims: OfferClaims, key: Buffer): string {
  const body = b64u(
    Buffer.from(
      JSON.stringify({
        v: OFFER_TOKEN_VERSION,
        u: norm(claims.userId),
        c: norm(claims.connectorId),
        n: [...claims.e164s],
        g: claims.terms.country,
        t: claims.terms.type,
        exp: claims.exp,
      }),
      "utf8",
    ),
  );
  return `${body}.${b64u(mac(key, body))}`;
}

/** A fresh token for these numbers (exp = now + OFFER_TTL_MS), or null without a key. */
export function issueOffer(args: Omit<OfferClaims, "exp">, env: Env = process.env): string | null {
  const key = offerKey(env);
  if (!key) return null;
  return signOffer({ ...args, exp: offerTokenDeps.now() + OFFER_TTL_MS }, key);
}

export type OfferRefusal = "offer_invalid" | "offer_expired";

/**
 * Whether `token` lets THIS account claim THIS number for THIS connector.
 * In order: a key exists; the shape; the signature (timing-safe) BEFORE
 * anything in the body is trusted; v = 2; not expired (offer_expired); the
 * account, the connector, the country, the number in the list (offer_invalid). Any
 * other failure → offer_invalid. Pure given the key and `nowMs`; never throws.
 */
export function verifyOffer(
  token: unknown,
  expect: { userId: string; connectorId: string; e164: string; country: string },
  key: Buffer | null,
  nowMs: number,
): OfferRefusal | null {
  if (!key) return "offer_invalid";
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN_LENGTH) return "offer_invalid";
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return "offer_invalid";
  const [body, sig] = parts;
  const expected = mac(key, body);
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return "offer_invalid";
  let c: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "offer_invalid";
    c = parsed as Record<string, unknown>;
  } catch {
    return "offer_invalid";
  }
  if (c.v !== OFFER_TOKEN_VERSION) return "offer_invalid";
  if (typeof c.u !== "string" || typeof c.c !== "string" || !Array.isArray(c.n) || typeof c.exp !== "number" || !Number.isFinite(c.exp)) {
    return "offer_invalid";
  }
  if (nowMs >= c.exp) return "offer_expired";
  if (c.u !== norm(expect.userId) || c.c !== norm(expect.connectorId)) return "offer_invalid";
  // +1 is several countries: the one shown is the one bought.
  if (c.g !== expect.country || !c.n.includes(expect.e164)) return "offer_invalid";
  return null;
}

/** The terms inside a token that verifyOffer ACCEPTED (never call it on another one). */
export function offerTerms(token: string): OfferedTerms {
  const c = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8")) as { g: string; t: NumberTerms["type"] };
  return { country: c.g, type: c.t };
}

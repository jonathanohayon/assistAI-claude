// The per-ADDRESS key of the neutral sign-up's daily caps (codes issued,
// owner notice): lib/verification-limits/policy.ts re-exports it. An HMAC,
// not a plain hash, so a leaked limiter ledger cannot be matched against a
// list of addresses. SERVER-ONLY.
import { createHmac, hkdfSync } from "node:crypto";

import type { Site } from "@/lib/sites";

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

// Session ↔ password binding, WITHOUT a migration. Sessions are stateless
// JWTs, so a session cannot be revoked server-side; instead every JWT carries
// `pwfp`, a fingerprint of the account's password_hash at sign-in time, and
// the jwt callback (lib/auth/session-jwt.ts) recomputes it from the CURRENT
// row on every request. Any write that clears, sets or changes password_hash
// therefore ends every session issued before it, whoever wrote it.
//
// The fingerprint is an HMAC, never the hash: the JWT is only signed and
// encrypted by Auth.js, and even a leaked token must not hand out a bcrypt
// hash to crack offline. The HMAC key is derived from AUTH_SECRET with HKDF
// (its own info label), never the raw secret, and cached per secret value.
//
// sessionPasswordValid is the ONE place the check lives: a future
// `session_version` column would replace its body, not its callers.

import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

const HKDF_INFO = "tamara-pwfp-v1";
const FP_LABEL = "pwfp-v1:";
const ROTATE_LABEL = "pwfp-rotate-v1:";
/** Truncation of the HMAC output, in bytes (16 bytes = 22 base64url chars). */
export const FINGERPRINT_BYTES = 16;

let cached: { secret: string; key: Buffer } | null = null;

function fingerprintKey(): Buffer {
  const secret = process.env.AUTH_SECRET;
  // Fail closed: without a secret no fingerprint can be computed, so no
  // session can be issued or accepted (Auth.js itself refuses to run then).
  if (!secret) throw new Error("AUTH_SECRET is not set: cannot fingerprint sessions");
  if (cached?.secret !== secret) {
    const key = Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), HKDF_INFO, 32));
    cached = { secret, key };
  }
  return cached.key;
}

function mac(message: string): string {
  return createHmac("sha256", fingerprintKey()).update(message).digest().subarray(0, FINGERPRINT_BYTES).toString("base64url");
}

/** The pwfp claim for a password_hash value. "" (no password) has one too. */
export function passwordFingerprint(passwordHash: string): string {
  return mac(FP_LABEL + passwordHash);
}

/** Constant-time comparison of two fingerprint strings (false on any non-string). */
export function fingerprintsEqual(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

/**
 * Is a session carrying `tokenFingerprint` still valid for an account whose
 * CURRENT password_hash is `currentHash`? A missing claim (every session
 * issued before this check shipped) is refused, never grandfathered.
 */
export function sessionPasswordValid(tokenFingerprint: unknown, currentHash: string): boolean {
  return fingerprintsEqual(tokenFingerprint, passwordFingerprint(currentHash));
}

/**
 * Proof that the SERVER (POST /api/dashboard/set-password) rotated this
 * user's password from `oldFingerprint` to `newFingerprint`. Handed to
 * Auth.js's update() so the caller's own session moves to the new
 * fingerprint; the client-reachable session update endpoint cannot forge it
 * (it needs the derived key) and the proof never leaves the server.
 */
export function rotationProof(userId: string, oldFingerprint: string, newFingerprint: string): string {
  return mac(`${ROTATE_LABEL}${userId}:${oldFingerprint}:${newFingerprint}`);
}

export function rotationProofValid(proof: unknown, userId: string, oldFingerprint: unknown, newFingerprint: string): boolean {
  if (typeof oldFingerprint !== "string") return false;
  return fingerprintsEqual(proof, rotationProof(userId, oldFingerprint, newFingerprint));
}

// The current-password check of POST /api/dashboard/set-password, behind a
// DB-backed guess limit (lib/rate-limit-db.ts): counted in the database, so it
// holds across replicas and survives deploys (the in-memory limiter it
// replaces reset on every deploy and multiplied by the replica count).
//
// Order, per attempt: consume one slot, THEN compare. A refused slot (the
// 11th attempt in the window) answers "limited" without a bcrypt compare, and
// a limiter that cannot answer (DB down, timeout) answers "unavailable"
// without one either: fail closed, never an unlimited compare.
//
// What counts: every attempt that reaches the compare, i.e. a password
// account sending a non-empty current password (the same point the in-memory
// limiter was hit). In practice those are the wrong guesses: a right one
// changes the password and ends the guessing. A missing current password
// (403 current_password_required) and an account without a password (Google,
// no current asked) consume nothing.
//
// The ledger key is the account id ONLY (lib/rate-limit-db-core.ts stores
// { "<user id>": [epoch ms, ...] }): no password, no hash, no address.

import type { RateLimitResult } from "@/lib/rate-limit-db-core";

export const SET_PASSWORD_GUESS_BUCKET = "set_password_guess";
export const SET_PASSWORD_GUESS_RULE = {
  windowMs: 15 * 60_000,
  /** Attempts per account per window (unchanged from the in-memory limiter). */
  perAccount: 10,
  /**
   * Route-wide ceiling: bounds the ledger row (one timestamp per accepted
   * attempt). 100 accounts guessing at their limit at once; signed-in
   * sessions only, so far above any real use.
   */
  global: 1000,
} as const;

export interface CurrentPasswordGuardDeps {
  /** consumeRateLimit (lib/rate-limit-db.ts). */
  consume(args: {
    bucket: string;
    accountId: string;
    windowMs: number;
    perAccount: number;
    global: number;
  }): Promise<RateLimitResult>;
  /** bcrypt.compare. */
  compare(password: string, hash: string): Promise<boolean>;
}

export type CurrentPasswordVerdict =
  | { ok: true }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "limited"; retryAfterSec: number }
  | { ok: false; reason: "unavailable" };

export async function checkCurrentPassword(
  userId: string,
  current: string,
  storedHash: string,
  deps: CurrentPasswordGuardDeps,
): Promise<CurrentPasswordVerdict> {
  let slot: RateLimitResult;
  try {
    slot = await deps.consume({ bucket: SET_PASSWORD_GUESS_BUCKET, accountId: userId, ...SET_PASSWORD_GUESS_RULE });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (!slot.ok) return { ok: false, reason: "limited", retryAfterSec: slot.retryAfterSec };

  let match = false;
  try {
    match = await deps.compare(current, storedHash);
  } catch {
    // A malformed stored hash refuses, it never throws.
    match = false;
  }
  return match ? { ok: true } : { ok: false, reason: "invalid" };
}

// The sign-up verification code (6 digits, by e-mail).
//
// Security:
//   - the clear code is never stored: a bcrypt hash in email_verifications;
//   - valid CODE_TTL_MINUTES (15) after it is issued, then refused;
//   - MAX_ATTEMPTS (5) tries per code: each try is RESERVED atomically before
//     its compare (so concurrent guesses never run more than 5 compares on one
//     code), and the 5th wrong try VOIDS the code (consumed_at set): a new code
//     must be asked for;
//   - one active code per user: issuing one consumes the earlier ones;
//   - MIN_RESEND_INTERVAL_MS (60 s) between two codes of one user (resend).
// The caps on how many codes an ADDRESS may receive per day, and on who may
// ask, live in lib/verification-limits/*.

import { randomInt } from "node:crypto";

import bcrypt from "bcryptjs";
import { and, desc, eq, isNull, sql as drizzleSql } from "drizzle-orm";

import { db } from "@/lib/db";
import { emailVerifications } from "@/lib/db/schema";

/** Digits of a sign-up code. Read by the code pages (lib/auth/check-inbox.ts). */
export const CODE_LENGTH = 6;
/** Validity of a sign-up code, in minutes: stated in the e-mail and on the code page. */
export const CODE_TTL_MINUTES = 15;
export const CODE_TTL_MS = CODE_TTL_MINUTES * 60 * 1000;
/** Tries per code; the last wrong one voids it. */
export const MAX_ATTEMPTS = 5;
const MIN_RESEND_INTERVAL_MS = 60 * 1000; // 60s
const CODE_HASH_COST = 10;

/** Exactly CODE_LENGTH ASCII digits. */
export const CODE_FORMAT = new RegExp(`^\\d{${CODE_LENGTH}}$`);

// Equal-time padding for the public verify route: every outcome that does not
// reach a real comparison (unknown address, no active code, expired code,
// attempts exhausted, an already verified account) runs one bcrypt compare
// against this throwaway hash, at the same cost as a real code hash, so the
// answer time does not tell which case it was. The hashed value is random and
// never stored.
let dummyHash: Promise<string> | null = null;
const getDummyHash = (): Promise<string> => {
  dummyHash ??= bcrypt.hash(crypto.randomUUID(), CODE_HASH_COST);
  return dummyHash;
};

/**
 * THE bcrypt compare of the code paths (an object so the DB suite can count
 * the compares of each path: exactly one, whatever the outcome).
 */
export const codeCompare = {
  compare: (code: string, hash: string): Promise<boolean> => bcrypt.compare(code, hash),
};

/** One bcrypt compare that can never match. */
export async function burnCodeCompare(code: string): Promise<void> {
  await codeCompare.compare(code, await getDummyHash());
}

/** CODE_LENGTH uniformly random digits (node:crypto randomInt: no modulo bias). */
export const generateCode = (): string => String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, "0");

/** The transaction handle createEmailVerification hands to `inSameTransaction`. */
export type CodeTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface CreateResult {
  ok: boolean;
  code?: string;
  cooldownSeconds?: number;
  reason?: string;
}

/**
 * Issues a new code for this user, consuming any earlier unconsumed one.
 * Returns the code IN CLEAR (to send by e-mail); only its hash is stored.
 *
 * A code issued less than 60 s ago → `cooldown`, nothing issued (unless
 * skipCooldown: the sign-up's first code). `gate` (the per-address daily cap)
 * runs after the cooldown and BEFORE anything is written: false → `capped`,
 * nothing issued and the active code (if any) stays valid.
 */
export async function createEmailVerification(
  userId: string,
  options: { skipCooldown?: boolean; gate?: () => Promise<boolean>; inSameTransaction?: (tx: CodeTx) => Promise<void> } = {},
): Promise<CreateResult> {
  if (!options.skipCooldown) {
    const [recent] = await db
      .select({ createdAt: emailVerifications.createdAt })
      .from(emailVerifications)
      .where(eq(emailVerifications.userId, userId))
      .orderBy(desc(emailVerifications.createdAt))
      .limit(1);
    if (recent) {
      const elapsed = Date.now() - new Date(recent.createdAt).getTime();
      if (elapsed < MIN_RESEND_INTERVAL_MS) {
        return {
          ok: false,
          reason: "cooldown",
          cooldownSeconds: Math.ceil((MIN_RESEND_INTERVAL_MS - elapsed) / 1000),
        };
      }
    }
  }

  if (options.gate && !(await options.gate())) return { ok: false, reason: "capped" };

  const code = generateCode();
  const codeHash = await bcrypt.hash(code, CODE_HASH_COST);
  // ONE transaction: the earlier codes voided (one active code at a time),
  // the new one stored (expiry on the database clock), and the caller's own
  // write (`inSameTransaction`: the sign-up's legacy-password wipe).
  await db.transaction(async (tx) => {
    await tx
      .update(emailVerifications)
      .set({ consumedAt: drizzleSql`now()` })
      .where(and(eq(emailVerifications.userId, userId), isNull(emailVerifications.consumedAt)));
    await tx.insert(emailVerifications).values({
      userId,
      codeHash,
      expiresAt: drizzleSql`now() + make_interval(mins => ${CODE_TTL_MINUTES})`,
      attempts: 0,
    });
    if (options.inSameTransaction) await options.inSameTransaction(tx);
  });

  return { ok: true, code };
}

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "no_code" | "max_attempts" | "wrong_code"; attemptsLeft?: number };

type Rows = unknown[] | { rows: unknown[] };
const rowsOf = (r: Rows): unknown[] => (Array.isArray(r) ? r : r.rows);

/**
 * Checks `code` against the user's ACTIVE code (latest, unconsumed, unexpired,
 * fewer than MAX_ATTEMPTS tries). Exactly ONE bcrypt compare on every path.
 *
 *   - the try is reserved first (attempts + 1, in one statement that also
 *     re-checks active / unexpired / attempts < MAX): no reservation → the
 *     dummy compare, "no_code";
 *   - wrong code: the 5th wrong try voids the code (consumed_at);
 *   - right code: the code is consumed (once); the account stays UNVERIFIED
 *     until the password step (lib/auth/activate-account.ts).
 */
export async function verifyEmailCode(userId: string, code: string): Promise<VerifyResult> {
  const cleaned = (code ?? "").trim();
  if (!CODE_FORMAT.test(cleaned)) {
    await burnCodeCompare(cleaned);
    return { ok: false, reason: "wrong_code" };
  }

  const [active] = await db
    .select({ id: emailVerifications.id })
    .from(emailVerifications)
    .where(and(eq(emailVerifications.userId, userId), isNull(emailVerifications.consumedAt)))
    .orderBy(desc(emailVerifications.createdAt))
    .limit(1);

  const reserved = active
    ? (rowsOf(
        (await db.execute(drizzleSql`
          UPDATE email_verifications SET attempts = attempts + 1
           WHERE id = ${active.id} AND consumed_at IS NULL
             AND expires_at > now() AND attempts < ${MAX_ATTEMPTS}
          RETURNING attempts, code_hash
        `)) as Rows,
      ) as { attempts: number; code_hash: string }[])[0]
    : undefined;

  if (!reserved) {
    // No active code, expired, or out of tries: void it (if any) so it never
    // lingers, then the same one compare.
    if (active) {
      await db
        .update(emailVerifications)
        .set({ consumedAt: drizzleSql`now()` })
        .where(and(eq(emailVerifications.id, active.id), isNull(emailVerifications.consumedAt)));
    }
    await burnCodeCompare(cleaned);
    return { ok: false, reason: "no_code" };
  }

  const attempts = Number(reserved.attempts);
  const ok = await codeCompare.compare(cleaned, reserved.code_hash);
  if (!ok) {
    if (attempts >= MAX_ATTEMPTS) {
      await db
        .update(emailVerifications)
        .set({ consumedAt: drizzleSql`now()` })
        .where(and(eq(emailVerifications.id, active!.id), isNull(emailVerifications.consumedAt)));
      return { ok: false, reason: "max_attempts", attemptsLeft: 0 };
    }
    return { ok: false, reason: "wrong_code", attemptsLeft: MAX_ATTEMPTS - attempts };
  }

  // The right code: consumed ONCE (two parallel right tries: one wins). The
  // account is NOT verified here: it is at POST /api/auth/set-password, in the
  // same transaction that sets the password (lib/auth/activate-account.ts).
  const claimed = await db
    .update(emailVerifications)
    .set({ consumedAt: drizzleSql`now()` })
    .where(and(eq(emailVerifications.id, active!.id), isNull(emailVerifications.consumedAt)))
    .returning({ id: emailVerifications.id });
  if (claimed.length === 0) return { ok: false, reason: "no_code" };
  return { ok: true };
}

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

// Every outcome that does not reach a real comparison (no account, no active
// code, expired code, attempts exhausted) runs one bcrypt compare against this
// throwaway hash, at the same cost as a real code hash. The hashed value is
// random and never stored.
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

/** No user has this id (ids are random v4): the check then finds no code. */
const NO_USER = "00000000-0000-0000-0000-000000000000";
/** Rows shared by the checks that have no try to record; several, so they rarely wait for each other. */
const CHECK_ROWS = 16;

/** Runs `task` once the answer is decided; the default waits for it. */
export type Afterwards = (task: () => Promise<void>) => Promise<void>;

/**
 * Checks `code` against the user's ACTIVE code (latest, unconsumed, unexpired,
 * fewer than MAX_ATTEMPTS tries). `userId` null = no account that a code could
 * open (unknown address, already verified): "no_code".
 *
 * The same steps whatever the outcome of a well-formed code that is refused:
 * ONE statement that writes ONE row, then ONE bcrypt compare. Anything else
 * goes to `afterwards`.
 *
 *   - the try is reserved first (attempts + 1, re-checked under the row lock);
 *     an expired or used-up code is consumed by the same statement; with no
 *     active code, it writes a row of app_settings that nobody reads;
 *   - wrong code: the 5th wrong try voids the code (consumed_at). The code is
 *     already refused before that write: attempts = MAX_ATTEMPTS;
 *   - right code: the code is consumed (once); the account stays UNVERIFIED
 *     until the password step (lib/auth/activate-account.ts).
 */
export async function verifyEmailCode(
  userId: string | null,
  code: string,
  afterwards: Afterwards = (task) => task(),
): Promise<VerifyResult> {
  const cleaned = (code ?? "").trim();
  if (!CODE_FORMAT.test(cleaned)) {
    await burnCodeCompare(cleaned);
    return { ok: false, reason: "wrong_code" };
  }

  const live = drizzleSql`(expires_at > now() AND attempts < ${MAX_ATTEMPTS})`;
  const [active] = rowsOf(
    (await db.execute(drizzleSql`
      WITH tried AS (
        UPDATE email_verifications
           SET attempts = CASE WHEN ${live} THEN attempts + 1 ELSE attempts END,
               consumed_at = CASE WHEN ${live} THEN NULL ELSE now() END
         WHERE consumed_at IS NULL
           AND id = (SELECT id FROM email_verifications
                      WHERE user_id = ${userId ?? NO_USER} AND consumed_at IS NULL
                      ORDER BY created_at DESC LIMIT 1)
        RETURNING id, attempts, code_hash, consumed_at IS NULL AS reserved
      ), untried AS (
        INSERT INTO app_settings (key, value, updated_at)
        SELECT ${`code_check:${randomInt(CHECK_ROWS)}`}, '', now() WHERE NOT EXISTS (SELECT 1 FROM tried)
        ON CONFLICT (key) DO UPDATE SET updated_at = now()
      )
      SELECT id, attempts, code_hash, reserved FROM tried
    `)) as Rows,
  ) as { id: string; attempts: number; code_hash: string; reserved: boolean }[];

  if (!active?.reserved) {
    await burnCodeCompare(cleaned);
    return { ok: false, reason: "no_code" };
  }

  // Consumed ONCE (two parallel right tries: one wins).
  const consume = () =>
    db
      .update(emailVerifications)
      .set({ consumedAt: drizzleSql`now()` })
      .where(and(eq(emailVerifications.id, active.id), isNull(emailVerifications.consumedAt)))
      .returning({ id: emailVerifications.id });

  const attempts = Number(active.attempts);
  if (!(await codeCompare.compare(cleaned, active.code_hash))) {
    if (attempts < MAX_ATTEMPTS) return { ok: false, reason: "wrong_code", attemptsLeft: MAX_ATTEMPTS - attempts };
    await afterwards(async () => void (await consume()));
    return { ok: false, reason: "max_attempts", attemptsLeft: 0 };
  }

  // The right code. The account is NOT verified here: it is at POST
  // /api/auth/set-password, in the same transaction that sets the password
  // (lib/auth/activate-account.ts).
  if ((await consume()).length === 0) return { ok: false, reason: "no_code" };
  return { ok: true };
}

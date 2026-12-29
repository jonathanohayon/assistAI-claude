// Runs a transaction again when Postgres stopped it because of ANOTHER
// transaction: a deadlock (40P01) or a serialization failure (40001). Postgres
// has rolled the whole transaction back in both cases, so running it again
// starts from the same state. Any other error is thrown at once, unchanged.
//
// `run` must hold the database work ONLY: whatever it does outside the
// database (a provider call, an e-mail) would be done again.

const LOCK_CONFLICTS = new Set(["40P01", "40001"]);

/** The waits before the 2nd, 3rd and 4th try, in ms: at most 4 tries. */
export const LOCK_RETRY_WAITS_MS: readonly number[] = [50, 150, 400];

/** The code when Postgres stopped the statement for a lock conflict (the driver's error, or drizzle's around it), else null. */
function lockConflictCode(e: unknown): string | null {
  for (let x: unknown = e, depth = 0; x && typeof x === "object" && depth < 5; x = (x as { cause?: unknown }).cause, depth++) {
    const code = (x as { code?: unknown }).code;
    if (typeof code === "string" && LOCK_CONFLICTS.has(code)) return code;
  }
  return null;
}

export const isLockConflict = (e: unknown): boolean => lockConflictCode(e) !== null;

/** `onRetry` is told before each new try: how many failed so far, and the last one's code. */
export async function retryOnLockConflict<T>(
  run: () => Promise<T>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  onRetry?: (failed: number, code: string) => void,
): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await run();
    } catch (e) {
      const code = lockConflictCode(e);
      if (tries >= LOCK_RETRY_WAITS_MS.length || !code) throw e;
      onRetry?.(tries + 1, code);
      await wait(LOCK_RETRY_WAITS_MS[tries]!);
    }
  }
}

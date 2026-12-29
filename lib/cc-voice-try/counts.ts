// One try's four counts: taken in order, given back exactly. SERVER-ONLY.
import type { CcTryDeps } from "@/lib/cc-voice-try/gate";
import { CC_TRY_ALL, CC_TRY_COUNTS, CC_TRY_LIMITS, CC_TRY_VISITOR_LIMIT, type CcTryScope } from "@/lib/cc-voice-try/policy";

type Times = Partial<Record<CcTryScope, number>>;
const accountOf = (count: CcTryScope, visitor: string) => (count === "active" || count === "visitor" ? visitor : CC_TRY_ALL);

/** Gives these recorded counts back. A refund that fails leaves that one count spent. */
export async function giveBack(deps: Pick<CcTryDeps, "refund">, visitor: string, at: Times): Promise<void> {
  for (const c of [...CC_TRY_COUNTS].reverse()) {
    const t = at[c];
    if (t !== undefined) await deps.refund({ bucket: CC_TRY_LIMITS[c].bucket, accountId: accountOf(c, visitor), at: t }).catch(() => undefined);
  }
}

export type Taken =
  | { ok: true; at: Record<CcTryScope, number>; remaining: number }
  | { ok: false; scope: CcTryScope; retryAfterSec: number };

/**
 * Takes the four counts, each an atomic consume. A refusal gives back the
 * earlier ones. Throws on a limiter error, the earlier ones given back.
 */
export async function takeCounts(deps: Pick<CcTryDeps, "consume" | "refund">, visitor: string): Promise<Taken> {
  const at: Times = {};
  let used = CC_TRY_VISITOR_LIMIT;
  try {
    for (const c of CC_TRY_COUNTS) {
      const r = await deps.consume({ ...CC_TRY_LIMITS[c], accountId: accountOf(c, visitor), withAt: true, ...(c === "visitor" ? { withCount: true } : {}) });
      if (!r.ok) {
        await giveBack(deps, visitor, at);
        // A per-visitor ledger that is full for everyone reads as the shared limit.
        return { ok: false, scope: r.scope === "account" ? c : c === "busy" ? "busy" : "global", retryAfterSec: r.retryAfterSec };
      }
      if (typeof r.at !== "number") throw new Error("cc-voice-try: no recorded attempt");
      at[c] = r.at;
      if (c === "visitor") {
        if (typeof r.used !== "number") throw new Error("cc-voice-try: no visitor count");
        used = r.used;
      }
    }
  } catch (e) {
    await giveBack(deps, visitor, at);
    throw e;
  }
  return { ok: true, at: at as Record<CcTryScope, number>, remaining: Math.max(0, CC_TRY_VISITOR_LIMIT - used) };
}

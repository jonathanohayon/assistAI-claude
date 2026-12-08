// The admin-only warning of M3: a model a call sends has no MODEL_DISPLAY row
// (lib/voice/engine-choice.ts servedDisplay shows its raw id). Written AT
// MOST ONCE per model id per UTC day, with the state / dedup pattern of the
// voice_contract_fallback event (lib/voice/fallback-event.ts: the dedup key in
// the metadata, check + insert in ONE transaction under an advisory lock, an
// in-process memo). Its name starts with "voice_contract_": admin-only by
// construction (lib/engine-visibility.ts ADMIN_ONLY_EVENT_PREFIXES).
// Fire-and-forget: never throws, never blocks a view.

import { LIVE_FALLBACK_STORE, utcDayOf, type FallbackEventDeps } from "@/lib/voice/fallback-event";

export const UNKNOWN_MODEL_EVENT = "voice_contract_unknown_model";

/** One model id + one UTC day (account-independent: the catalogue lacks a row). */
export function unknownModelDedupKey(model: string, day: string): string {
  return `unknown_model:${model}:${day}`;
}

let memoDay = "";
const memo = new Set<string>();

/** Tests only: forget what this process recorded (every M3 daily event). */
export function resetUnknownModelMemo(): void {
  memoDay = "";
  memo.clear();
}

const LIVE: FallbackEventDeps = { now: () => new Date(), store: LIVE_FALLBACK_STORE };

/**
 * ONE admin-only event per `key(day)` per UTC day (the fallback-event store:
 * advisory lock + check + insert; an in-process memo). Never throws; true =
 * this call wrote the day's event.
 */
export async function recordDailyAdminEvent(
  e: { event: string; key: (day: string) => string; message: string; metadata: Record<string, unknown>; userId?: string | null },
  deps: FallbackEventDeps = LIVE,
): Promise<boolean> {
  try {
    const now = deps.now();
    const { day, start } = utcDayOf(now);
    const key = e.key(day);
    if (memoDay !== day) {
      memoDay = day;
      memo.clear();
    }
    if (memo.has(key)) return false;
    memo.add(key);
    const written = await deps.store.recordOnce({
      key,
      start,
      now,
      userId: e.userId ?? null,
      event: e.event,
      message: e.message,
      metadata: { dedupKey: key, day, ...e.metadata },
    });
    if (written) console.warn(`[voice] ${e.event} ${key}`);
    return written;
  } catch {
    return false;
  }
}

/** Never throws. Resolves true when this call wrote the day's event. */
export async function recordUnknownModel(model: string, deps: FallbackEventDeps = LIVE): Promise<boolean> {
  // The id is bounded so a stored garbage value can't bloat the key.
  const id = String(model).slice(0, 80);
  return recordDailyAdminEvent(
    {
      event: UNKNOWN_MODEL_EVENT,
      key: (day) => unknownModelDedupKey(id, day),
      message: "A served model has no display name in the voice catalogue; its raw id is shown.",
      metadata: { model: id },
    },
    deps,
  );
}

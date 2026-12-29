// The end of a started room, and of the one running slot it holds
// (policy.ts CC_TRY_LIMITS.running). The room is deleted CC_TRY_CLOSE_MS after
// its agent was asked for, by a timer in the process. The slot is released only
// once the room is confirmed gone, CC_TRY_RELEASE_MS later. A server that
// starts takes over the slot it finds. SERVER-ONLY. Every I/O is injected
// (deps.ts).
import { CC_TRY_CLOSE_MS, CC_TRY_LIMITS, CC_TRY_RELEASE_MS } from "@/lib/cc-voice-try/policy";

/** The running slot: its room and when it was taken (epoch ms), what releases exactly this one. */
export interface CcTrySlot {
  room: string;
  at: number;
}

export interface CcTryCloseDeps {
  /** Deletes the room. */
  remove(room: string): Promise<unknown>;
  /** Releases exactly this slot (nothing when another one holds it). */
  release(slot: CcTrySlot): Promise<unknown>;
  /** A timer. */
  later(run: () => void, ms: number): void;
  /** The deletion was given up: the slot stays held. */
  failed(): void;
}

const ATTEMPTS = 3;
const RETRY_MS = 5000;

/** « Room not found »: already gone, so done. */
export const isNotFound = (e: unknown): boolean => {
  const { status, code } = (e ?? {}) as { status?: unknown; code?: unknown };
  return status === 404 || code === "not_found";
};

async function end(slot: CcTrySlot, deps: CcTryCloseDeps, attempt: number): Promise<void> {
  const again = () => {
    if (attempt >= ATTEMPTS) return deps.failed();
    deps.later(() => void end(slot, deps, attempt + 1), RETRY_MS);
  };
  try {
    await deps.remove(slot.room);
  } catch (e) {
    if (!isNotFound(e)) return again();
  }
  // This delay is part of a sum: with CC_TRY_CLOSE_MS, it must outlast an agent
  // served at the last moment (CC_TRY_CONFIG_MS) that then talks to its limit
  // (CC_TRY_MAX_MINUTES). Recompute it if either changes (policy.ts).
  deps.later(() => void Promise.resolve().then(() => deps.release(slot)).catch(again), CC_TRY_RELEASE_MS);
}

/** Ends the slot's room in `ms` (at once when overdue). */
export function endRoomIn(slot: CcTrySlot, ms: number, deps: CcTryCloseDeps): void {
  deps.later(() => void end(slot, deps, 1), Math.max(0, ms));
}

/** One more try at an overdue room, now. */
export const endRoomOnce = (slot: CcTrySlot, deps: CcTryCloseDeps): Promise<void> => end(slot, deps, ATTEMPTS);

const READ_RETRY_MS = 30_000;

/**
 * At server start: ends the running slot's room at its remaining time. A read
 * that fails is tried again for as long as a slot can be held.
 */
export async function takeOverRunning(
  running: () => Promise<(CcTrySlot & { ageMs: number }) | null>,
  deps: CcTryCloseDeps & { unreadable(): void },
  waitedMs = 0,
): Promise<void> {
  try {
    const slot = await running();
    if (slot) endRoomIn({ room: slot.room, at: slot.at }, CC_TRY_CLOSE_MS - slot.ageMs, deps);
  } catch {
    if (waitedMs === 0) deps.unreadable();
    if (waitedMs < CC_TRY_LIMITS.running.windowMs) deps.later(() => void takeOverRunning(running, deps, waitedMs + READ_RETRY_MS), READ_RETRY_MS);
  }
}

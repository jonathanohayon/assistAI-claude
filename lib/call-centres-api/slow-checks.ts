// The contacts whose check keeps timing out while others' pass, counted in
// campaigns.call_window under SLOW_CHECKS. Pure.

/** campaigns.call_window, a key of ours for the dispatcher, no screen reads it: [id of a contact of this campaign, times counted, still to count]. */
export const SLOW_CHECKS = "slowChecks";
/** Counted this many times, a contact is set aside for good. */
export const SLOW_CHECKS_LIMIT = 5;
/** At most this many contacts, the latest to time out: with more, the fault is not theirs. */
const SLOW_CHECKS_KEPT = 50;

type Slow = [contactId: string, counted: number, open: boolean];

function slowChecksOf(callWindow: unknown): Slow[] {
  const list = (callWindow as Record<string, unknown> | null)?.[SLOW_CHECKS];
  return Array.isArray(list) ? list.filter((x): x is Slow => Array.isArray(x) && typeof x[0] === "string" && Number.isInteger(x[1])) : [];
}

export const hasSlowChecks = (callWindow: unknown): boolean => slowChecksOf(callWindow).length > 0;

/**
 * The list after a turn, and the contacts to set aside. A timeout counts only
 * once another contact's check passed, in its turn or since; until then it
 * stays open, and however many there were in between, one is counted: when
 * nobody's check passes, the fault is ours.
 */
export function afterTurn(callWindow: unknown, turn: { timedOut: string[]; passed: string[] }): { list: Slow[]; setAside: string[] } {
  const another = (id: string) => turn.passed.some((x) => x !== id);
  const list = new Map(slowChecksOf(callWindow).map(([id, n, open]) => [id, open && another(id) ? { n: n + 1, open: false } : { n, open }]));
  for (const id of turn.passed) list.delete(id);
  for (const id of turn.timedOut) {
    const { n } = list.get(id) ?? { n: 0 };
    list.delete(id);
    list.set(id, another(id) ? { n: n + 1, open: false } : { n, open: true });
  }
  const all = [...list].map(([id, { n, open }]): Slow => [id, Math.min(n, SLOW_CHECKS_LIMIT), open]);
  return { list: all.slice(-SLOW_CHECKS_KEPT), setAside: all.filter(([, n]) => n >= SLOW_CHECKS_LIMIT).map(([id]) => id) };
}

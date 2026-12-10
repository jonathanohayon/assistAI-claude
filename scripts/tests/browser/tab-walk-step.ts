// The stop rule of 92-switches' Tab walk, pure (unit-tested in
// scripts/tests/tab-walk-step.test.ts). Import-free.
//
// A walk presses Tab and reads the focused element's id after each press.
// Run 1 (10/12) stopped after the centre drawer's FIRST day: a native
// <input type="time"> takes several Tab presses (hour → minute → AM/PM)
// while document.activeElement stays the same input, and the old rule read
// "an element already seen" as "the focus wrapped". Now:
//   - the same element as the previous press → "repeat" (a sub-field: keep pressing);
//   - an element seen earlier, not the previous one → "stop" (the focus wrapped);
//   - no element (body / outside the document) → "stop";
//   - otherwise → "new".

export type WalkState = { seen: Set<string>; last: string | null };

export const newWalk = (): WalkState => ({ seen: new Set(), last: null });

export function walkStep(s: WalkState, id: string | null): "new" | "repeat" | "stop" {
  if (id === null) return "stop";
  if (id === s.last) return "repeat";
  if (s.seen.has(id)) return "stop";
  s.seen.add(id);
  s.last = id;
  return "new";
}

/** Run 1's rule (any element seen before → stop), kept for the unit test's presence control. */
export function oldWalkStep(s: WalkState, id: string | null): "new" | "stop" {
  if (id === null || s.seen.has(id)) return "stop";
  s.seen.add(id);
  s.last = id;
  return "new";
}

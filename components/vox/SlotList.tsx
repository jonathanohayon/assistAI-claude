// SlotList (C3 fig. 4, redrawn in HTML for the 12 px floor): an account's
// agent slots, one number per agent, each with its state pill; the remaining
// slots up to the account's maximum are drawn as free (C2's dashed draft).
// Mock agents only (public repo).
import { Pill, type PillState } from "./Pill";

export type Slot = { number: string; name: string; state: PillState };

export function SlotList({ slots, max, freeLabel }: { slots: readonly Slot[]; max: number; freeLabel: string }) {
  const shown = slots.slice(0, Math.max(0, max));
  const free = Math.max(0, max - shown.length);
  return (
    <ul className="vx-slots">
      {shown.map((s) => (
        <li key={s.number} className="vx-slots__row">
          <span className="vx-slots__num" dir="ltr">
            {s.number}
          </span>
          <span className="vx-slots__name" dir="ltr">
            {s.name}
          </span>
          <Pill state={s.state} />
        </li>
      ))}
      {Array.from({ length: free }, (_, i) => (
        <li key={`free-${i}`} className="vx-slots__row vx-slots__row--free">
          {freeLabel}
        </li>
      ))}
    </ul>
  );
}

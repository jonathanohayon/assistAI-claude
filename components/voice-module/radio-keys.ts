// The keyboard of the module's radio groups (preset chips, fine scales): one tab stop, arrows move AND select
// (mirrored in right-to-left), Home / End jump to the ends; focus follows the pick. Hook-free on purpose.
import type { KeyboardEvent } from "react";

import { radioKeyTarget } from "./style-edits";

export function radioKeys<T extends string>(ids: readonly T[], current: T | null, rtl: boolean, onPick: (id: T) => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    const target = radioKeyTarget(e.key, ids, current, rtl);
    if (target === null) return;
    e.preventDefault();
    onPick(target);
    const group = e.currentTarget;
    requestAnimationFrame(() => group.querySelector<HTMLElement>(`[role="radio"][data-id="${CSS.escape(target)}"]`)?.focus());
  };
}

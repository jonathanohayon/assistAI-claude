"use client";

// The behaviour shared by the searchable lists (TimeZonePicker, CountryPicker):
// a combobox over a listbox (WAI-ARIA 1.2, list autocomplete). ↓ / ↑ move and
// keep the active option in sight, Enter picks it, Escape closes, leaving the
// field closes. An option that can't be picked is still reached (its reason is
// read) and Enter does nothing on it. The caller draws the markup.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

export function useSearchList({ listId, count, pick, initialOpen = false, initialActive = 0, onClose }: {
  listId: string;
  /** The options on screen. */
  count: number;
  /** Picks option i; false = it can't be picked, the list stays open. */
  pick: (i: number) => boolean | void;
  initialOpen?: boolean;
  initialActive?: number;
  /** After Escape or leaving the field (nothing picked). */
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [active, setActive] = useState(initialActive);
  const list = useRef<HTMLUListElement>(null);
  const optionId = (i: number) => `${listId}-${i}`;

  // The list scrolls, never the page.
  useEffect(() => {
    const box = list.current;
    const el = open ? document.getElementById(`${listId}-${active}`) : null;
    if (!box || !el) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < b.top) box.scrollTop -= b.top - r.top;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
  }, [open, active, listId]);

  const choose = (i: number) => {
    if (pick(i) !== false) setOpen(false);
  };
  const close = () => {
    setOpen(false);
    onClose?.();
  };
  const show = (at = 0) => {
    setActive(at);
    setOpen(true);
  };

  return {
    open,
    active,
    show,
    choose,
    listRef: list,
    optionId,
    inputProps: {
      role: "combobox" as const,
      autoComplete: "off",
      spellCheck: false,
      "aria-autocomplete": "list" as const,
      "aria-expanded": open,
      "aria-controls": listId,
      "aria-activedescendant": open && active < count ? optionId(active) : undefined,
      onBlur: close,
      /** `openAt`: the option active when an arrow opens the list. */
      onKeyDown: (e: KeyboardEvent<HTMLInputElement>, openAt = active) => {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          if (!open) show(openAt);
          else setActive((i) => Math.min(count - 1, i + 1));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setActive((i) => Math.max(0, i - 1));
        } else if (e.key === "Enter") {
          if (open && active < count) {
            e.preventDefault();
            choose(active);
          }
        } else if (e.key === "Escape") {
          close();
        }
      },
    },
  };
}

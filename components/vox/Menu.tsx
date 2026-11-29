"use client";

// Menu: a menu button (WAI-ARIA pattern). The trigger is a small secondary
// button with aria-haspopup / aria-expanded; the list is role="menu" with
// role="menuitem" buttons and a roving focus. Keys: see menu-keys.ts.
// A click outside closes it. Opens at the inline start, or the inline end
// with align="end".
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { buttonClass } from "./Button";
import { menuKey } from "./menu-keys";

export type MenuItem = { id: string; label: string; onSelect: () => void; danger?: boolean };

function Caret() {
  return (
    <svg width="10" height="6" viewBox="0 0 10 6" aria-hidden="true" focusable="false">
      <path d="M0 0h10L5 6z" fill="currentColor" />
    </svg>
  );
}

export function Menu({ label, items, align = "start" }: { label: string; items: readonly MenuItem[]; align?: "start" | "end" }) {
  const [focus, setFocus] = useState(-1);
  const open = focus >= 0;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  useEffect(() => {
    if (focus >= 0) itemRefs.current[focus]?.focus();
  }, [focus]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setFocus(-1);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    const a = menuKey(e.key, focus, items.length);
    if (a.type === "none") return;
    if (a.type === "focus") {
      e.preventDefault();
      setFocus(a.index);
    } else if (a.type === "close") {
      if (a.restoreFocus) {
        e.preventDefault();
        trigger.current?.focus();
      }
      setFocus(-1);
    } else if (a.type === "activate") {
      e.preventDefault();
      setFocus(-1);
      trigger.current?.focus();
      items[a.index]?.onSelect();
    }
  };

  return (
    <div ref={root} className={align === "end" ? "vx-menu vx-menu--end" : "vx-menu"}>
      <button
        ref={trigger}
        type="button"
        className={buttonClass("secondary", "sm")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setFocus(open ? -1 : 0)}
        onKeyDown={(e) => {
          if (open) return;
          onKey(e);
        }}
      >
        {label}
        <Caret />
      </button>
      {open ? (
        <ul className="vx-menu__list" role="menu" id={menuId} aria-label={label} onKeyDown={onKey}>
          {items.map((it, i) => (
            <li key={it.id} role="none">
              <button
                ref={(el) => {
                  itemRefs.current[i] = el;
                }}
                type="button"
                role="menuitem"
                tabIndex={i === focus ? 0 : -1}
                className={it.danger ? "vx-menu__item vx-menu__item--danger" : "vx-menu__item"}
                onClick={() => {
                  setFocus(-1);
                  trigger.current?.focus();
                  it.onSelect();
                }}
              >
                {it.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

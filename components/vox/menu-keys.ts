// The Menu's keyboard, as a pure function (WAI-ARIA menu button pattern), so
// it is tested without a DOM. `index` is the focused item, -1 when the menu
// is closed and the trigger has focus.
export type MenuAction =
  | { type: "focus"; index: number }
  | { type: "close"; restoreFocus: boolean }
  | { type: "activate"; index: number }
  | { type: "none" };

export function menuKey(key: string, index: number, count: number): MenuAction {
  if (count <= 0) return { type: "none" };
  const closed = index < 0;
  if (closed) {
    if (key === "ArrowDown" || key === "Enter" || key === " ") return { type: "focus", index: 0 };
    if (key === "ArrowUp") return { type: "focus", index: count - 1 };
    return { type: "none" };
  }
  switch (key) {
    case "ArrowDown":
      return { type: "focus", index: (index + 1) % count };
    case "ArrowUp":
      return { type: "focus", index: (index - 1 + count) % count };
    case "Home":
      return { type: "focus", index: 0 };
    case "End":
      return { type: "focus", index: count - 1 };
    case "Escape":
      return { type: "close", restoreFocus: true };
    case "Tab":
      return { type: "close", restoreFocus: false };
    case "Enter":
    case " ":
      return { type: "activate", index };
    default:
      return { type: "none" };
  }
}

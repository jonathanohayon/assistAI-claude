/**
 * A ref for a message that appears under the button just used: when it is not fully visible, the page moves by the
 * smallest amount that shows it. The focus does not move, and the site's own CSS decides the motion (none for
 * people who ask for less).
 */
export function showInView(el: HTMLElement | null): void {
  if (!el) return;
  requestAnimationFrame(() => {
    if (!el.isConnected) return;
    const { top, bottom } = el.getBoundingClientRect();
    if (top < 0 || bottom > window.innerHeight) el.scrollIntoView({ block: "nearest" });
  });
}

// Writes each sticky bar's REAL height (px, rounded up) on a scroll container
// as a CSS variable, and keeps it current with a ResizeObserver. The
// container's scroll-padding reads the variables, so a control reached by Tab
// scrolls clear of the bars instead of under them (the save-dock pattern,
// config-form.tsx --save-dock-h, applied inside a drawer). Returns the cleanup.
// No React, no import: unit-tested in scripts/tests/bar-height-vars.test.ts.

type Box = { getBoundingClientRect(): { height: number } };
type Target = { style: { setProperty(name: string, value: string): void; removeProperty(name: string): void } };
type Observer = { observe(el: Box): void; disconnect(): void };
type ObserverCtor = new (cb: () => void) => Observer;

export function trackBarHeights(target: Target, bars: { el: Box | null; varName: string }[], RO: ObserverCtor = ResizeObserver as unknown as ObserverCtor): () => void {
  const live = bars.filter((b): b is { el: Box; varName: string } => !!b.el);
  const write = () => {
    for (const b of live) target.style.setProperty(b.varName, `${Math.ceil(b.el.getBoundingClientRect().height)}px`);
  };
  write();
  const ro = new RO(write);
  for (const b of live) ro.observe(b.el);
  return () => {
    ro.disconnect();
    for (const b of live) target.style.removeProperty(b.varName);
  };
}

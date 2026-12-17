"use client";

// Q3 (VP item 5d): a style control's PLACE, held across an engine change. When the engine on screen stops setting
// the control (VoiceModuleProps.engineHidden), the slot draws the module's sentence instead (« Ce moteur ne règle
// pas … ») and keeps the control's LAST measured height as its min-height: nothing below moves (no jump, so no
// animation, which reduced motion would have to switch off anyway). Back to an engine that sets it: the control
// returns at that same height. A control hidden from the first render was never measured: the sentence alone (no
// place to hold: nothing was there). Measured after each render that shows the control (a closed disclosure measures
// 0: kept as it was).
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** The slot's style: the held height while the control is replaced by its sentence, none otherwise. */
export function heldStyle(held: boolean, lastHeight: number): { minHeight: string } | undefined {
  return held && lastHeight > 0 ? { minHeight: `${lastHeight}px` } : undefined;
}

export function HeldSlot({ name, held, children }: { name: string; held: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [last, setLast] = useState(0);
  // After every render that shows the control (no deps on purpose: its height can change with any prop); the
  // guard stops the chain (a new value only when the height moved).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (held || !ref.current) return;
    const h = ref.current.getBoundingClientRect().height;
    if (h > 0 && Math.abs(h - last) > 0.5) setLast(h);
  });
  return (
    <div ref={ref} data-vm-slot={name} data-vm-slot-held={held ? "" : undefined} style={heldStyle(held, last)}>
      {children}
    </div>
  );
}

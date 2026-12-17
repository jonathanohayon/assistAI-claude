"use client";

// A style control's slot under an engine row (VP 17/12, post-Q3 rework: « my original instruction was wrong »).
// When the engine on screen stops setting a control (VoiceModuleProps.engineHidden), the slot holds JUST the
// module's sentence (« Ce moteur ne règle pas … »): it COLLAPSES to it, no held height. The change of content
// (`signature`: which controls the engine hides) plays a short height transition from the last measured height to
// the new natural one; NONE under prefers-reduced-motion (the height simply changes). Nothing animates on mount
// (suite 91: no layout shift after first paint). A slot never measured (a closed disclosure: 0) never animates.
import { useLayoutEffect, useRef, type ReactNode } from "react";

/** The transition's length (short: a cue, never a wait). */
export const COLLAPSE_MS = 180;

/** The frames of a content change: from the last height to the new one; null = no transition (reduced motion, never measured, no change). */
export function collapseFrames(from: number, to: number, reduced: boolean): { start: string; end: string } | null {
  if (reduced || from <= 0 || to <= 0 || Math.abs(from - to) < 1) return null;
  return { start: `${from}px`, end: `${to}px` };
}

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function CollapseSlot({ name, signature, className, children }: { name: string; signature: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef(0);
  const seen = useRef(signature);
  // After every render: a new signature plays the transition; the natural height is recorded otherwise.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const changed = seen.current !== signature;
    seen.current = signature;
    if (changed && el.style.height) {
      // A change while a transition runs: back to the natural height first.
      el.style.transition = "";
      el.style.height = "";
      el.style.overflow = "";
    }
    if (!changed && el.style.height) return; // mid-transition: the inline height is not the natural one
    const now = el.getBoundingClientRect().height;
    const f = changed ? collapseFrames(last.current, now, reducedMotion()) : null;
    if (now > 0) last.current = now;
    if (!f) return;
    el.style.overflow = "hidden";
    el.style.height = f.start;
    void el.getBoundingClientRect(); // the start height applies before the transition
    el.style.transition = `height ${COLLAPSE_MS}ms ease-out`;
    el.style.height = f.end;
    const done = () => {
      el.removeEventListener("transitionend", done);
      el.style.transition = "";
      el.style.height = "";
      el.style.overflow = "";
    };
    el.addEventListener("transitionend", done);
    setTimeout(done, COLLAPSE_MS + 60);
  });
  return (
    <div ref={ref} data-vm-slot={name} data-vm-slot-state={signature} className={className}>
      {children}
    </div>
  );
}

"use client";

// InfoTip: an « i » BUTTON beside a field's label that opens a short note
// (a few lines, an optional code sample, links to the help). The disclosure
// pattern, not role="tooltip": the note holds links, so it must be reachable
// by Tab. Opens on hover, on focus AND on tap / click (info-tip-state.ts: never
// hover-only); a click pins it; Escape closes it and, when focus is inside it,
// puts focus back on the button (info-tip-escape.ts); a press outside closes
// it. Hover-out (the pointer leaving the « i » AND its note: the note is inside
// the root) closes it after HOVER_OUT_MS unless focus or a click holds it. The
// note is position: fixed and placed by info-tip-place.ts: an open note always shows at least
// min(160 px, its height) inside the viewport. Below the « i » by default; a keyboard / tap open with
// too little room below scrolls the page just enough first; a hover open (or the end of the page)
// flips it above instead. Clamped to the viewport (390 px safe), its height capped (it scrolls inside). At touch
// widths (vox.css: pointer: coarse OR narrower than 640 px) a « Fermer »
// button (44 px target) in its top inline-end corner closes it and puts focus
// back on the « i »; elsewhere that button is display: none.
// Opening: opacity + a small rise toward its place (info-tip-motion.ts, the vox motion tokens,
// WAAPI through vxAnimate), NONE under reduced motion; closing is instant. The focus sign
// is vox's ONE definition (vox.css :focus-visible): nothing here overrides it.
// Content arrives as plain strings built on the server from the contract
// facts (app/vox-site/[locale]/compte/agent-tips.ts): no constant here.
import Link from "next/link";
import { useCallback, useEffect, useId, useLayoutEffect, useReducer, useRef, type CSSProperties, type FocusEvent } from "react";

import { readReducedMotion } from "@/lib/reduced-motion-query";

import { INFO_TIP_GUTTER, placeInfoTip, type InfoTipSide, type InfoTipSource } from "./info-tip-place";
import { infoTipOpenMotion } from "./info-tip-motion";
import { vxAnimate } from "./motion/plan";
import { INFO_TIP_CLOSED, infoTipNext } from "./info-tip-state";
import { infoTipEscape } from "./info-tip-escape";
import { infoTipFocusOpens, infoTipReturnFocus } from "./info-tip-focus-return";
import { infoTipLogPointer, infoTipPointerLog, infoTipRealMove } from "./info-tip-pointer";

/** How long a hover-out waits (the pointer crossing the gap into the note). */
export const HOVER_OUT_MS = 200;

/**
 * The document's last two pointer positions (info-tip-pointer.ts), shared by every tip: ONE window
 * capture listener, added by the first tip mounted and kept (passive, a few numbers per move).
 */
const pointerLog = infoTipPointerLog();
let pointerLogging = false;
function logPointers() {
  if (pointerLogging) return;
  pointerLogging = true;
  // pointermove ONLY: a real move into the tip fires pointerover / pointerenter at the NEW spot just
  // before its pointermove; logging those would make every real hover look like no move.
  window.addEventListener("pointermove", (e) => infoTipLogPointer(pointerLog, { x: e.clientX, y: e.clientY }), { capture: true, passive: true });
}

export type InfoTipLink = { href: string; text: string };

export type InfoTipContent = {
  /** The topic, said by the button's accessible name and the note's heading. */
  title: string;
  /** The button's accessible name (e.g. « Aide : Adresse de l'agent »). */
  buttonLabel: string;
  /** The note's close button (« Fermer » / "Close", the kit's own word). */
  closeLabel: string;
  lines: readonly string[];
  /** A few lines of code (request / response), shown LTR in mono. */
  sample?: string;
  links: readonly InfoTipLink[];
};

/** The three notes of the agent forms (wizard step 1 and the agent editor). */
export type VoxAgentTips = { address: InfoTipContent; role: InfoTipContent; secret: InfoTipContent };

export function InfoTip({ content, topic }: { content: InfoTipContent; topic: string }) {
  const id = useId();
  const noteId = `${id}-note`;
  const [s, send] = useReducer(infoTipNext, INFO_TIP_CLOSED);
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLDivElement>(null);
  // Hover-out waits a moment, so the pointer can cross the gap into the note.
  const leave = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The pointer has MOVED inside the tip since it entered (hover opens only then). */
  const hovering = useRef(false);
  /** Raised only while the close path puts focus back on the « i » (info-tip-focus-return.ts). */
  const returning = useRef({ returning: false });
  /** Focus back on the « i » without that focus re-opening the note (WebKit: the close press never held focus). */
  const refocus = () => infoTipReturnFocus(returning.current, button.current);
  const cancelLeave = () => {
    if (leave.current) clearTimeout(leave.current);
    leave.current = null;
  };
  useEffect(() => cancelLeave, []);
  useEffect(logPointers, []);

  /**
   * Places the open note (info-tip-place.ts). `source`: how it opened (the state machine's `via`, a
   * pure input, never guessed from the DOM). `mayScroll`: only the OPEN may scroll the page (a
   * keyboard / tap open with too little room below); a re-place on scroll / resize never does.
   * Returns the side it took.
   */
  const measure = useCallback((source: InfoTipSource, mayScroll: boolean): InfoTipSide | null => {
    const btn = button.current;
    const n = note.current;
    if (!btn || !n) return null;
    const doc = document.documentElement;
    const viewport = { width: doc.clientWidth, height: window.innerHeight };
    // The width cap first, so the measured width is the one shown; the height is the NATURAL one
    // (scrollHeight: the whole content, whatever max-height the last placement set; no border).
    n.style.maxWidth = `${Math.max(0, viewport.width - 2 * INFO_TIP_GUTTER)}px`;
    const pop = { width: n.offsetWidth, height: n.scrollHeight };
    const box = () => {
      const b = btn.getBoundingClientRect();
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    };
    const scrollRoom = mayScroll ? Math.max(0, doc.scrollHeight - (window.scrollY + window.innerHeight)) : 0;
    // The page's own scroll padding: the room its sticky top bar takes (vox.css; none on wide screens).
    const top = parseFloat(getComputedStyle(doc).scrollPaddingTop) || 0;
    let p = placeInfoTip(box(), pop, viewport, { source, scrollRoom, top });
    if (p.scrollBy > 0) {
      // Just enough for the note's minimum below the « i »; instant (vox has no scroll-motion token, and
      // reduced motion asks for none). Then placed from the « i »'s real box: if the page moved less
      // than asked, the re-place (no scroll) flips up instead of overflowing.
      window.scrollBy({ top: p.scrollBy, behavior: "instant" });
      p = placeInfoTip(box(), pop, viewport, { source, scrollRoom: 0 });
    }
    // Written straight to the note (an external system for React): no extra render.
    // Logical properties: vox is LTR only, so the inline start is x.
    n.style.insetInlineStart = `${p.x}px`;
    n.style.insetBlockStart = `${p.y}px`;
    n.style.maxWidth = `${p.maxWidth}px`;
    n.style.maxHeight = `${p.maxHeight}px`;
    n.dataset.side = p.side;
    n.style.visibility = "visible";
    return p.side;
  }, []);
  // Placed before paint (no visible jump); re-placed on scroll / resize while open.
  useLayoutEffect(() => {
    if (!s.open) return;
    const side = measure(s.via ?? "hover", true);
    // The open motion (opacity + a small rise toward its place, tokens), read live: none under reduced motion.
    const n = note.current;
    const css = getComputedStyle(document.documentElement);
    const m = n && side ? infoTipOpenMotion(readReducedMotion(), (name) => css.getPropertyValue(name), side) : null;
    if (n && m) vxAnimate(n, m.frames, m.options);
    // s.via is set by the opening event and never changes while open: the effect runs once per open.
  }, [s.open, s.via, measure]);

  useEffect(() => {
    if (!s.open) return;
    const source = s.via ?? "hover";
    // A scroll INSIDE the note moves nothing: no re-place.
    const replace = (e: Event) => {
      if (e.target instanceof Node && note.current?.contains(e.target)) return;
      measure(source, false);
    };
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) send("outside");
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      // Every open note closes; only the tip HOLDING focus puts it back on its « i » (a hover-opened
      // tip never steals focus from another one: info-tip-escape.ts).
      infoTipEscape({ root: root.current, button: { focus: refocus }, close: () => send("escape") }, document.activeElement);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", replace);
    window.addEventListener("scroll", replace, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", replace);
      window.removeEventListener("scroll", replace, true);
    };
  }, [s.open, s.via, measure]);

  // The close button (touch widths): close, then focus back on the « i ». On Safari the press on
  // « Fermer » never focused it (focus is on <body>), so that focus() enters the tip from outside:
  // refocus() keeps it from re-opening the note (VP 15/12).
  const close = () => {
    send("escape");
    refocus();
  };

  // Focus entering / leaving the root as a whole (button ↔ note moves are internal).
  const outsideOf = (e: FocusEvent) => !root.current?.contains(e.relatedTarget as Node | null);
  // Until measured (first layout pass), the note is hidden: never shown at a wrong place.
  const style: CSSProperties = { insetInlineStart: 0, insetBlockStart: 0, visibility: "hidden" };

  return (
    <span
      ref={root}
      className="vx-infotip"
      data-infotip={topic}
      data-open={s.open ? "true" : "false"}
      // Hover opens on a REAL pointer MOVE inside the tip, never on an enter alone (VP 13/12): when the
      // page moves under a resting pointer (a scroll, another note closing), the browser fires
      // pointerenter with no move, and a note popping open then is unwanted. WebKit ALSO fires a
      // pointermove there, at the position of the event before it: not a real move (V4,
      // info-tip-pointer.ts).
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        cancelLeave();
      }}
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse" || hovering.current) return;
        if (!infoTipRealMove(pointerLog, { x: e.clientX, y: e.clientY })) return;
        hovering.current = true;
        cancelLeave();
        send("hover-in");
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== "mouse") return;
        hovering.current = false;
        cancelLeave();
        leave.current = setTimeout(() => send("hover-out"), HOVER_OUT_MS);
      }}
      onFocus={(e) => {
        // The close path's own focus return opens nothing; a real Tab onto the « i » does (#658).
        if (infoTipFocusOpens(returning.current, outsideOf(e))) send("focus-in");
      }}
      onBlur={(e) => {
        if (outsideOf(e)) send("focus-out");
      }}
    >
      <button
        ref={button}
        type="button"
        className="vx-infotip__btn"
        aria-label={content.buttonLabel}
        aria-expanded={s.open}
        aria-controls={noteId}
        data-infotip-button={topic}
        onClick={() => send("click")}
      >
        <span aria-hidden="true">i</span>
      </button>
      <div ref={note} id={noteId} className="vx-infotip__note" hidden={!s.open} style={s.open ? style : undefined} data-infotip-note={topic} data-ground="inverse">
        <button type="button" className="vx-infotip__close" onClick={close} data-infotip-close={topic}>
          {content.closeLabel}
        </button>
        <p className="vx-infotip__title">{content.title}</p>
        {content.lines.map((l) => (
          <p key={l} className="vx-infotip__line">
            {l}
          </p>
        ))}
        {content.sample ? (
          <pre className="vx-infotip__sample" dir="ltr">
            <code>{content.sample}</code>
          </pre>
        ) : null}
        {content.links.length ? (
          <ul className="vx-infotip__links">
            {content.links.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="vx-lnk">
                  {l.text}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </span>
  );
}

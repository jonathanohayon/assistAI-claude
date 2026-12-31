// The vox docs discoverability item (VP, from Jonathan's « il manque une doc
// pour créer l'adresse… un contrat d'API… une icône info au survol »):
//   1. InfoTip placement (pure, VP 14/12): an open note always shows at
//      least min(160 px, its height) inside the viewport; below with room;
//      keyboard / tap → a scroll amount for the WHOLE note (MIN the
//      floor when the page can't), then below; hover with
//      no room → up; end of page → up; both sides short → the larger side,
//      max-height > 0; inside 390 with its gutter, width capped; the old
//      below-only `Math.max(0, …)` mutant and a scrolling-hover mutant are RED;
//   2. InfoTip open / close rules (pure): opens on focus AND click AND hover
//      (never hover-only), a click pins, Escape / outside close; a hover-only
//      mutant is RED; hover-out closes unless focus holds it; Escape with two
//      open notes moves focus only for the tip holding it (an unconditional-
//      focus mutant is RED);
//   2d. the close path's focus return (VP 15/12, WebKit): « Fermer » closes
//      the note and focus is back on the « i » WITHOUT re-opening it, also
//      when the press never focused « Fermer » (Safari); a later real Tab
//      onto the « i » opens it (#658); a no-flag mutant and a never-lowered
//      flag mutant are RED;
//   2e. a hover opens only on a REAL pointer move (V4, info-tip-pointer.ts):
//      a move at the position of the move before it (WebKit's move after a
//      scroll under a resting pointer) opens nothing; a real move, the first
//      move into the tip (enter + move at one new spot) and the page's first
//      move open; an always-true mutant and the reverted entry-spot rule RED;
//   3. InfoTip markup: a real <button type="button">, aria-expanded,
//      aria-controls → the note's id, the note hidden while closed;
//   4. the notes' text is BUILT from the contract facts: every fact shows,
//      a changed fact changes the text, and the copy types none of them;
//      the sample-agent line (Task C) follows its option, the live flag turns it on → VP's words;
//   5. wiring: the wizard's step 1 carries the address + role « i » and the
//      « Besoin d'aide » link; the editor carries them only where it can
//      write (write off → zero controls, unchanged); AccountNav's
//      « Documentation » → /aide; /aide's #modes anchor + « Télécharger le
//      contrat »;
//   6. the OpenAPI document: paths / method / header / fields / response
//      field / limits equal the facts (a changed fact changes the document);
//      the route answers it on vox only, as openapi.json.
// Mock data only (agent.example.test), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-infotip.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { GET as contractRoute } from "../../app/vox-site/[locale]/aide/contrat/route";
import { REQUEST_METHOD, formatSeconds, voxHelpFacts, type VoxHelpFacts } from "../../app/vox-site/[locale]/aide/help-contract";
import { HelpContent } from "../../app/vox-site/[locale]/aide/HelpContent";
import { HELP_CONTRACT_FILENAME, HELP_CONTRACT_SEGMENT, voxOpenApi } from "../../app/vox-site/[locale]/aide/openapi";
import { AGENT_TIP_ANCHORS, agentTipFacts, voxAgentTips, type AgentTipFacts } from "../../app/vox-site/[locale]/compte/agent-tips";
import { AccountNav } from "../../components/vox/AccountNav";
import { AgentWizard } from "../../components/vox/AgentWizard";
import { VOX_CONTRACT } from "../../components/vox/contract-facts";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { InfoTip, type InfoTipContent, type VoxAgentTips } from "../../components/vox/InfoTip";
import { INFO_TIP_MOTION_TOKENS, infoTipOpenMotion } from "../../components/vox/info-tip-motion";
import { VOX_SAMPLE_AGENT_LIVE } from "../../components/vox/sample-agent";
import { StartGuide, startGuideLede, startServerWords, startUiLabels } from "../../app/vox-site/[locale]/aide/demarrer/StartGuide";
import { START_FAILURES, START_SAMPLES_ID, helpOutcomeAnchor } from "../../app/vox-site/[locale]/aide/start-anchors";
import { SAMPLE_SECRET_ENV, voxServerPythonText, voxServerText } from "../../app/vox-site/[locale]/aide/help-contract";
import { TEST_OUTCOMES, testOutcomeId } from "../../components/vox/test-result";
import { connectorNumbersOpen } from "../../lib/connectors/numbers-switch";
import { INFO_TIP_GAP, INFO_TIP_GUTTER, INFO_TIP_MIN_VISIBLE, infoTipMin, infoTipVisible, placeInfoTip, type InfoTipSource } from "../../components/vox/info-tip-place";
import { INFO_TIP_CLOSED, infoTipNext, type InfoTipEvent, type InfoTipState } from "../../components/vox/info-tip-state";
import { infoTipEscape, type InfoTipEscapeTarget } from "../../components/vox/info-tip-escape";
import { infoTipFocusOpens, infoTipReturnFocus, type InfoTipFocusGuard } from "../../components/vox/info-tip-focus-return";
import { infoTipLogPointer, infoTipPointerLog, infoTipRealMove, type InfoTipPointerLog, type InfoTipPoint } from "../../components/vox/info-tip-pointer";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { voxHref } from "../../components/vox/routes";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { copyFigureOffenders } from "./lib/vox-source-rules";
import { setRequestHeaders } from "./lib/site-render-harness";
import { voxTestCardTitle } from "../../components/vox/test-card-title";

/**
 * Does copy text TYPE a contract fact (instead of reading it from the facts)? A whole token, not a
 * substring. The response field's name is also an English word ("answer within…", "it answers"),
 * so for it only the FIELD form counts: quoted, in code, or `answer:`.
 */
function typesFact(v: string, fact: string): boolean {
  const e = fact.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return fact === voxHelpFacts.responseField
    ? new RegExp(`["'\`]${e}["'\`]|<c>${e}</c>|\\b${e}\\s*:`).test(v)
    : new RegExp(`(?<![A-Za-z0-9_-])${e}(?![A-Za-z0-9_-])`).test(v);
}


const ROOT = path.resolve(__dirname, "..", "..");
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const flatValues = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(flatValues) : []);
type Op = {
  parameters: { name: string; in: string; required: boolean }[];
  requestBody: { content: Record<string, { schema: { required: string[] }; example: Record<string, unknown> }> };
  responses: Record<string, { description: string; content: Record<string, { schema: { required: string[] } }> }>;
  "x-tamara-limits": unknown;
};
const allText = (c: InfoTipContent) => [c.title, c.buttonLabel, ...c.lines, c.sample ?? "", ...c.links.map((l) => `${l.text} ${l.href}`)].join("\n");
const tipsText = (t: VoxAgentTips) => [t.address, t.role, t.secret].map(allText).join("\n");

async function main() {
  // ── 1. Placement: the visible minimum, whatever opened it (VP 14/12) ───────
  {
    const vp = { width: 390, height: 844 };
    const pop = { width: 352, height: 300 };
    const A = (y: number, x = 40) => ({ x, y, width: 28, height: 28 });
    const G = INFO_TIP_GUTTER;
    const SOURCES: InfoTipSource[] = ["hover", "focus", "click"];
    type Place = typeof placeInfoTip;

    // Below with room: no scroll, below, max-height = viewport bottom − top − gutter.
    for (const source of SOURCES) {
      const p = placeInfoTip(A(100), pop, vp, { source, scrollRoom: 2000 });
      assert.deepEqual([p.side, p.scrollBy], ["below", 0], `${source}, room below: below, no scroll`);
      assert.equal(p.y, 100 + 28 + INFO_TIP_GAP, `${source}: a gap under the « i »`);
      assert.equal(p.maxHeight, vp.height - p.y - G, `${source}: max-height = viewport bottom − top − gutter`);
    }
    // Keyboard / tap at the bottom edge (the measured defect: maxHeight 0): scroll to show the WHOLE note
    // (VP's second decision), then below.
    const bottomY = vp.height - 28 - 2; // the « i » Tab brought into view at the bottom edge
    const roomAt = (y: number) => vp.height - (y + 28 + INFO_TIP_GAP) - G;
    for (const source of ["focus", "click"] as const) {
      const p = placeInfoTip(A(bottomY), pop, vp, { source, scrollRoom: 2000 });
      assert.equal(p.side, "below", `${source}, no room below: below (after a scroll)`);
      assert.equal(p.scrollBy, Math.ceil(pop.height - roomAt(bottomY)), `${source}: scrolls exactly enough for the whole note (${p.scrollBy} px)`);
      assert.equal(p.y, bottomY - p.scrollBy + 28 + INFO_TIP_GAP, `${source}: placed from the « i »'s box after the scroll`);
      assert.ok(p.maxHeight >= pop.height, `${source}: the whole note fits below after the scroll (${p.maxHeight} ≥ ${pop.height})`);
    }
    // Room for MIN but not the whole note: a keyboard / tap open still scrolls for the whole note; a hover does not.
    {
      const y = 600; // room below 194: ≥ MIN, < 300
      assert.ok(roomAt(y) >= INFO_TIP_MIN_VISIBLE && roomAt(y) < pop.height, "control: room for MIN, not for the whole note");
      const k = placeInfoTip(A(y), pop, vp, { source: "focus", scrollRoom: 2000 });
      assert.deepEqual([k.side, k.scrollBy], ["below", Math.ceil(pop.height - roomAt(y))], "focus: scrolls for the whole note");
      const hv = placeInfoTip(A(y), pop, vp, { source: "hover", scrollRoom: 2000 });
      assert.deepEqual([hv.side, hv.scrollBy, hv.maxHeight], ["below", 0, roomAt(y)], "hover: below as is, no scroll (scrolls inside)");
    }
    // A note taller than the viewport allows: the target is capped so the « i » stays on screen (its top at the gutter).
    {
      const tall = { width: 352, height: 2000 };
      const p = placeInfoTip(A(bottomY), tall, vp, { source: "focus", scrollRoom: 5000 });
      assert.equal(bottomY - p.scrollBy, G, "a too-tall note: the « i » ends at the top gutter, still on screen");
      const bar = placeInfoTip(A(bottomY), tall, vp, { source: "focus", scrollRoom: 5000, top: 68 });
      assert.deepEqual([bar.side, bottomY - bar.scrollBy], ["below", 68], "with a sticky top bar: the « i » ends below it");
      assert.equal(p.maxHeight, vp.height - 2 * G - 28 - INFO_TIP_GAP, "a too-tall note: all the room below the « i » (it scrolls inside)");
    }
    // The page can scroll only part of the way: MIN is the floor (below if the partial scroll gives MIN, else up).
    {
      const part = placeInfoTip(A(bottomY), pop, vp, { source: "focus", scrollRoom: 200 });
      assert.deepEqual([part.side, part.scrollBy, part.maxHeight], ["below", 200, roomAt(bottomY - 200)], "partial scroll room 200: all of it, below, ≥ MIN");
      assert.ok(part.maxHeight >= INFO_TIP_MIN_VISIBLE && part.maxHeight < pop.height, "partial: MIN holds, the note scrolls inside");
    }
    // Hover at the bottom edge: never scrolls, flips UP (its bottom a gap above the « i »).
    {
      const p = placeInfoTip(A(bottomY), pop, vp, { source: "hover", scrollRoom: 2000 });
      assert.deepEqual([p.side, p.scrollBy], ["above", 0], "hover, no room below: up, no scroll");
      assert.equal(p.maxHeight, bottomY - INFO_TIP_GAP - G, "up: max-height = the room above (anchor top − gap − gutter)");
      assert.equal(p.y + pop.height, bottomY - INFO_TIP_GAP, "up: the note ends a gap above the « i »");
    }
    // End of the page (cannot scroll, or not far enough): up, last resort.
    for (const scrollRoom of [0, 20]) {
      const p = placeInfoTip(A(bottomY), pop, vp, { source: "focus", scrollRoom });
      assert.deepEqual([p.side, p.scrollBy], ["above", 0], `focus, end of page (scroll room ${scrollRoom}): up, no scroll`);
    }
    // Both sides short (a 300 px tall viewport): the LARGER side, max-height > 0, the note scrolls inside.
    {
      const short = { width: 390, height: 300 };
      const lowSide = placeInfoTip(A(150), pop, short, { source: "hover", scrollRoom: 0 }); // above 128, below 100
      assert.deepEqual([lowSide.side, lowSide.maxHeight], ["above", 150 - INFO_TIP_GAP - G], "both short, more room above: up");
      const highSide = placeInfoTip(A(120), pop, short, { source: "hover", scrollRoom: 0 }); // above 98, below 130
      assert.deepEqual([highSide.side, highSide.maxHeight], ["below", short.height - (120 + 28 + INFO_TIP_GAP) - G], "both short, more room below: below");
      for (const p of [lowSide, highSide]) assert.ok(p.maxHeight > 0 && p.maxHeight < pop.height, `both short: ${p.side}, max-height ${p.maxHeight} > 0 (scrolls inside)`);
    }

    // THE INVARIANT over a grid: anchor positions × sources × scroll room × note heights × 2 viewports.
    // An open note shows ≥ MIN = min(160, its height) inside the viewport, never over its « i », inside
    // the gutters; a hover never scrolls.
    const checkInvariant = (place: Place) => {
      for (const v of [vp, { width: 1280, height: 800 }])
        for (const h of [80, 300, 900])
          for (const y of Array.from({ length: Math.floor((v.height - 28) / 7) + 1 }, (_, i) => i * 7))
            for (const x of [0, 120, v.width - 28])
              for (const source of SOURCES)
                for (const scrollRoom of [0, 50, 2000]) {
                  const a = A(y, x);
                  const p = place(a, { width: 352, height: h }, v, { source, scrollRoom });
                  const at = `${v.width}×${v.height}, note ${h}, « i » at (${x}, ${y}), ${source}, scroll room ${scrollRoom}`;
                  const min = infoTipMin(h);
                  const shown = Math.min(h, p.maxHeight);
                  assert.ok(infoTipVisible(p, h, v.height) >= min, `${at}: visible ${infoTipVisible(p, h, v.height).toFixed(0)} ≥ MIN ${min} (${p.side}, max-height ${p.maxHeight})`);
                  assert.ok(p.scrollBy >= 0 && p.scrollBy <= scrollRoom, `${at}: scrolls within the page (${p.scrollBy})`);
                  if (source === "hover") assert.equal(p.scrollBy, 0, `${at}: a hover never scrolls`);
                  // Keyboard / tap with the page's room: the WHOLE note (capped so the « i » stays on screen) shows.
                  const whole = Math.min(h, v.height - 2 * G - a.height - INFO_TIP_GAP);
                  if (source !== "hover" && scrollRoom === 2000 && y >= G) assert.ok(p.side === "below" && infoTipVisible(p, h, v.height) >= whole, `${at}: the whole note shows (${infoTipVisible(p, h, v.height).toFixed(0)} ≥ ${whole}, ${p.side})`);
                  const top = a.y - p.scrollBy;
                  if (p.side === "below") assert.ok(p.y >= top + a.height, `${at}: below, not over the « i »`);
                  else assert.ok(p.y + shown <= top, `${at}: above, not over the « i »`);
                  assert.ok(p.y >= G - 0.5 && p.y + shown <= v.height - G + 0.5, `${at}: inside the gutters (${p.y} → ${p.y + shown})`);
                  assert.ok(p.x >= G && p.x + Math.min(352, p.maxWidth) <= v.width - G, `${at}: inside the width with its gutter (x=${p.x})`);
                }
    };
    checkInvariant(placeInfoTip);
    const wide = placeInfoTip(A(100, 300), { width: 600, height: 200 }, vp, { source: "focus", scrollRoom: 0 });
    assert.equal(wide.maxWidth, vp.width - 2 * G, "width capped to the viewport minus both gutters");
    assert.equal(wide.x, G, "a capped note starts at the gutter");
    // Presence: a placement without the clamp would overflow at 390 (the width check is not vacuous).
    assert.ok(300 + pop.width > vp.width - G, "control: an unclamped note at x=300 WOULD overflow");
    // MUTANT: the old rule (below only, max-height floored at 0) → RED (the bottom-edge note is invisible).
    const belowOnly: Place = (anchor, p, v) => {
      const r = placeInfoTip(anchor, p, v, { source: "hover", scrollRoom: 0 });
      const y = anchor.y + anchor.height + INFO_TIP_GAP;
      return { ...r, y, maxHeight: Math.max(0, v.height - y - G), side: "below", scrollBy: 0 };
    };
    assert.equal(infoTipVisible(belowOnly(A(bottomY), pop, vp, { source: "focus", scrollRoom: 0 }), pop.height, vp.height), 0, "control: the old rule shows 0 px at the bottom edge");
    assert.throws(() => checkInvariant(belowOnly), assert.AssertionError, "mutant: the old below-only Math.max(0, …) rule is caught");
    // MUTANT: a keyboard / tap open that scrolls only to MIN while the page has room for the whole note → RED.
    const onlyToMin: Place = (anchor, p, v, o) => {
      const r = placeInfoTip(anchor, p, v, o);
      if (r.side !== "below" || r.scrollBy === 0) return r;
      const room = v.height - (anchor.y + anchor.height + INFO_TIP_GAP) - G;
      const s = Math.max(0, Math.ceil(infoTipMin(p.height) - room));
      return { ...r, scrollBy: s, y: anchor.y - s + anchor.height + INFO_TIP_GAP, maxHeight: room + s };
    };
    assert.throws(() => checkInvariant(onlyToMin), assert.AssertionError, "mutant: scrolling only to MIN when the whole note fits is caught");
    // MUTANT: a hover that scrolls like a keyboard open → RED.
    const hoverScrolls: Place = (anchor, p, v, o) => placeInfoTip(anchor, p, v, { ...o, source: o.source === "hover" ? "focus" : o.source });
    assert.throws(() => checkInvariant(hoverScrolls), assert.AssertionError, "mutant: a hover that scrolls the page is caught");
  }
  console.log("  ✓ placement: ≥ min(160, height) visible on every grid point; below / scroll-then-below / up / larger side; inside 390; below-only + only-to-MIN + hover-scroll mutants RED; keyboard / tap show the whole note");

  // ── 2. Open / close rules: never hover-only ──────────────────────────────
  {
    const run = (events: InfoTipEvent[], next = infoTipNext, from: InfoTipState = INFO_TIP_CLOSED) => events.reduce(next, from);
    const opensOnFocusAndClick = (next: typeof infoTipNext) => run(["focus-in"], next).open && run(["click"], next).open && run(["focus-in", "click"], next).open;
    assert.ok(run(["hover-in"]).open, "hover opens");
    assert.ok(run(["focus-in"]).open, "focus (Tab) opens");
    assert.ok(run(["click"]).open, "a tap / click opens");
    assert.ok(opensOnFocusAndClick(infoTipNext), "focus and click both open");
    assert.ok(run(["click", "hover-in", "hover-out"]).open, "a click pins: the mouse leaving keeps it open");
    assert.ok(run(["focus-in", "click"]).open, "a mouse click (focus then click) opens and pins");
    assert.ok(!run(["focus-in", "click", "click"]).open, "a second click closes");
    assert.ok(!run(["hover-in", "hover-out"]).open, "hover in then out (not pinned) closes");
    assert.ok(!run(["focus-in", "focus-out"]).open, "focus leaving closes (not pinned)");
    assert.ok(!run(["click", "escape"]).open && !run(["click", "escape"]).pinned, "Escape closes and unpins");
    assert.ok(!run(["click", "outside"]).open, "a press outside closes");
    assert.ok(run(["click", "focus-out"]).open, "pinned: focus leaving keeps it open (until outside / Escape)");
    // How it opened reaches the placement: `via` = the event that OPENED it, kept while open, null when closed.
    assert.equal(run(["focus-in"]).via, "focus", "via: a Tab focus open");
    assert.equal(run(["click"]).via, "click", "via: a tap / click open");
    assert.equal(run(["hover-in"]).via, "hover", "via: a hover open");
    assert.equal(run(["hover-in", "click"]).via, "hover", "via: kept while open (a click pinning a hover-opened note)");
    assert.equal(run(["focus-in", "click"]).via, "focus", "via: a mouse click (focus first) is the focus open");
    assert.equal(run(["click", "escape"]).via, null, "via: null once closed");
    assert.equal(run(["hover-in", "hover-out", "focus-in"]).via, "focus", "via: a new open sets it again");
    // Presence: a hover-only variant (focus and click do nothing) is RED.
    const hoverOnly: typeof infoTipNext = (s, e) => (e === "hover-in" ? { ...s, open: true } : e === "hover-out" ? { ...s, open: false } : s);
    assert.ok(!opensOnFocusAndClick(hoverOnly), "mutant: a hover-only tip fails the focus + click rule");
  }
  console.log("  ✓ open rules: hover + focus + click, click pins, Escape / outside close; hover-only mutant RED");

  // ── 2b. Hover-out: leaving the « i » AND its note closes; focus holds it ──
  // The note is inside the root (InfoTip.tsx: onPointerLeave on the root), so moving « i » → note fires
  // no hover-out; crossing the gap fires one whose HOVER_OUT_MS timer the re-entry cancels (hover-in
  // again). A FOCUS-opened note (keyboard user) never closes on hover-out.
  {
    const run = (events: InfoTipEvent[], next = infoTipNext) => events.reduce(next, INFO_TIP_CLOSED);
    const focusHolds = (next: typeof infoTipNext) => run(["focus-in", "hover-in", "hover-out"], next).open && run(["focus-in", "hover-out"], next).open;
    assert.ok(!run(["hover-in", "hover-out"]).open, "hover-opened: the pointer leaving the « i » and its note closes it");
    assert.ok(run(["hover-in", "hover-in"]).open, "hover-opened: the pointer re-entering (gap → note) keeps it open");
    assert.ok(focusHolds(infoTipNext), "focus-opened: the pointer leaving keeps it open");
    assert.ok(!run(["focus-in", "hover-in", "hover-out", "focus-out"]).open, "focus-opened then hovered: focus leaving after the pointer left closes it");
    // Presence: a hover-out that always closes is RED.
    // The delay before it closes (the browser suite only sees that it closes, a busy machine being late).
    assert.match(readFileSync(path.join(process.cwd(), "components/vox/InfoTip.tsx"), "utf8"), /export const HOVER_OUT_MS = 200;[\s\S]*setTimeout\(\(\) => send\("hover-out"\), HOVER_OUT_MS\)/, "hover-out: 200 ms");
    const hoverOutCloses: typeof infoTipNext = (s, e) => (e === "hover-out" ? { ...s, hovered: false, open: false } : infoTipNext(s, e));
    assert.ok(!focusHolds(hoverOutCloses), "mutant: a hover-out that closes a focus-opened note fails");
  }
  // A hover-out / focus-out never OPENS (suite 93 WebKit round 19, 15/12): Escape closes a focus-held note
  // (focused stays true); the note hiding from under the resting pointer fires pointerleave, whose
  // hover-out timer lands after the close. It must not re-open the note.
  {
    const run = (events: InfoTipEvent[], next = infoTipNext) => events.reduce(next, INFO_TIP_CLOSED);
    const neverReopens = (next: typeof infoTipNext) =>
      !run(["focus-in", "escape", "hover-out"], next).open &&
      !run(["focus-in", "hover-in", "escape", "hover-out"], next).open &&
      !run(["hover-in", "focus-in", "outside", "hover-out"], next).open &&
      !run(["hover-in", "focus-in", "escape", "focus-out"], next).open;
    assert.ok(neverReopens(infoTipNext), "Escape / outside then a late hover-out or focus-out: the note stays closed");
    assert.ok(run(["focus-in", "escape", "focus-out", "focus-in"]).open, "a real Tab back onto the « i » after it still opens");
    // Mutant: the pre-fix rule (open = pinned || focused on hover-out, pinned || hovered on focus-out) is RED.
    const preFix: typeof infoTipNext = (s, e) =>
      e === "hover-out" ? { ...s, hovered: false, open: s.pinned || s.focused, via: s.via } : e === "focus-out" ? { ...s, focused: false, open: s.pinned || s.hovered, via: s.via } : infoTipNext(s, e);
    assert.ok(!neverReopens(preFix), "mutant: a hover-out that re-opens a focus-held note after Escape is RED");
  }
  console.log("  ✓ hover-out: leaving the « i » + note closes, re-entry keeps it, a focus-opened note stays open; a late hover-out / focus-out never re-opens after Escape; always-close + pre-fix mutants RED");

  // ── 2c. Escape with TWO open notes (one by hover, one by keyboard focus) ─
  // Two tips over a fake focus: focus() moves the active element and sends focus-out / focus-in to
  // the tips whose root it leaves / enters (the root's onBlur / onFocus), like the browser. Escape runs
  // every OPEN tip's document keydown handler (both registration orders). Expected: both closed, focus
  // on the focus-opened tip's « i », the hover-opened tip's focus() never called. Mutant: the pre-14/12
  // handler (close, then focus() unconditionally) is RED in both orders.
  {
    type Tip = { name: string; state: InfoTipState; nodes: Set<object>; button: { focus(): void }; focusCalls: number };
    type EscapeImpl = (t: InfoTipEscapeTarget, active: unknown) => void;
    const world = (impl: EscapeImpl, order: ("hover" | "focus")[]) => {
      let active: object | null = null;
      const tips: Tip[] = [];
      const focusTo = (el: object) => {
        const prev = active;
        if (prev === el) return;
        active = el;
        for (const t of tips) {
          const was = !!prev && t.nodes.has(prev);
          const is = t.nodes.has(el);
          if (was && !is) t.state = infoTipNext(t.state, "focus-out");
          if (!was && is) t.state = infoTipNext(t.state, "focus-in");
        }
      };
      const mk = (name: string): Tip => {
        const btn = { name: `${name}-i` };
        const t: Tip = { name, state: INFO_TIP_CLOSED, nodes: new Set<object>([btn, { name: `${name}-link` }]), focusCalls: 0, button: { focus: () => (t.focusCalls++, focusTo(btn)) } };
        Object.assign(t, { btnNode: btn });
        tips.push(t);
        return t;
      };
      const hover = mk("role");
      const focus = mk("address");
      hover.state = infoTipNext(hover.state, "hover-in");
      focusTo((focus as unknown as { btnNode: object }).btnNode);
      assert.ok(hover.state.open && focus.state.open, "setup: both notes open (one by hover, one by focus)");
      // The keydown: the handlers of the tips open when it starts (each registered while open).
      const byName = { hover, focus };
      const open = order.map((k) => byName[k]).filter((t) => t.state.open);
      for (const t of open) impl({ root: { contains: (n) => t.nodes.has(n as object) }, button: t.button, close: () => (t.state = infoTipNext(t.state, "escape")) }, active);
      const focusBtn = (focus as unknown as { btnNode: object }).btnNode;
      return { hoverOpen: hover.state.open, focusOpen: focus.state.open, focusBack: active === focusBtn, hoverFocusCalls: hover.focusCalls };
    };
    const good = (r: ReturnType<typeof world>) => !r.hoverOpen && !r.focusOpen && r.focusBack && r.hoverFocusCalls === 0;
    const unconditional: EscapeImpl = (t) => {
      t.close();
      t.button?.focus();
    };
    for (const order of [["hover", "focus"], ["focus", "hover"]] as ("hover" | "focus")[][]) {
      const r = world(infoTipEscape, order);
      assert.ok(good(r), `Escape (${order.join(" → ")}): both closed, focus on the focused tip's « i », the hovered tip never focuses (${JSON.stringify(r)})`);
      const m = world(unconditional, order);
      assert.ok(!good(m), `mutant: the unconditional focus() is RED (${order.join(" → ")}: ${JSON.stringify(m)})`);
    }
    // The component runs this helper (and no other focus() call) in its Escape handler.
    const src = readFileSync(path.join(ROOT, "components/vox/InfoTip.tsx"), "utf8");
    const onKey = src.slice(src.indexOf("const onKey"), src.indexOf("document.addEventListener(\"pointerdown\""));
    assert.ok(onKey.includes("infoTipEscape(") && !onKey.includes(".focus("), "InfoTip's onKey calls infoTipEscape and no focus() of its own");
  }
  console.log("  ✓ Escape with a hover-open + a focus-open note: both close, focus stays on the focused « i », the hovered « i » never focuses; unconditional-focus mutant RED (both orders)");

  // ── 2d. The close path's own focus return never re-opens (VP 15/12) ──────
  // One tip over a fake focus, wired like the component: focus() moves the active element and, when it
  // ENTERS the tip from outside, the root's onFocus asks infoTipFocusOpens before sending focus-in;
  // leaving sends focus-out. « Fermer » = send("escape") then the return helper. Safari: pressing
  // « Fermer » leaves focus on <body> (the case that re-opened); Chromium: the press focuses « Fermer ».
  {
    type Return = (g: InfoTipFocusGuard, b: { focus(): void } | null) => void;
    const world = (ret: Return) => {
      const guard: InfoTipFocusGuard = { returning: false };
      const body = { name: "body" };
      const other = { name: "next-field" };
      const btn = { name: "i" };
      const closeBtn = { name: "Fermer" };
      const link = { name: "link" };
      const inside = new Set<object>([btn, closeBtn, link]);
      let active: object = body;
      let state = INFO_TIP_CLOSED;
      const focusTo = (el: object) => {
        if (el === active) return;
        const was = inside.has(active);
        active = el;
        const is = inside.has(el);
        if (was && !is) state = infoTipNext(state, "focus-out");
        if (!was && is && infoTipFocusOpens(guard, true)) state = infoTipNext(state, "focus-in");
      };
      const button = { focus: () => focusTo(btn) };
      return {
        guard,
        get state() {
          return state;
        },
        get onButton() {
          return active === btn;
        },
        tab: (to: "i" | "away" | "link") => focusTo(to === "i" ? btn : to === "link" ? link : other),
        /** A tap / click on the « i »: `focuses` = the engine focuses a clicked button (not Safari). */
        clickI: (focuses: boolean) => {
          if (focuses) focusTo(btn);
          state = infoTipNext(state, "click");
        },
        /** A press on « Fermer » (the component's close()). */
        fermer: (focuses: boolean) => {
          if (focuses) focusTo(closeBtn);
          state = infoTipNext(state, "escape");
          ret(guard, button);
        },
        /** Escape (the component's onKey → infoTipEscape with the guarded return). */
        escape: () => infoTipEscape({ root: { contains: (n) => inside.has(n as object) }, button: { focus: () => ret(guard, button) }, close: () => (state = infoTipNext(state, "escape")) }, active),
      };
    };
    /** Every case of the rule; returns the first broken expectation (null = all hold). */
    const broken = (ret: Return): string | null => {
      for (const focuses of [false, true]) {
        const engine = focuses ? "Chromium" : "WebKit";
        const w = world(ret);
        w.clickI(focuses);
        if (!w.state.open) return `${engine}: setup, the tap opens the note`;
        w.fermer(focuses);
        if (w.state.open || !w.onButton) return `${engine}: « Fermer » closes the note and focus is back on the « i » (open ${w.state.open}, on « i » ${w.onButton})`;
        if (w.guard.returning) return `${engine}: the flag is lowered once the return is done`;
        // #658: a GENUINE keyboard focus still opens it (Tab away, Tab back).
        w.tab("away");
        w.tab("i");
        if (!w.state.open) return `${engine}: a later real Tab onto the « i » opens the note`;
        // Escape from a link inside the note: closed, focus back on the « i », not re-opened.
        w.tab("link");
        w.escape();
        if (w.state.open || !w.onButton) return `${engine}: Escape from the note closes it, focus back on the « i » (open ${w.state.open})`;
      }
      return null;
    };
    assert.equal(broken(infoTipReturnFocus), null, "the close path's focus return opens nothing; a real Tab still opens");
    // Mutants: no flag (the pre-15/12 close: a plain focus()) re-opens on WebKit; a flag never lowered kills the Tab open.
    const noFlag: Return = (_g, b) => b?.focus();
    const stuck: Return = (g, b) => {
      g.returning = true;
      b?.focus();
    };
    assert.match(broken(noFlag) ?? "", /^WebKit: « Fermer » closes/, "mutant: no flag → the note re-opens after « Fermer » on WebKit (RED)");
    assert.match(broken(stuck) ?? "", /flag is lowered|real Tab/, "mutant: a flag never lowered → a real Tab no longer opens (RED)");
    // The component runs these helpers: close() and the Escape path go through refocus(), onFocus asks infoTipFocusOpens.
    const src = readFileSync(path.join(ROOT, "components/vox/InfoTip.tsx"), "utf8");
    const closeFn = src.slice(src.indexOf("const close = () =>"), src.indexOf("const outsideOf"));
    assert.ok(closeFn.includes("refocus()") && !closeFn.includes(".focus("), "close() returns focus through refocus() only");
    assert.match(src, /const refocus = \(\) => infoTipReturnFocus\(/, "refocus() is the guarded return");
    assert.match(src, /button: \{ focus: refocus \}/, "the Escape path returns focus through refocus()");
    assert.match(src, /if \(infoTipFocusOpens\(returning\.current, outsideOf\(e\)\)\) send\("focus-in"\)/, "onFocus asks infoTipFocusOpens");
  }
  console.log("  ✓ « Fermer » / Escape: closed, focus back on the « i », not re-opened (WebKit + Chromium); a later real Tab opens it; no-flag + stuck-flag mutants RED");

  // ── 2e. A hover opens only on a REAL pointer move (V4) ───────────────────
  // One tip wired like the component: the window capture listener logs every pointermove FIRST, then the
  // tip's onPointerMove (only when the point is inside the tip) asks the rule; enter / leave as the root's.
  {
    type Real = (log: InfoTipPointerLog, at: InfoTipPoint, enteredAt: InfoTipPoint | null) => boolean;
    const world = (real: Real) => {
      const log = infoTipPointerLog();
      let enteredAt: InfoTipPoint | null = null;
      let hovering = false;
      let state = INFO_TIP_CLOSED;
      return {
        enter: (p: InfoTipPoint) => (enteredAt = p),
        leave: () => {
          enteredAt = null;
          hovering = false;
          state = infoTipNext(state, "hover-out");
        },
        /** A pointermove at `p`; `inside`: the point is over the tip. */
        move: (p: InfoTipPoint, inside: boolean) => {
          infoTipLogPointer(log, p);
          if (!inside || hovering || !real(log, p, enteredAt)) return;
          hovering = true;
          state = infoTipNext(state, "hover-in");
        },
        escape: () => (state = infoTipNext(state, "escape")),
        get open() {
          return state.open;
        },
      };
    };
    /** Every case of the rule; returns the first broken expectation (null = all hold). */
    const broken = (real: Real): string | null => {
      // (f) Suite 93's Escape rounds, 50 times: off to (2, 2), onto the « i »'s center (one step each), Escape.
      // Each hover is a move away from the previous one, so every round re-opens (also after WebKit's
      // same-spot move when the Escape changes the layout under the resting pointer).
      {
        const w = world(real);
        const center = { x: 140, y: 420 };
        for (let round = 1; round <= 50; round++) {
          w.leave();
          w.move({ x: 2, y: 2 }, false);
          w.enter(center);
          w.move(center, true);
          if (!w.open) return `Escape round ${round}: off then onto the « i » re-opens the role note`;
          w.escape();
          w.move(center, true);
          if (w.open) return `Escape round ${round}: a same-spot move after the Escape opens nothing`;
        }
      }
      const above = { x: 120, y: 200 };
      // (a) The page scrolls the tip under a resting pointer: pointerenter, then WebKit's move at the same spot.
      {
        const w = world(real);
        w.move({ x: 100, y: 190 }, false);
        w.move(above, false);
        w.enter(above);
        w.move(above, true);
        if (w.open) return "a move at the position of the move before it (the page scrolled) opens nothing";
        // (b) Then a real 1-px move opens it.
        w.move({ x: 121, y: 200 }, true);
        if (!w.open) return "after the scroll, a real 1-px move opens the note";
      }
      // (c) A real hover in ONE step from outside: enter and move at the same new spot (Chromium, Playwright).
      {
        const w = world(real);
        w.move({ x: 2, y: 2 }, false);
        const center = { x: 130, y: 300 };
        w.enter(center);
        w.move(center, true);
        if (!w.open) return "the first move into the tip, at a new position, opens the note";
        // Leave and come back in one step: opens again.
        w.leave();
        w.move({ x: 2, y: 2 }, false);
        w.enter(center);
        w.move(center, true);
        if (!w.open) return "a second one-step hover opens the note again";
      }
      // (d) The page's first pointermove lands inside the tip (nothing logged before): a move is a move.
      {
        const w = world(real);
        w.enter({ x: 5, y: 5 });
        w.move({ x: 5, y: 5 }, true);
        if (!w.open) return "the page's first move (nothing logged before it) opens the note";
      }
      // (e) A vertical-only real move counts.
      {
        const w = world(real);
        w.move({ x: 50, y: 50 }, true);
        w.leave();
        w.enter({ x: 50, y: 50 });
        w.move({ x: 50, y: 50 }, true);
        if (w.open) return "setup: a same-spot move after re-entering opens nothing";
        w.move({ x: 50, y: 51 }, true);
        if (!w.open) return "a vertical-only move opens the note";
      }
      return null;
    };
    const rule: Real = (log, at) => infoTipRealMove(log, at);
    assert.equal(broken(rule), null, "a hover opens on a real move only: the page scrolling under a resting pointer opens nothing");
    // Mutants: always true (the pre-V4 any-move rule) opens on WebKit's move; the reverted entry-spot rule breaks a one-step hover.
    const always: Real = () => true;
    const entrySpot: Real = (_log, at, enteredAt) => !enteredAt || enteredAt.x !== at.x || enteredAt.y !== at.y;
    assert.match(broken(always) ?? "", /the page scrolled/, "mutant: an always-true rule opens when the page scrolls under the pointer (RED)");
    assert.match(broken(entrySpot) ?? "", /off then onto the « i » re-opens|first move into the tip/, "mutant: the reverted entry-spot rule never opens a one-step hover (RED)");
    // The component runs this rule on its own log, fed by pointermove only (pointerover would sit at the new spot).
    const src = readFileSync(path.join(ROOT, "components/vox/InfoTip.tsx"), "utf8");
    assert.match(src, /if \(!infoTipRealMove\(pointerLog, \{ x: e\.clientX, y: e\.clientY \}\)\) return;/, "onPointerMove asks infoTipRealMove");
    assert.match(src, /window\.addEventListener\("pointermove", \(e\) => infoTipLogPointer\(pointerLog, \{ x: e\.clientX, y: e\.clientY \}\), \{ capture: true, passive: true \}\);/, "the log listens to pointermove in the capture phase");
    assert.equal(src.split("infoTipLogPointer(").length - 1, 1, "the log is fed from that one listener only (no pointerover / pointerenter: they sit at the new spot)");
  }
  console.log("  ✓ hover (V4): a move at the previous move's position opens nothing; a real move, a one-step hover and the page's first move open; always-true + entry-spot mutants RED");

  // ── 3. Markup ────────────────────────────────────────────────────────────
  {
    const content: InfoTipContent = { title: "T", buttonLabel: "Aide : T", closeLabel: "Fermer", lines: ["L"], sample: "S", links: [{ href: "/fr/aide", text: "doc" }] };
    const html = wrap("fr", h(InfoTip, { content, topic: "address" }));
    const btn = html.match(/<button[^>]*data-infotip-button="address"[^>]*>/)?.[0] ?? "";
    assert.ok(btn.startsWith('<button type="button"'), "a real <button type=\"button\">");
    assert.match(btn, /aria-label="Aide : T"/, "named by its label");
    assert.match(btn, /aria-expanded="false"/, "aria-expanded, closed on the server");
    const controls = btn.match(/aria-controls="([^"]+)"/)?.[1];
    assert.ok(controls, "aria-controls");
    assert.match(html, new RegExp(`<div id="${controls!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" class="vx-infotip__note" hidden=""`), "aria-controls → the note's id; the note hidden while closed");
    assert.match(html, /<pre class="vx-infotip__sample" dir="ltr">/, "the sample is LTR");
    assert.doesNotMatch(html, /role="tooltip"/, "not a tooltip (the note holds links)");
    const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
    const block = (sel: string) => css.slice(css.indexOf(`${sel} {`), css.indexOf("}", css.indexOf(`${sel} {`)));
    assert.ok(block(".vx-infotip__note").includes("position: fixed"), "the note is fixed (never clipped by the panel)");
    const tipCss = css.slice(css.indexOf(".vx-infotip {"), css.indexOf(".vx-editor__sample"));
    assert.doesNotMatch(tipCss, /transform|transition|animation/, "no CSS motion: the open motion is WAAPI (info-tip-motion.ts), none under reduce");
    assert.doesNotMatch(tipCss, /outline|:focus/, "the focus sign is the base :focus-visible (nothing overridden)");
    // The touch close button: a real button inside the note, first (top corner), named by the kit's word.
    assert.match(html, /class="vx-infotip__note" hidden=""[^>]*><button type="button" class="vx-infotip__close" data-infotip-close="address">Fermer<\/button>/, "the note's first child is a real « Fermer » button");
    assert.ok(block(".vx-infotip__note").includes("overflow-y: auto"), "the note scrolls inside (max-height from the placement)");
    assert.match(tipCss, /\.vx-infotip__close \{\s*display: none;\s*\}/, "the close button is display: none by default (fine pointer, wide)");
    const touch = tipCss.slice(tipCss.indexOf("@media (pointer: coarse), (width < 40rem)"));
    assert.ok(touch.startsWith("@media (pointer: coarse), (width < 40rem)"), "touch widths: a coarse pointer OR narrower than 640 px");
    // « Fermer »'s word sits at the note's own inline inset (VP 13/12: it touched the edge at 390): its end
    // margin cancels only its own padding (--vx-space-3), never the note's (--vx-space-4).
    assert.match(touch, /\.vx-infotip__close \{[^}]*margin-inline: var\(--vx-space-2\) calc\(-1 \* var\(--vx-space-3\)\);/, "« Fermer » keeps the note's inline inset");
    assert.doesNotMatch(touch, /\.vx-infotip__close \{[^}]*margin-inline:[^;]*-1 \* var\(--vx-space-4\)/, "« Fermer » never pulled to the note's edge");
    const closeTouch = touch.slice(0, touch.indexOf("}"));
    for (const d of ["display: inline-flex", "min-width: var(--vx-hit)", "min-height: var(--vx-hit)", "float: inline-end"]) assert.ok(closeTouch.includes(d), `touch close button: ${d}`);
    assert.match(css, /--vx-hit: 44px;/, "the hit token is 44 px");
    // Direction C skin: an ink panel (the inverse ground, so the base focus rule swaps its pair),
    // borderless, the card radius (the spec's 20 is off the scale) and the card's soft shadow.
    assert.match(html, /class="vx-infotip__note" hidden=""[^>]*data-ground="inverse"/, "the note is an inverse (ink) ground");
    for (const d of ["background: var(--vx-ground)", "color: var(--vx-on-ground)", "border: 0", "border-radius: var(--vx-radius-card)", "box-shadow: var(--vx-shadow-card)"]) assert.ok(block(".vx-infotip__note").includes(d), `the ink note: ${d}`);
    assert.ok(!/surface-raised|--vx-accent\b/.test(block(".vx-infotip__note")), "no white panel / accent rule left on the note");
    for (const d of ["color: var(--vx-on-ground)", "border-radius: var(--vx-radius-row)", "background: transparent"]) assert.ok(block(".vx-infotip__sample").includes(d), `the code sample on ink: ${d}`);
    assert.ok(closeTouch.includes("background: var(--vx-ground)") && closeTouch.includes("color: var(--vx-on-ground)"), "« Fermer » on ink: the ground's pair (never accent on ink)");
    const btnTouch = touch.slice(touch.indexOf(".vx-infotip__btn {"), touch.indexOf("}", touch.indexOf(".vx-infotip__btn {")));
    assert.ok(btnTouch.includes("width: var(--vx-hit)") && btnTouch.includes("height: var(--vx-hit)"), "the « i » button: a 44 px target on touch");
    for (const l of VOX_LOCALES) assert.equal(voxAgentTips(l).address.closeLabel, VOX_MESSAGES[l].Vox.kit.close, `${l}: the close label is the kit's « ${VOX_MESSAGES[l].Vox.kit.close} »`);
  }
  console.log("  ✓ markup: button, aria-expanded, aria-controls → hidden note; no CSS motion; base focus sign; touch « Fermer » button (44 px, coarse OR < 640 px)");

  // ── 3b. The open motion: tokens; NONE under reduced motion ──────────────
  {
    const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
    const token = (name: string) => css.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]?.trim() ?? "";
    for (const name of Object.values(INFO_TIP_MOTION_TOKENS)) assert.ok(token(name), `${name} is defined in vox.css`);
    const on = infoTipOpenMotion(false, token);
    assert.ok(on, "motion when not reduced");
    assert.deepEqual(on!.frames.map((f) => Object.keys(f).sort()), [["opacity", "transform"], ["opacity", "transform"]], "opacity + a rise only");
    assert.equal(on!.frames[0].opacity, 0);
    assert.equal(on!.frames[0].transform, `translateY(${token(INFO_TIP_MOTION_TOKENS.rise)})`, "the rise is the token");
    assert.equal(on!.options.easing, token(INFO_TIP_MOTION_TOKENS.ease), "the easing is the token");
    assert.ok(Number(on!.options.duration) > 0 && Number(on!.options.duration) <= 250, `a short duration from --vx-motion-pop (${on!.options.duration} ms)`);
    // A FLIPPED-UP note: the same fade, a translate toward its resting place from below, 8–18 px (a token).
    const up = infoTipOpenMotion(false, token, "above");
    assert.ok(up, "motion for a flipped-up note");
    assert.equal(up!.frames[0].opacity, 0, "up: the same fade");
    assert.equal(up!.frames[0].transform, `translateY(${token(INFO_TIP_MOTION_TOKENS.flipRise)})`, "up: the flip rise is the token");
    const flipPx = Number(token(INFO_TIP_MOTION_TOKENS.flipRise).replace(/px$/, ""));
    assert.ok(flipPx >= 8 && flipPx <= 18 && flipPx > 0, `up: starts ${flipPx} px BELOW its place (positive translateY: rises into place), 8–18 px`);
    assert.equal(up!.frames[1].transform, "translateY(0)", "up: ends at its place");
    assert.equal(infoTipOpenMotion(true, token, "above"), null, "reduced motion → no flip animation either");
    assert.equal(infoTipOpenMotion(true, token), null, "reduced motion → no animation at all");
    assert.equal(infoTipOpenMotion(false, (n) => (n === INFO_TIP_MOTION_TOKENS.duration ? "" : token(n))), null, "a missing token → no animation");
    const src = readFileSync(path.join(ROOT, "components/vox/InfoTip.tsx"), "utf8");
    assert.match(src, /infoTipOpenMotion\(readReducedMotion\(\)/, "the live reduced-motion preference is read at each open");
    assert.match(src, /vxAnimate\(n, m\.frames, m\.options\)/, "through the vox motion's one door");
  }
  console.log("  ✓ open motion: opacity + rise from the tokens, none under reduced motion or a missing token");

  // ── 4. The notes are built from the facts ────────────────────────────────
  {
    const fmt = (l: VoxLocale, ms: number) => formatSeconds(l, ms);
    for (const l of VOX_LOCALES) {
      const tips = voxAgentTips(l);
      const a = allText(tips.address);
      for (const p of agentTipFacts.ports) assert.ok(a.includes(String(p)), `${l}: port ${p} in the address note`);
      assert.ok(a.includes(fmt(l, agentTipFacts.voiceBudgetMs)) && a.includes(fmt(l, agentTipFacts.leadBudgetMs)), `${l}: both time limits`);
      assert.ok(a.includes(`"${voxHelpFacts.responseField}"`), `${l}: the response field`);
      assert.ok(a.includes(REQUEST_METHOD) && tips.address.sample!.startsWith(`${REQUEST_METHOD} ${voxHelpFacts.exampleUrl}`), `${l}: method + example address`);
      assert.equal(tips.address.sample!.split("\n").length, 3, `${l}: a 3-line sample`);
      assert.ok(tips.address.sample!.split("\n")[2].startsWith(`${VOX_CONTRACT.okStatus} `), `${l}: the response line's status`);
      assert.deepEqual(tips.address.links.map((x) => x.href), [voxHref(l, "start"), `${voxHref(l, "help")}#${AGENT_TIP_ANCHORS.address}`], `${l}: Démarrer + Contrat complet`);
      assert.deepEqual(tips.role.links.map((x) => x.href), [`${voxHref(l, "help")}#${AGENT_TIP_ANCHORS.modes}`], `${l}: role → the modes section`);
      assert.equal(tips.role.lines.length, voxHelpFacts.modes.length, `${l}: one line per mode`);
      assert.ok(allText(tips.secret).includes(voxHelpFacts.header), `${l}: the signature header`);
      assert.deepEqual(tips.secret.links.map((x) => x.href), [`${voxHref(l, "help")}#${AGENT_TIP_ANCHORS.signature}`], `${l}: secret → the signature section`);
      // Task C: the sample-agent line follows its option (absent = off); the pages pass the live flag (on).
      const line = VOX_MESSAGES[l].Vox.agentTips.address.sampleAgent;
      assert.ok(!tips.address.lines.includes(line), `${l}: sample-agent line off without the option`);
      assert.ok(voxAgentTips(l, { sampleAgent: true }).address.lines.includes(line), `${l}: sample-agent line on with the flag`);
      assert.ok(voxAgentTips(l, { sampleAgent: VOX_SAMPLE_AGENT_LIVE }).address.lines.includes(line), `${l}: the live flag → the sample-agent line shows`);
      // The copy types no fact: no figure, no header, no field, no method, no port.
      // Mutant: the field typed as a field in a note is still caught (the English-word exemption is narrow).
      {
        const e = voxHelpFacts.responseField;
        for (const bad of [`returns {"${e}": "…"}`, `the <c>${e}</c> field`, `${e}: "text"`]) assert.ok(typesFact(bad, e), `mutant caught: ${bad}`);
        assert.ok(!typesFact("your agent answers right away", e) && typesFact("port 443 only", "443"), "the plain verb passes; a typed port is caught");
      }
      const copy = flatValues(VOX_MESSAGES[l].Vox.agentTips);
      assert.deepEqual(copyFigureOffenders(l, copy), [], `${l}: no figure in the notes' copy`);
      for (const v of copy) {
        for (const fact of [voxHelpFacts.header, voxHelpFacts.responseField, REQUEST_METHOD, voxHelpFacts.exampleUrl, ...agentTipFacts.ports.map(String)]) {
          assert.ok(!typesFact(v, fact), `${l}: the copy types "${fact}": ${v}`);
        }
      }
    }
    assert.equal(VOX_MESSAGES.fr.Vox.agentTips.address.sampleAgent, "L'agent de démo ne vérifie pas la signature ; le vôtre doit le faire.", "fr: VP's words verbatim");
    assert.equal(VOX_MESSAGES.en.Vox.agentTips.address.sampleAgent, "The demo agent doesn't verify the signature; yours must.", "en: VP's words verbatim");
    // Change a fact → the text changes (and the old value is gone).
    const mutated: AgentTipFacts = {
      ...agentTipFacts,
      method: "PUT",
      header: "X-Mock-Signature",
      responseField: "mock_field",
      ports: [9443],
      voiceBudgetMs: 3300,
      leadBudgetMs: 4200,
      exampleUrl: "https://mock.example.test/q",
      okStatus: 299,
    };
    const before = tipsText(voxAgentTips("fr"));
    const after = tipsText(voxAgentTips("fr", {}, mutated));
    for (const v of ["PUT", "X-Mock-Signature", '"mock_field"', "9443", formatSeconds("fr", 3300), formatSeconds("fr", 4200), "https://mock.example.test/q", "299 "]) {
      assert.ok(after.includes(v), `a changed fact shows: ${v}`);
      assert.ok(!before.includes(v), `control: ${v} is not in today's text`);
    }
    assert.ok(!after.includes(voxHelpFacts.header) && !agentTipFacts.ports.some((p) => new RegExp(`(?<!\\d)${p}(?!\\d)`).test(after)), "the old header and ports are gone");
  }
  console.log("  ✓ notes: every fact shows, a changed fact changes the text, the copy types none; sample-agent line on with the live flag");

  // ── 5. Wiring ────────────────────────────────────────────────────────────
  {
    for (const l of VOX_LOCALES) {
      const W = VOX_MESSAGES[l].Vox.account.wizard.details;
      const tips = voxAgentTips(l);
      const wizard = wrap(l, h(AgentWizard, { locale: l, numbersOpen: false, allowedPorts: voxHelpFacts.ports, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null, tips }));
      assert.ok(wizard.includes('data-infotip-button="address"') && wizard.includes('data-infotip-button="role"'), `${l}: step 1 carries the address + role « i »`);
      const help = wizard.match(/<p class="vx-wizard__intro" data-wizard-help="true">[\s\S]*?<\/p>/)?.[0] ?? "";
      assert.ok(help.includes(esc(W.helpQuestion)) && help.includes(`href="${voxHref(l, "start")}"`) && help.includes(esc(W.helpLink)), `${l}: « Besoin d'aide » + the start link under the intro`);
      assert.ok(!wizard.includes("data-agent-choice"), `${l}: no sampleAgent prop → no question, the address alone`);
      const withSlot = wrap(l, h(AgentWizard, { locale: l, numbersOpen: false, allowedPorts: voxHelpFacts.ports, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null, tips, sampleAgent: VOX_SAMPLE_AGENT_LIVE }));
      assert.ok(withSlot.includes('data-agent-choice="demo"') && !withSlot.includes('data-infotip-button="address"') && withSlot.includes('data-infotip-button="role"'), `${l}: the live flag → the question, the demo chosen: no address field, so no address « i »`);
      const without = wrap(l, h(AgentWizard, { locale: l, numbersOpen: false, allowedPorts: voxHelpFacts.ports, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null }));
      assert.ok(!without.includes("data-infotip"), `${l}: no tips prop → no « i » (control)`);

      const nav = wrap(l, h(AccountNav, { locale: l, current: "agents" }));
      const docs = nav.match(/<a[^>]*data-docs="true"[^>]*>[^<]*<\/a>/)?.[0] ?? "";
      assert.ok(docs.includes(`href="${voxHref(l, "help")}"`) && docs.includes(`>${esc(VOX_MESSAGES[l].Vox.account.nav.docs)}</a>`), `${l}: « Documentation » → /aide`);
      assert.doesNotMatch(docs, /aria-current/, `${l}: never the current section`);
      assert.doesNotMatch(docs, /class=/, `${l}: « Documentation » carries no class of its own: styled as any non-current row`);

      const aide = wrap(l, h(HelpContent, { locale: l, supportEmail: null, supportUrl: null }));
      assert.match(aide, /<h3 id="modes"/, `${l}: /aide has the #modes anchor the role note links to`);
      for (const a of Object.values(AGENT_TIP_ANCHORS)) assert.ok(aide.includes(`id="${a}"`), `${l}: /aide#${a} exists`);
      const dl = aide.match(/<a[^>]*data-contract-download="true"[^>]*>[^<]*<\/a>/)?.[0] ?? "";
      assert.ok(dl.includes(`href="${voxHref(l, "help")}/${HELP_CONTRACT_SEGMENT}"`) && dl.includes(`download="${HELP_CONTRACT_FILENAME}"`), `${l}: « Télécharger le contrat » → the OpenAPI route`);
    }
    {
      const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
      assert.ok(!css.includes(".vx-accnav__docs a {"), "no colour override on the Documentation row (it reads as the other rows)");
    }
    const render = readFileSync(path.join(ROOT, "app/vox-site/[locale]/compte/render.tsx"), "utf8");
    assert.equal(render.match(/tips=\{voxAgentTips\(l, \{ sampleAgent: VOX_SAMPLE_AGENT_LIVE \}\)\}/g)?.length, 2, "render.tsx hands the notes (sample line = the code constant) to the wizard AND the editor");
    const editor = readFileSync(path.join(ROOT, "components/vox/AgentEditor.tsx"), "utf8");
    assert.match(editor, /const tip = canWrite \? tips : undefined;/, "the editor's « i » only where it can write (write off → zero controls)");
    for (const k of ["address", "role", "secret"]) assert.ok(editor.includes(`<InfoTip content={tip.${k}} topic="${k}" />`), `the editor carries the ${k} note`);
  }
  console.log("  ✓ wiring: wizard step 1 + help link + Task C button, editor (write only), AccountNav « Documentation », /aide anchors + download");

  // ── 6. The OpenAPI document and its route ────────────────────────────────
  {
    const pin = (f: VoxHelpFacts, method: string) => {
      const doc = voxOpenApi(f, method);
      const url = new URL(f.exampleUrl);
      assert.deepEqual(Object.keys(doc.paths), [url.pathname], "the one path = the example address's path");
      const op = (doc.paths as Record<string, Record<string, Op>>)[url.pathname][method.toLowerCase()];
      assert.ok(op, `the operation under ${method.toLowerCase()}`);
      assert.deepEqual(op.parameters.map((p) => [p.name, p.in, p.required]), [[f.header, "header", true]], "the signature header");
      const body = op.requestBody.content["application/json"];
      assert.deepEqual(body.schema.required, [...f.fields], "required fields = the request's fields");
      assert.deepEqual(Object.keys(body.example), [...f.fields], "the example body = the request's fields, in order");
      const ok = op.responses[f.okStatus.toUpperCase()];
      assert.ok(ok, `the ${f.okStatus} response`);
      assert.deepEqual(ok.content["application/json"].schema.required, [f.responseField], "the response field");
      assert.ok(ok.description.includes(`${f.maxKb} KB`), "the size limit");
      assert.deepEqual(op["x-tamara-limits"], { voiceBudgetMs: f.voiceBudgetMs, leadBudgetMs: f.leadBudgetMs, holdMs: f.holdMs, maxResponseBytes: f.maxKb * 1024, historyTurns: f.historyTurns }, "the limits");
      assert.deepEqual(doc.servers.map((s) => Number(new URL(s.url).port || 443)), [...f.ports], "one server per allowed port");
      assert.equal(doc["x-tamara-user-agent"], f.userAgent, "the User-Agent");
      assert.deepEqual(doc["x-tamara-modes"], [...f.modes], "the modes");
      // M1 (VP 14/12): the holding line is the voice role's only, and a subset of the modes.
      assert.deepEqual(doc["x-tamara-hold-modes"], [...f.holdModes], "the holding line's modes");
      assert.ok(doc["x-tamara-hold-modes"].every((m) => (doc["x-tamara-modes"] as readonly string[]).includes(m)), "the hold modes are modes");
      return doc;
    };
    const today = pin(voxHelpFacts, REQUEST_METHOD);
    const mutated = { ...voxHelpFacts, header: "X-Mock-Signature", responseField: "mock_field", ports: [9443], voiceBudgetMs: 3300, leadBudgetMs: 4200, maxKb: 8, exampleUrl: "https://mock.example.test/other" };
    const changed = pin(mutated, "PUT");
    assert.notDeepEqual(changed, today, "a changed fact changes the document");
    const json = JSON.stringify(changed);
    for (const v of ['"X-Mock-Signature"', '"mock_field"', ":9443", '"/other"', '"put"', "3300", "4200"]) assert.ok(json.includes(v), `the change shows: ${v}`);

    setRequestHeaders({ [SITE_HEADER]: "vox" });
    const res = await contractRoute(new Request("http://vox.localhost/fr/aide/contrat"), { params: Promise.resolve({ locale: "fr" }) });
    assert.equal(res.status, 200, "vox → 200");
    assert.match(res.headers.get("content-type") ?? "", /^application\/json/, "JSON");
    assert.equal(res.headers.get("content-disposition"), `attachment; filename="${HELP_CONTRACT_FILENAME}"`, "downloaded as openapi.json");
    assert.deepEqual(JSON.parse(await res.text()), JSON.parse(JSON.stringify(voxOpenApi())), "the body is the facts' document");
    // M7 (VP 14/12): the route serves the locale's words: /en's `language` description is the English one.
    const en = await contractRoute(new Request("http://vox.localhost/en/aide/contrat"), { params: Promise.resolve({ locale: "en" }) });
    assert.deepEqual(JSON.parse(await en.text()), JSON.parse(JSON.stringify(voxOpenApi(undefined, undefined, "en"))), "/en: the English document");
    const he = await contractRoute(new Request("http://vox.localhost/he/aide/contrat"), { params: Promise.resolve({ locale: "he" }) });
    assert.equal(he.status, 404, "vox has no he → 404");
    setRequestHeaders({ [SITE_HEADER]: "reception" });
    const off = await contractRoute(new Request("http://localhost/fr/aide/contrat"), { params: Promise.resolve({ locale: "fr" }) });
    assert.equal(off.status, 404, "off the vox site → 404");
  }
  console.log("  ✓ OpenAPI: path / method / header / fields / response / limits = the facts; route on vox only, as openapi.json");

  // ── 7. /aide/demarrer: Path 2 + failures now, Path 1 behind the constant, numbers per state ──
  {
    assert.equal(VOX_SAMPLE_AGENT_LIVE, true, "the sample agent is live (Task C's wizard button flipped the constant)");
    const page = readFileSync(path.join(ROOT, "app/vox-site/[locale]/aide/demarrer/page.tsx"), "utf8");
    assert.match(page, /const sampleAgent = VOX_SAMPLE_AGENT_LIVE;/, "the page reads the code constant (no env)");
    assert.match(page, /connectorNumbersOpen\(false\)/, "the page reads the wizard's number rule, signed out (not an admin)");
    for (const [mode, open] of [[undefined, false], ["off", false], ["admin", false], ["on", true], ["dry", true]] as const) {
      assert.equal(connectorNumbersOpen(false, { CONNECTOR_NUMBERS: mode }), open, `CONNECTOR_NUMBERS=${mode} → a visitor's numbers ${open ? "open" : "closed"}`);
    }
    for (const l of VOX_LOCALES) {
      const G = VOX_MESSAGES[l].Vox.start.guide;
      // micTest: the page's VOX_MIC_TEST reading; "on" as prod unless a render says otherwise (C7).
      const render = (o: { numbersOpen: boolean; sampleAgent: boolean; facts?: typeof voxHelpFacts; micTest?: boolean }) => wrap(l, h(StartGuide, { locale: l, firstN: 2, micTest: true, ...o }));
      const off = render({ numbersOpen: false, sampleAgent: false });
      assert.ok(!off.includes('data-start-path="1"') && !off.includes(esc(G.path1.note)), `${l}: Path 1 absent while the constant is off`);
      assert.ok(off.includes('data-start-path="2"') && off.includes("data-start-fail"), `${l}: Path 2 + the failure block ship now`);
      const on = render({ numbersOpen: false, sampleAgent: true });
      assert.ok(on.includes('data-start-path="1"') && on.includes(esc(G.path1.note)), `${l}: Path 1 renders with the constant on`);
      const live = render({ numbersOpen: false, sampleAgent: VOX_SAMPLE_AGENT_LIVE });
      assert.ok(live.includes('data-start-path="1"') && live.includes(`>${esc(G.path1.label)}<`) && live.includes(`>${esc(G.path2.label)}<`), `${l}: today's constant → Path 1 + « ${G.path1.label} » / « ${G.path2.label} »`);
      assert.equal(startGuideLede(l, VOX_SAMPLE_AGENT_LIVE), G.lede, `${l}: today's constant → the two-path lede`);
      // Numbers: closed / open, in BOTH paths.
      const open = render({ numbersOpen: true, sampleAgent: true });
      assert.equal((on.match(new RegExp(esc(G.numbers.closed).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) ?? []).length, 2, `${l}: numbers closed → the closed sentence in both paths`);
      assert.ok(!on.includes(esc(G.numbers.open)), `${l}: closed → never « take a number »`);
      assert.equal((open.match(new RegExp(esc(G.numbers.open).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) ?? []).length, 2, `${l}: numbers open → the open sentence in both paths`);
      assert.ok(!open.includes(esc(G.numbers.closed)), `${l}: open → never « open soon »`);
      assert.ok(off.includes(esc(`${G.path2.s6Mic} ${G.numbers.closed}`)), `${l}: mic on → Path 2 step 6 = the voice + mic sentence, then the number sentence`);
      // C7 (VP 14/12): Path 1's mic step only with the mic test on; the <ol> renumbers (3 items, the number last).
      const path1 = (html: string) => /data-start-path="1"[\s\S]*?<\/ol>/.exec(html)?.[0] ?? "";
      const path1Items = (html: string) => (path1(html).match(/<li\b/g) ?? []).length;
      const micLabel = voxTestCardTitle(l);
      const micOff = render({ numbersOpen: false, sampleAgent: true, micTest: false });
      assert.ok(micOff.includes(esc(`${G.path2.s6} ${G.numbers.closed}`)) && !micOff.includes(esc(G.path2.s6Mic)), `${l}: mic off → Path 2 step 6 = the voice sentence alone (no mic clause), then the number sentence`);
      assert.equal(path1Items(on), 4, `${l}: mic on → Path 1 has its four steps`);
      assert.ok(path1(on).includes(esc(micLabel)), `${l}: mic on → the mic step`);
      assert.equal(path1Items(micOff), 3, `${l}: mic unset → three steps, no gap in the list`);
      assert.ok(path1(micOff) !== "" && !path1(micOff).includes(esc(micLabel)), `${l}: mic unset → the mic button's label is nowhere on Path 1`);
      assert.match(readFileSync(path.join(ROOT, "app/vox-site/[locale]/aide/demarrer/page.tsx"), "utf8"), /micTest=\{voxMicTestEnabled\(\)\}/, "the page reads the mic route's own reader");
      // Quoted UI labels = the UI's own strings.
      const ui = startUiLabels(l);
      const V = VOX_MESSAGES[l].Vox;
      assert.deepEqual(ui, {
        sampleLabel: V.account.agentChoice.demo,
        testLabel: V.account.wizard.test.run,
        micLabel: voxTestCardTitle(l),
        okLabel: V.testResult.ok.replace(/\.$/, ""),
      }, `${l}: the quoted labels are the UI's`);
      for (const v of Object.values(ui)) assert.ok(on.includes(esc(v)), `${l}: « ${v} » quoted`);
      // Facts: from the modules; a changed fact changes the text.
      const ports = new Intl.ListFormat(l === "en" ? "en-US" : "fr-FR", { type: "disjunction" }).format(voxHelpFacts.ports.map(String));
      for (const v of [ports, formatSeconds(l, voxHelpFacts.voiceBudgetMs), formatSeconds(l, voxHelpFacts.leadBudgetMs), voxHelpFacts.okStatus, voxHelpFacts.responseField, SAMPLE_SECRET_ENV]) {
        assert.ok(off.includes(esc(v)), `${l}: the fact ${v} shows`);
      }
      // The sample server's comment, word for word (VP's V10 fact-check; it moved here with the servers).
      const voice = formatSeconds(l, voxHelpFacts.voiceBudgetMs);
      const lead = formatSeconds(l, voxHelpFacts.leadBudgetMs);
      const comment = l === "fr" ? `en moins de ${voice} (${lead} si Tamara mène)` : `in under ${voice} (${lead} when Tamara leads)`;
      assert.ok(off.includes(esc(comment)), `${l}: the sample server's comment « ${comment} » on /aide/demarrer`);
      const mutated = { ...voxHelpFacts, ports: [9443], voiceBudgetMs: 3300, leadBudgetMs: 4200, responseField: "mock_field", okStatus: "2yy" };
      const changed = render({ numbersOpen: false, sampleAgent: false, facts: mutated });
      for (const v of ["9443", formatSeconds(l, 3300), formatSeconds(l, 4200), "mock_field", "2yy"]) {
        assert.ok(changed.includes(esc(v)) && !off.includes(esc(v)), `${l}: a changed fact shows: ${v}`);
      }
      // The copy types no fact.
      for (const v of flatValues(G)) {
        for (const fact of [voxHelpFacts.responseField, SAMPLE_SECRET_ENV, voxHelpFacts.okStatus, ...voxHelpFacts.ports.map(String)]) {
          assert.ok(!typesFact(v, fact), `${l}: the start copy types "${fact}": ${v}`);
        }
      }
      assert.deepEqual(copyFigureOffenders(l, flatValues(G)), [], `${l}: numbers in words`);
      // The three failure lines link to existing /aide outcome rows.
      const aide = wrap(l, h(HelpContent, { locale: l, supportEmail: null, supportUrl: null }));
      const ids = TEST_OUTCOMES.map((o) => helpOutcomeAnchor(testOutcomeId(o)));
      for (const id of ids) assert.ok(aide.includes(`<tr id="${id}"`), `${l}: /aide row ${id}`);
      for (const x of START_FAILURES) {
        const href = `${voxHref(l, "help")}#${helpOutcomeAnchor(x.outcome)}`;
        assert.ok(ids.includes(helpOutcomeAnchor(x.outcome)), `${l}: ${x.outcome} is a real outcome row`);
        assert.match(off, new RegExp(`<li[^>]*data-failure="${x.outcome}"[^>]*><a[^>]*href="${href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`), `${l}: « ${x.key} » links to ${href}`);
      }
      assert.ok(off.includes(`href="${voxHref(l, "help")}"`) && off.includes(`href="${voxHref(l, "help")}/${HELP_CONTRACT_SEGMENT}"`), `${l}: closing links (contract, OpenAPI)`);
      // The lede + eyebrows follow the constant (VP 13/12): one path while it is off, two once on.
      const LEDE_ONE = { fr: "Vous avez déjà un agent, ou vous voulez écrire le vôtre : branchez-le en six étapes.", en: "You already have an agent, or want to write your own: connect it in six steps." }[l];
      const LEDE_TWO = {
        fr: "Deux chemins. Vous voulez d'abord entendre la voix : prenez l'agent de démo. Vous avez déjà un agent : branchez-le.",
        en: "Two paths. To hear the voice first, take the demo agent. If you already have an agent, connect it.",
      }[l];
      const EYEBROW = { fr: { one: "Le chemin", first: "Premier chemin", second: "Second chemin" }, en: { one: "The path", first: "First path", second: "Second path" } }[l];
      assert.equal(startGuideLede(l, false), LEDE_ONE, `${l}: constant off → the one-path lede`);
      assert.equal(startGuideLede(l, true), LEDE_TWO, `${l}: constant on → the two-path lede`);
      assert.deepEqual([G.path2.labelOne, G.path1.label, G.path2.label], [EYEBROW.one, EYEBROW.first, EYEBROW.second], `${l}: the eyebrows' words`);
      assert.ok(off.includes(`>${esc(EYEBROW.one)}<`) && !off.includes(esc(EYEBROW.first)) && !off.includes(esc(EYEBROW.second)), `${l}: off → « ${EYEBROW.one} » only`);
      assert.ok(on.includes(`>${esc(EYEBROW.first)}<`) && on.includes(`>${esc(EYEBROW.second)}<`) && !on.includes(`>${esc(EYEBROW.one)}<`), `${l}: on → « ${EYEBROW.first} » + « ${EYEBROW.second} »`);
      assert.match(page, /lede=\{startGuideLede\(locale, sampleAgent\)\}/, "the page's lede reads the same constant");

      // Path 2: a real <ol> in the kit's numbered-steps style, six items, each with its visible numeral.
      const p2 = off.slice(off.indexOf('data-start-path="2"'), off.indexOf(`id="${START_SAMPLES_ID}"`));
      const ol = p2.match(/<ol class="vx-steps" data-start-steps="(?:true)?">([\s\S]*?)<\/ol>/)?.[1] ?? "";
      assert.ok(ol, `${l}: Path 2's steps are an <ol class="vx-steps"> (the home's « Trois étapes » style)`);
      const items = ol.split(/<li\b/).slice(1);
      assert.equal(items.length, 6, `${l}: six <li>`);
      items.forEach((it, i) => assert.match(it, new RegExp(`<span class="vx-steps__k" aria-hidden="true" data-step-k="(?:true)?">${i + 1}</span>`), `${l}: step ${i + 1} draws its numeral`));
      const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
      assert.match(css, /\.vx-steps__k \{[^}]*font-size: var\(--vx-text-numeral\)/, "the numeral style is the kit's (not hidden, display numeral)");
      // Step 4: the step, then its note as a separate element (no parenthesis inline).
      assert.ok(!G.path2.s4.includes("(") && !G.path2.s4Note.includes("("), `${l}: step 4 holds no parenthesis`);
      const s4 = esc(G.path2.s4.replace("{secretEnv}", SAMPLE_SECRET_ENV));
      assert.ok(items[3].includes(`<span data-step-text="true">${s4}</span><p class="vx-note" data-step-note="true">${esc(G.path2.s4Note)}</p>`), `${l}: step 4's note follows the step text, its own paragraph`);
      assert.equal((ol.match(/data-step-note/g) ?? []).length, 1, `${l}: one note (step 4's)`);

      // « Le test échoue ? »: only the first words are the link; the approved wording is kept byte for byte.
      const FIRST = { fr: { timeout: "Pas de réponse à temps", bad: "Réponse refusée", address: "Adresse refusée" }, en: { timeout: "No answer in time", bad: "Answer refused", address: "Address refused" } }[l];
      const APPROVED = {
        fr: {
          timeout: "Pas de réponse à temps : votre agent doit répondre dans le délai du contrat ({voice} ou {lead} selon le rôle).",
          bad: "Réponse refusée : renvoyez un statut {ok} et un JSON avec {field}, non vide.",
          address: "Adresse refusée : HTTPS, port {ports}, adresse publique.",
        },
        en: {
          timeout: "No answer in time: your agent must answer within the contract's limit ({voice} or {lead} depending on the role).",
          bad: "Answer refused: return a {ok} status and JSON with a non-empty {field}.",
          address: "Address refused: HTTPS, port {ports}, a public address.",
        },
      }[l];
      for (const x of START_FAILURES) {
        const key = x.key as keyof typeof FIRST;
        const msg = G.fail[key];
        assert.equal(msg.replace(/<\/?t>/g, ""), APPROVED[key], `${l}: « ${x.key} » keeps the approved words`);
        assert.ok(msg.startsWith(`<t>${FIRST[key]}</t>`), `${l}: « ${x.key} »: the tag wraps exactly the first words`);
        const href = `${voxHref(l, "help")}#${helpOutcomeAnchor(x.outcome)}`;
        const li = off.match(new RegExp(`<li[^>]*data-failure="${x.outcome}"[^>]*>([\\s\\S]*?)</li>`))?.[1] ?? "";
        const links = li.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
        assert.equal(links.length, 1, `${l}: « ${x.key} »: one link`);
        assert.equal(links[0].replace(/<[^>]+>/g, ""), esc(FIRST[key]), `${l}: « ${x.key} »: the link text = « ${FIRST[key]} »`);
        assert.ok(links[0].includes(`href="${href}"`), `${l}: « ${x.key} » → ${href}`);
        const rest = li.slice(li.indexOf(links[0]) + links[0].length);
        assert.ok(rest.length > 2 && !/<a\b/.test(rest), `${l}: « ${x.key} »: the rest is plain text`);
      }

      // The samples: both carry the marker and the first-launch line; /aide § 6 points to them.
      const w = startServerWords(l);
      for (const [name, text] of [["node", voxServerText(w, l)], ["python", voxServerPythonText(w)]] as const) {
        assert.ok(text.includes(V.help.server.marker), `${l} ${name}: the marker`);
        assert.ok(text.includes(V.help.server.provisionalComment), `${l} ${name}: the first-launch line`);
        assert.equal(text.split("\n").filter((x) => x.includes(V.help.server.marker)).length, 1, `${l} ${name}: ONE marked line`);
        assert.ok(text.split("\n").find((x) => x.includes(V.help.server.marker))!.includes(voxHelpFacts.responseField), `${l} ${name}: the marked line is the answer line`);
        assert.ok(text.includes(SAMPLE_SECRET_ENV) && text.includes(name === "node" ? voxHelpFacts.header.toLowerCase() : voxHelpFacts.header), `${l} ${name}: secret variable + header from the facts`);
        assert.ok(off.includes(`data-sample="${name}"`), `${l}: the ${name} sample is on the start page`);
      }
      assert.ok(off.includes(`id="${START_SAMPLES_ID}"`) && aide.includes(`href="${voxHref(l, "start")}#${START_SAMPLES_ID}"`), `${l}: /aide § 6 → the start page's samples`);
    }
  }
  console.log("  ✓ /aide/demarrer: Path 2 + failures now, Path 1 behind the constant, lede + eyebrows per constant, Path 2 a numbered <ol> + step 4's note, first-words links, numbers closed / open (fr, en), UI labels, facts, row links, sample markers");
}

main().then(
  () => console.log("vox-infotip: all checks passed"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

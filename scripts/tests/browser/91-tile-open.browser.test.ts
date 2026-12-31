// A TILE OPENS WITH ITS HEADING UNDER THE HEADER (09/12 "off-heading open").
//
// he × 1280 (sections 2 and 3) is the NAMED PASS `rtl-desktop`
// (scripts/lib/browser-passes.mjs, VP 15/12): the default run skips it with
// one line per section naming the pass (he 390 stays in the default run);
// `--pass rtl-desktop` runs it, after the presence controls (section 1 and
// the normal-motion plant), so the pass proves its own sensors.
// On /{l}/dashboard/my-agent. The opened panel is identified by ITS OWN id
// (data-tile-panel="<tile id>", the same id as its tile's data-tile), never
// by "the first element matching a class" (suite 90 read the #live-test div
// that way); every read asserts the panel it measured is the open tile's.
// The sticky header is found by its computed style (position: sticky).
//
// 0. MAIN'S behaviour is measured on a MAIN build, outside this suite (the
//    slot's driver runs a label-based measurement against origin/main; main
//    has no data-tile attributes).
// 1. PRESENCE CONTROLS (fr 390): the open's sensor sees (a) the two-writer
//    open re-created → red, (b) a planted late jump → red, (c) a planted
//    1-frame twitch on an open already in place → red.
// 2. THE FIX, fr + he × 390 + 1280, reduced motion (the harness default):
//    every tile opened 2× from 2 different open tiles (real clicks); after
//    EVERY open the heading's top is in [header, header + 24] from the FIRST
//    frame after the click (instant), the same place every time, the title
//    fully visible (the 5 previous tiles start from one that is NOT already
//    open: a click on the open tile closes it); a click on the ALREADY-OPEN
//    tile closes it (main's toggle, kept: its own case); one 500 ms frame
//    trace; an open whose heading is already in place does NOT move the page
//    (scrollY unchanged); COLD LOADS: 2 fresh navigations to ?tile=<x> per
//    tile at 390, ONE at 1280 (trimmed 10/12 to make room for section 4
//    under the 300 s ceiling: 390 keeps the repeat), settled, the heading
//    in the band and the title visible.
//    2, not 5 (trimmed 10/12 for the gate's time): with the fix (#631) every
//    open and every cold load landed at the SAME place in the last three full
//    runs (tile-run9, tile-run11, the #631 full run: 3 runs × 4 combos × 6
//    tiles × (5 opens + 5 cold loads) = 720 reads, all 9 px under the header);
//    2 keeps "the same place every time" a comparison, from 2 different open
//    tiles, on all 4 combos.
//    ONE WRITE, NOTHING LISTENING (the page's scroll writes and the reveal's
//    listeners instrumented before the app): a warm open makes exactly ONE
//    scroll write (the reveal) and leaves no reveal listener attached;
//    presence controls (fr 390): a planted extra writer and a planted leaked
//    listener are each seen RED. Cold loads log their layout shifts (sources)
//    and writes. After the presence controls, every failure is RECORDED
//    (locale / width / iteration / previous tile + a review capture) and the
//    suite fails once at the end with the full list. Each section prints
//    "timing: <section> <s>".
//    LATE SHRINK (#693, fr + he × 390, Chromium): a cold ?tile= load whose
//    layout above the heading is still LATE_SHRINK_PX taller when the reveal
//    measures (planted, LATE_SHRINK) and shrinks one frame after its write:
//    the sightings' tiles (business, persona, notifs, voice) land in the band
//    (the link open's hold re-aims). PRESENCE (he 390, fail-fast): the same
//    shrink after a CLICK open (one write, nothing after it: the pre-fix
//    behaviour) leaves the heading above the header (the issue's -40.6 px).
//    Each corrected load: the correction instant (reduced motion, nothing
//    animating) and the diagnostics naming the planted element. THE USER WINS
//    (he 390): a wheel, a touch, a scroll key, a bare page scroll (scrollbar
//    drag) during the hold → no write after it; control: no action → one.
//    DIAGNOSTICS (HOLD_DIAG, test-side only): every cold load the hold
//    corrects prints "hold corrected (#693 diagnostics) …" naming the element.
// 3. NORMAL MOTION (fr/he × 390 / 1280): animated; AT MOST ONE page scroll
//    write after 300 ms, and that write IS the landing (on the final scrollY
//    within 0.5 px, nothing after it; VP 10/12: cadence-independent); the
//    landing write by the 400 ms ceiling (scripts/tests/browser/settle-verdict.ts);
//    the heading in the band after the fade. Presence: the old animation's
//    ending re-planted on TIMERS (two visible scrollTo writes at 450 / 600 ms,
//    past the window at any load; settle-verdict.ts oldEndingPlant) → RED.
// 4. THE GRID HOLDS STILL (10/12 finding: its top moved 29 → 49 px after
//    mount). Cause: the grid's hint switched from idle to active after mount
//    on a ?tile= link and wrapped to one more 20 px line; the hint now reads
//    the link from the first (server) render. The tile grid's DOCUMENT top
//    (getBoundingClientRect().top + scrollY, so the reveal's scroll does not
//    count) is sampled every frame from the first frame it exists (first
//    paint) until it and the hint's text held still for 1 s (cap 3 s from
//    the document's start), then once settled: every read within 1 px of
//    the first. NO EXTRA LOAD for the branch (trimmed 10/12 for the 300 s
//    ceiling): read on loads section 2 already makes, fr + he × 390 on the
//    combo's first plain load and the first ?tile=persona cold load, plus ONE
//    1280 control (fr ?tile=persona). Presence (fr 390, fail-fast, on section
//    1's signed-in context, one load): a 20 px margin planted on the grid
//    after mount (a late insert of the same height) → RED.
//    MAIN FIRST (section 0, only with --main-base-url: a second app built
//    from origin/main on the run's database): fr 390 ?tile=persona on main
//    must show the 20 px shift ("main: Δ N px"; else "the cause is
//    elsewhere", fail-fast); the branch's read prints "branch: Δ N px".
//    "timing: tile-open · grid holds still …" = the time of all its checks.
// 4b. THE VOICE MODULE MOUNTS WITHOUT LAYOUT SHIFT (Q3, VP item 9, a CLS-style check): on the first cold load of
//    ?tile=voice of every combo (no extra load), MODULE_SAMPLER reads [data-voice-module]'s height on every frame
//    from the first frame it exists until it held still MODULE_STILL_MS (cap MODULE_CAP_MS from the document's
//    start), then once more settled; nobody touches the page meanwhile (no user action), so every read must be within
//    1 px of the first-paint one. Presence (fr 390, fail-fast, one load): a 24 px element planted INSIDE the module
//    500 ms after it first exists (a late-growing element) → RED.
// 7. --captures ONLY (VP 15/12, #697): the reception voice cards (name on the lead line, gender
//    under it, no tone word) fr / en / he × 390 / 1280, collapsed and expanded; the connectors
//    list's red line under an UNREACHABLE connector, per role (lead / voice), fr × 390 / 1280 +
//    en 390, each ASSERTED (the role's sentence visible, the other role's absent). The state is
//    set by SQL on the throwaway DB and put back (voiceCardCaptures / connectorUnreachableCaptures).
// 9. LIVE STATES (the fake-transport pass ONLY: run-browser-suites.mjs --voice-fake, BROWSER_VOICE_FAKE_BASE_URL):
//    on the fake app the suite runs THIS section alone, reception's voice tile (/<l>/dashboard/my-agent?tile=voice),
//    fr + he × 1280 + 390: the mic card's asking / « Tamara parle » + remaining time / ended × {stopped, limit,
//    remote, lost metered} / « Micro bloqué » + the Chrome help, asserted; --captures:
//    live-<state>-reception-<width>[-he].png (./voice-live-fake.ts). Without a fake app: one « skipped » line.
// 5. --captures ONLY (never in the default run, no extra navigation there):
//    the voice labels (reception, admin, outbound), fr / en / he × 390 /
//    1280 + he 390 close-ups, read-only, for the VP's review: on a main build
//    = before, on this branch = after (receptionVoiceCaptures, end of file).
import {
  ACCOUNTS,
  BASE,
  ENGINE,
  accountEmail,
  assert,
  capture,
  captureForReview as reviewCapture,
  saveButton,
  saveDock,
  locale,
  networkQuiet,
  newSession,
  ok,
  psql,
  runSuite,
  signIn,
  until,
  waitUntil,
  type Locale,
  type Width,
} from "./helpers";
import { headedChromeUa, liveStates, voiceFakeBase, voiceFakeSkipLine } from "./voice-live-fake";
import { mkdirSync, readFileSync } from "node:fs";
import { failuresForBrowser } from "../../../lib/voice/voice-slugs";
import { SAMPLE_AGENT_URL } from "../../../lib/sample-agent";
import { catalogueIdFor, engineVoices } from "../../../lib/voice/catalogue";
import { effectiveEngineVoiceName } from "../../../lib/voice/choice";
import { DEFAULT_VOICE } from "../../../lib/voice/contract";
import { voiceSlug } from "../../../lib/voice/voice-label";
import { RECOMMENDED_VOICE_IDS } from "../../../lib/voice/stored-defaults";
import { VOICE_SAMPLE_VERSION } from "../../../lib/voice/samples";
import { VOICE_FIELD_SENTENCES } from "../../../components/voice-module/field-sentences";
import { VOICE_MODULE_MESSAGES } from "../../../components/voice-module/messages";
import { TEST_CARD_MESSAGES } from "../../../components/voice-module/test-messages";
import path from "node:path";

import type { BrowserContext, Locator, Page } from "playwright-core";

import { FailureList } from "./failure-list";
import { FIT_HEADROOM, FitReport, fitCheck, fitLine } from "./width-fit";
import { LANDING_CEILING_MS, OLD_ENDING_LATE_MS, OLD_ENDING_STEP_PX, SMOOTH_MS, settleVerdict } from "./settle-verdict";
import { isRtlDesktop, movedSkipLine, runsDefault, tileOpenComboRuns, tileOpenPresenceRuns, tileOpenWritePresenceAt } from "../../lib/browser-passes.mjs";

const LOCALES: Locale[] = ["fr", "he"];
/** The combos of this run's passes (scripts/lib/browser-passes.mjs): he 1280 is `rtl-desktop`. */
const comboRuns = (l: Locale, w: Width) => tileOpenComboRuns(l, w);
/** The presence controls run with the default run AND with the pass alone (it proves its own sensors). */
const PRESENCE_RUNS = tileOpenPresenceRuns();
/** The one-write / leaked-listener presence controls: fr 390 in the default run; he 1280 when the pass runs without it. */
const writePresenceHere = (l: Locale, w: Width) => tileOpenWritePresenceAt(l, w);
/** --engine webkit: the presence controls, the hold checks and the cold loads only. */
const WEBKIT = ENGINE === "webkit";
const WIDTHS: Width[] = [390, 1280];
// The tenant's tiles on "Mon agent" (config/sections.ts; "prompt" is admin-only).
const TILES = ["voice", "persona", "business", "tools", "channels", "notifs"] as const;
/** Opens per tile (each from a different open tile) and cold loads per tile, on every combo. */
const OPENS = 2;
const BAND = 24;
/** A second app built from origin/main on the run's database (runner --main-base-url), or "". */
const MAIN_BASE = (process.env.BROWSER_MAIN_BASE_URL ?? "").replace(/\/$/, "");
/** The grid-hold reads (section 4) on section 2's loads: "<locale> <width> <query>". */
const GRID_HOLD_READS = new Set(["fr 390 ", "fr 390 ?tile=persona", "he 390 ", "he 390 ?tile=persona", "fr 1280 ?tile=persona"]);
/** Cold loads per tile: the repeat at 390 only (trimmed 10/12, section 4's room). */
const coldLoadsAt = (w: Width) => (w === 1280 ? 1 : OPENS);
/** The time spent in section 4's checks, wherever they run. */
let gridMs = 0;
/** The grid sampler stops once the grid's top and the hint's text held still this long... */
const GRID_STILL_MS = 1000;
/** ...or at this cap (ms from the document's start). */
const GRID_CAP_MS = 3000;

type Frame = { t: number; top: number; y: number };
type OpenRead = {
  /** From the FIRST animation frame after the click: ms since the click, the heading's top, scrollY. */
  frames: Frame[];
  /** The tile the recorder measured (the clicked tile's id) and the panel it found by that id. */
  want: string | null;
  panel: string | null;
  open: string | null;
  header: number;
  titleTop: number;
  titleBottom: number;
  vh: number;
  yBefore: number;
  /** Cold loads only: what moved the page before the first read (printed with a failure). */
  cold?: ColdTrace;
};
/**
 * A cold load's scroll history: the previous document's scrollY when it was left (what a browser restores on a
 * same-URL navigation, which Chromium treats as a reload), this load's navigation type and scroll restoration mode,
 * the page's own scroll writes, and every scroll EVENT (a scroll no page code wrote, e.g. the browser's restoration
 * or a focus() scrolling into view, shows here and not in `writes`).
 */
type ColdTrace = { prevY: number | null; prevUrl: string; nav: string; restoration: string; writes: string[]; scrolls: string[] };

/**
 * Installed in every document: a click on a tile (capture phase, so its reads
 * start on the first frame after the click, before any later writer) records,
 * per frame, the heading of the panel whose data-tile-panel is THAT tile's id.
 * Stops when the last two of >= 4 reads agree, or after traceMs when set.
 */
const RECORDER = `(() => {
  const s = (globalThis.__tileOpen = { frames: [], done: true, traceMs: 0, want: null, yBefore: 0, t0: 0 });
  const heading = (id) => document.querySelector('[data-tile-panel="' + id + '"] [data-tile-heading]');
  // ONE frame reader: the per-frame recorder and the settled read after the fade (__tileFrame) both use it.
  const frame = (id, t0) => {
    const h = heading(id);
    return { t: Math.round(performance.now() - t0), top: h ? Math.round(h.getBoundingClientRect().top * 10) / 10 : NaN, y: Math.round(scrollY) };
  };
  globalThis.__tileFrame = () => frame(s.want, s.t0);
  globalThis.__tileRecord = (id) => {
    s.frames = []; s.done = false; s.want = id; s.yBefore = Math.round(scrollY);
    const t0 = performance.now();
    s.t0 = t0;
    const step = () => {
      s.frames.push(frame(id, t0));
      const n = s.frames.length, elapsed = performance.now() - t0;
      const stop = s.traceMs > 0 ? elapsed >= s.traceMs : n >= 4 && s.frames[n - 1].top === s.frames[n - 2].top && s.frames[n - 1].y === s.frames[n - 2].y;
      if (stop || elapsed > 5000) { s.done = true; return; }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  document.addEventListener("click", (e) => {
    const t = e.target && e.target.closest && e.target.closest("[data-tile]");
    if (t) globalThis.__tileRecord(t.getAttribute("data-tile"));
  }, true);
})();`;

/**
 * Installed in every document, BEFORE the app: counts the page's scroll
 * WRITES (window.scrollTo / scrollBy, Element scrollTo / scrollBy /
 * scrollIntoView, the scrollTop setter), the live capture listeners on
 * window for the reveal's intent events (added / removed), and the layout
 * shifts (PerformanceObserver "layout-shift", with their sources), each with
 * performance.now(). Playwright's own scrolling (CDP) is not a page write.
 */
const INSTRUMENT = `(() => {
  const now = () => performance.now();
  const writes = (globalThis.__writes = []);
  const wrap = (obj, name, kind) => {
    const orig = obj[name];
    if (typeof orig !== "function") return;
    // after: scrollY right after the call (an instant write is already there; a smooth one is not).
    obj[name] = function (...a) { const o = a[0]; const w = { t: now(), kind, y: Math.round(scrollY), top: o && typeof o === "object" ? o.top : typeof o === "number" ? a[1] : undefined, behavior: o && typeof o === "object" ? o.behavior : undefined }; writes.push(w); const r = orig.apply(this, a); w.after = Math.round(scrollY); return r; };
  };
  wrap(window, "scrollTo", "window.scrollTo");
  wrap(window, "scroll", "window.scroll");
  wrap(window, "scrollBy", "window.scrollBy");
  wrap(Element.prototype, "scrollTo", "Element.scrollTo");
  wrap(Element.prototype, "scrollBy", "Element.scrollBy");
  wrap(Element.prototype, "scrollIntoView", "Element.scrollIntoView");
  const st = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
  if (st && st.set) Object.defineProperty(Element.prototype, "scrollTop", { ...st, set(v) { writes.push({ t: now(), kind: "scrollTop=" }); st.set.call(this, v); } });
  const INTENT = new Set(["wheel", "touchstart", "touchmove", "pointerdown", "keydown", "focusin"]);
  const ids = new WeakMap(); let n = 0;
  const id = (f) => { if (!ids.has(f)) ids.set(f, ++n); return ids.get(f); };
  // The REVEAL's listeners: one function registered (capture) for ALL six
  // intent types (other code's click-outside handlers register one or two).
  const byFn = new Map();
  const cap = (o) => o === true || (o && typeof o === "object" && o.capture === true);
  const add = window.addEventListener, rem = window.removeEventListener;
  window.addEventListener = function (type, fn, o) {
    if (INTENT.has(type) && cap(o) && fn) {
      const k = id(fn);
      const e = byFn.get(k) || { types: new Set(), at: now(), full: false };
      e.types.add(type);
      if (e.types.size === INTENT.size) e.full = true;
      byFn.set(k, e);
    }
    return add.call(this, type, fn, o);
  };
  window.removeEventListener = function (type, fn, o) {
    if (INTENT.has(type) && cap(o) && fn) {
      const e = byFn.get(id(fn));
      if (e) { e.types.delete(type); if (!e.types.size) byFn.delete(id(fn)); }
    }
    return rem.call(this, type, fn, o);
  };
  // The reveal listeners (types still attached) registered since t.
  globalThis.__listenersSince = (t) => [...byFn.values()].filter((e) => e.full && e.at >= t).reduce((n, e) => n + e.types.size, 0);
  // Every scroll EVENT for the document's first 3 s (cold-load diagnostics: a scroll with no write above is the
  // browser's own, e.g. scroll restoration, or a focus() bringing an element into view). Passive, not an intent type.
  const scrolls = (globalThis.__scrolls = []);
  add.call(window, "scroll", () => { if (now() < 3000 && scrolls.length < 60) scrolls.push({ t: Math.round(now()), y: Math.round(scrollY), focus: document.activeElement && document.activeElement !== document.body ? name(document.activeElement) : "" }); }, { passive: true });
  globalThis.__wheelSeen = 0;
  add.call(window, "wheel", () => { globalThis.__wheelSeen++; }, { capture: true, passive: true });
  const shifts = (globalThis.__shifts = []);
  const name = (el) => !el ? "?" : el.tagName ? el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.getAttribute && el.getAttribute("data-tile-panel") ? "[panel " + el.getAttribute("data-tile-panel") + "]" : "") + (el.className && typeof el.className === "string" ? "." + el.className.split(/\s+/).slice(0, 2).join(".").replaceAll("@", "(at)") : "") : "#text";
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) shifts.push({ t: Math.round(e.startTime), value: Math.round(e.value * 10000) / 10000, y: Math.round(scrollY), sources: (e.sources || []).slice(0, 3).map((s) => name(s.node) + " " + Math.round(s.previousRect.top) + "→" + Math.round(s.currentRect.top) + " h" + Math.round(s.previousRect.height) + "→" + Math.round(s.currentRect.height)) });
    }).observe({ type: "layout-shift", buffered: true });
  } catch {}
})();`;

/**
 * Installed in every document: the tile grid's DOCUMENT top on every
 * animation frame, from the first frame the grid exists (its first paint)
 * until the top (within 1 px) and the hint's text (the heading block just
 * above the grid) have not changed for GRID_STILL_MS, or GRID_CAP_MS after
 * the document started; then __gridDone. The grid = the tiles' parent (each
 * tile, data-tile, is a direct child of the grid div).
 */
const GRID_SAMPLER = `(() => {
  const s = (globalThis.__gridTops = []);
  globalThis.__gridDone = false;
  const t0 = performance.now();
  let lastTop = NaN, lastHint = null, still = NaN;
  const step = () => {
    const now = performance.now();
    const g = document.querySelector("[data-tile]")?.parentElement;
    if (g) {
      const top = Math.round((g.getBoundingClientRect().top + scrollY) * 10) / 10;
      const hint = g.previousElementSibling ? g.previousElementSibling.textContent : "";
      s.push({ t: Math.round(now - t0), top });
      if (!(Math.abs(top - lastTop) <= 1) || hint !== lastHint) { still = now; lastTop = top; lastHint = hint; }
    }
    if ((g && now - still >= ${GRID_STILL_MS}) || now - t0 >= ${GRID_CAP_MS}) { globalThis.__gridDone = true; return; }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
})();`;

/** #693: the late shrink planted above the page's content (he 390's measured 111 px). */
const LATE_SHRINK_PX = 111;
/** #693: the tiles whose panels Chromium's scroll anchoring does not (fully) protect: the sightings' tiles. */
const LATE_SHRINK_TILES = ["business", "persona", "notifs", "voice"] as const;
/**
 * Installed in every document (#693, "a cold load's layout still settling"): while
 * localStorage "plant693" is set, the content under the sticky header starts
 * LATE_SHRINK_PX taller (padding-top, from the document's start, before the app) and
 * shrinks back on the first animation frame after the page's first window.scrollTo
 * (the reveal's write): the layout above the heading changes AFTER the reveal
 * measured it, which is what the sightings' own writes show (1465 where the settled
 * page needs 1354). __plant693 = "applied" / "removed" (the step proves the plant
 * took effect). A click open can arm it with __plant693Arm() (the presence control).
 */
const LATE_SHRINK = `(() => {
  const css = "header[data-sticky-header] + div{padding-top:${LATE_SHRINK_PX}px !important}";
  // A constructed sheet: adoptable at document start, before <head> exists, and the parser keeps it.
  let st = null;
  const arm = () => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    st = { remove: () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== sheet); } };
    globalThis.__plant693 = "applied";
  };
  globalThis.__plant693Arm = arm;
  // "1": the shrink one frame after the reveal's write; "manual": the shrink when the test calls __plant693Release().
  let mode = null;
  try { mode = localStorage.getItem("plant693"); } catch {}
  if (mode === "1" || mode === "manual") arm();
  globalThis.__plant693Release = () => { if (st) { st.remove(); st = null; globalThis.__plant693 = "removed"; } };
  const o = window.scrollTo;
  window.scrollTo = function (...a) {
    const r = o.apply(this, a);
    if (st && mode === "manual") globalThis.__plant693 = "wrote";
    else if (st) { const s = st; st = null; requestAnimationFrame(() => { s.remove(); globalThis.__plant693 = "removed"; }); }
    return r;
  };
})();`;

/**
 * #693 DIAGNOSTICS (test-side only, never in the product: scripts/tests/tile-reveal-scroll-writers.test.ts
 * checks the product sources carry none of it). Installed in every ?tile= document (a cold link load): at the
 * page's first window.scrollTo (the reveal's write) it snapshots every element above the opened heading (the
 * panel's own content excluded): its height, or, for an element that CONTAINS the heading, its part above the
 * heading (a padding / margin change inside it). At every later window.scrollTo (the hold's correction) it
 * diffs and records the DEEPEST element with the largest change: __holdDiag = ["<selector> Δ <px> …"]. The
 * cold-load read prints ONE line per load the hold corrected, so the next natural sighting names its cause.
 */
const HOLD_DIAG = `(() => {
  if (!/[?&]tile=/.test(location.search)) return;
  globalThis.__holdDiag = [];
  const label = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\\s+/).slice(0, 3).join(".").replaceAll("@", "(at)") : ""); // a class with an at sign, joined by dots, reads as an e-mail to the public-log scan
  const depth = (el) => { let d = 0; for (let n = el; n; n = n.parentElement) d++; return d; };
  const take = () => {
    const heading = document.querySelector("[data-tile-panel] [data-tile-heading]");
    if (!heading || !document.body) return null;
    const headingTop = heading.getBoundingClientRect().top + scrollY;
    const m = new Map();
    for (const el of document.body.querySelectorAll("*")) {
      if (el.closest("[data-tile-panel]")) continue;
      const r = el.getBoundingClientRect();
      const top = r.top + scrollY;
      if (top >= headingTop) continue;
      const contains = el.contains(heading);
      m.set(el, { contains, v: contains ? headingTop - top : r.height, top });
    }
    return m;
  };
  let snap = null;
  const o = window.scrollTo;
  window.scrollTo = function (...a) {
    try {
      if (!snap) snap = take();
      else {
        const heading = document.querySelector("[data-tile-panel] [data-tile-heading]");
        const headingTop = heading ? heading.getBoundingClientRect().top + scrollY : NaN;
        const changes = [];
        for (const [el, s] of snap) {
          if (!el.isConnected) { if (s.v > 0.5) changes.push({ el, d: -s.v, s, gone: true }); continue; }
          const r = el.getBoundingClientRect();
          const v = s.contains ? headingTop - (r.top + scrollY) : r.height;
          if (Math.abs(v - s.v) > 0.5) changes.push({ el, d: v - s.v, s, gone: false });
        }
        if (!changes.length) globalThis.__holdDiag.push("no element above the heading changed (a move without a resize)");
        else {
          const max = Math.max(...changes.map((c) => Math.abs(c.d)));
          const c = changes.filter((x) => Math.abs(x.d) >= max - 1).sort((x, y) => depth(y.el) - depth(x.el))[0];
          globalThis.__holdDiag.push(label(c.el) + (c.gone ? " (removed)" : "") + " Δ " + Math.round(c.d) + " px (" + (c.s.contains ? "its part above the heading" : "its height") + ", doc top " + Math.round(c.s.top) + ")");
        }
        snap = take();
      }
    } catch (e) { globalThis.__holdDiag.push("diagnostics failed: " + e); }
    return o.apply(this, a);
  };
})();`;

/** 4b: the module sampler stops once its height held still this long, or at the cap (ms from the document's start). */
const MODULE_STILL_MS = 1000;
const MODULE_CAP_MS = 4000;
/** 4b: the voice module's height on every frame from its first one (Q3, VP item 9: no shift after first paint). */
const MODULE_SAMPLER = `(() => {
  const s = (globalThis.__vmHeights = []);
  globalThis.__vmDone = false;
  const t0 = performance.now();
  let last = NaN, still = NaN;
  const step = () => {
    const now = performance.now();
    const m = document.querySelector("[data-voice-module]");
    if (m) {
      const h = Math.round(m.getBoundingClientRect().height * 10) / 10;
      s.push({ t: Math.round(now - t0), h });
      if (!(Math.abs(h - last) <= 1)) { still = now; last = h; }
    }
    if ((m && now - still >= ${MODULE_STILL_MS}) || now - t0 >= ${MODULE_CAP_MS}) { globalThis.__vmDone = true; return; }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
})();`;

type ModuleHold = { problem: string | null; line: string };
/** 4b: the current document's module heights (MODULE_SAMPLER) + a settled read; problem null = all within 1 px of the first. */
async function moduleHoldRead(page: Page, what: string): Promise<ModuleHold> {
  await until(`${what}: the module sampler to stop`, page.waitForFunction(() => (globalThis as unknown as { __vmDone?: boolean }).__vmDone === true, undefined, { timeout: MODULE_CAP_MS + 10_000 }));
  await networkQuiet(page, `${what}: settled`, 300);
  const r = await page.evaluate(() => ({
    samples: ((globalThis as unknown as { __vmHeights?: { t: number; h: number }[] }).__vmHeights ?? []).slice(),
    settled: Math.round((document.querySelector("[data-voice-module]")?.getBoundingClientRect().height ?? Number.NaN) * 10) / 10,
  }));
  const first = r.samples[0];
  if (!first) return { problem: "the voice module was never sampled", line: "no samples" };
  const reads = [...r.samples, { t: Number.NaN, h: r.settled }];
  const worst = reads.reduce((a, b) => (Math.abs(b.h - first.h) > Math.abs(a.h - first.h) ? b : a), first);
  const delta = Math.round(Math.abs(worst.h - first.h) * 10) / 10;
  const line = `first paint ${first.h} px (at ${first.t} ms) → settled ${r.settled} px; largest Δ ${delta} px${Number.isFinite(worst.t) ? ` at ${worst.t} ms` : " (the settled read)"} over ${r.samples.length} frames`;
  if (!Number.isFinite(r.settled)) return { problem: "no module at the settled read", line };
  return { problem: delta > 1 ? `the voice module's height changed ${delta} px after its first paint (no user action)` : null, line };
}

type Write = { t: number; kind: string; y?: number; top?: number; behavior?: string; after?: number };
/** The page's scroll writes since `t` (performance.now()), and its intent listeners added since `t` still attached. */
const writesSince = (page: Page, t: number) => page.evaluate((since) => ((globalThis as unknown as { __writes: Write[] }).__writes ?? []).filter((w) => w.t >= since), t);
const listenersSince = (page: Page, t: number) => page.evaluate((since) => (globalThis as unknown as { __listenersSince: (t: number) => number }).__listenersSince(since), t);
const pageNow = (page: Page) => page.evaluate(() => performance.now());

/** The geometry around the panel of tile `id` (found by its own id). */
function geometry(page: Page, id: string) {
  return page.evaluate((want) => {
    const headerEl = [...document.querySelectorAll("header")].find((h) => getComputedStyle(h).position === "sticky");
    const panel = document.querySelector(`[data-tile-panel="${want}"]`);
    const title = panel?.querySelector("[data-tile-heading] h3")?.getBoundingClientRect();
    return {
      panel: panel?.getAttribute("data-tile-panel") ?? null,
      open: document.querySelector('[data-tile][aria-pressed="true"]')?.getAttribute("data-tile") ?? null,
      header: headerEl ? Math.round(headerEl.getBoundingClientRect().bottom * 10) / 10 : Number.NaN,
      titleTop: title ? title.top : Number.NaN,
      titleBottom: title ? title.bottom : Number.NaN,
      vh: window.innerHeight,
    };
  }, id);
}

/** The recorder's reads of the last open, once it stopped. */
async function readOpen(page: Page, what: string): Promise<OpenRead> {
  await until(`${what}: the open's frame recorder to stop`, page.waitForFunction(() => (globalThis as unknown as { __tileOpen?: { done: boolean } }).__tileOpen?.done === true, undefined, { timeout: 10_000 }));
  const rec = await page.evaluate(() => {
    const s = (globalThis as unknown as { __tileOpen: { frames: Frame[]; want: string | null; yBefore: number } }).__tileOpen;
    return { frames: s.frames.slice(), want: s.want, yBefore: s.yBefore };
  });
  return { ...rec, ...(await geometry(page, rec.want ?? "")) };
}

const lastTop = (r: OpenRead) => r.frames[r.frames.length - 1]?.top ?? Number.NaN;
const titleVisible = (r: OpenRead) => r.titleTop >= r.header - 0.5 && r.titleBottom <= r.vh + 0.5;

/** The sensor is ON the opened panel: the panel it measured carries the open tile's id. */
function sensorProblem(r: OpenRead, want: string): string | null {
  if (r.want !== want) return `the recorder measured ${r.want}, not ${want}`;
  if (r.open !== want) return `the open tile is ${r.open}, not ${want}`;
  if (r.panel !== want) return `no panel with data-tile-panel="${want}" (found ${r.panel})`;
  return null;
}

/** The verdict on one open under reduced motion: null = right, else why. */
function openProblem(r: OpenRead, want: string): string | null {
  const s = sensorProblem(r, want);
  if (s) return s;
  const last = lastTop(r);
  if (!Number.isFinite(r.header)) return "no sticky header found";
  if (!r.frames.every((f) => Number.isFinite(f.top))) return `the panel's heading is missing on some frame`;
  if (r.frames.some((f) => Math.abs(f.top - last) > 1)) return `the heading moves after the first frame: ${r.frames.map((f) => f.top).join(" → ")}`;
  if (last < r.header - 0.5) return `the heading's top ${last}px is above the header's bottom ${r.header}px`;
  if (last > r.header + BAND) return `the heading's top ${last}px is more than ${BAND}px below the header's bottom ${r.header}px`;
  if (!titleVisible(r)) return `the title is not fully on screen (${r.titleTop}..${r.titleBottom}, header ${r.header}, viewport ${r.vh})`;
  return null;
}

const tile = (page: Page, id: string) => page.locator(`[data-tile="${id}"]`);
const fmt = (n: number) => (Number.isFinite(n) ? String(Math.round(n)) : "–");

/** The open tile's id (aria-pressed), or null. */
const openTileId = (page: Page) => page.evaluate(() => document.querySelector('[data-tile][aria-pressed="true"]')?.getAttribute("data-tile") ?? null);

/**
 * A capture for review: like capture() (only with a captures folder, never
 * committed) but it NEVER fails the suite; a failed capture prints one line.
 */
async function captureForReview(page: Page, name: string): Promise<void> {
  try {
    await capture(page, name);
  } catch (e) {
    console.log(`capture missing: ${name}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
  }
}

/**
 * FAIL-FAST step (the presence controls: a blind sensor stops the run): a
 * failure is rethrown NAMED (`ctx`) after a review capture.
 */
async function named<T>(page: Page, ctx: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    await captureForReview(page, `fail-${ctx.replace(/[^a-z0-9]+/gi, "-")}`);
    throw new Error(`${ctx}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Every check after the presence controls: a failure is RECORDED (named, captured) and the suite continues. */
const failures = new FailureList();
/** The width check's offenders, every tile of every 390 combo: ONE failure at the end lists them all. */
const fitReport = new FitReport();
async function step(page: Page, ctx: string, fn: () => Promise<void>): Promise<boolean> {
  try {
    await fn();
    return true;
  } catch (e) {
    await captureForReview(page, `fail-${ctx.replace(/[^a-z0-9]+/gi, "-")}`);
    failures.record(ctx, e);
    return false;
  }
}

/**
 * A real click that OPENS a tile (Playwright brings it into view first, as a
 * user scrolls to it). A tile already open is refused here, by name: a click
 * on it CLOSES it (the toggle, main's behaviour), its own case below.
 */
async function clickOpen(page: Page, id: string, ctx = ""): Promise<void> {
  const before = await openTileId(page);
  if (before === id) throw new Error(`${ctx ? `${ctx}: ` : ""}${id} is ALREADY the open tile: a click would close it (test sequence error)`);
  await tile(page, id).click();
  await until(`${ctx ? `${ctx}: ` : ""}the ${id} tile to be the open one (previous: ${before ?? "none"})`, page.locator(`[data-tile="${id}"][aria-pressed="true"]`).waitFor());
}

async function myAgentReady(page: Page, l: Locale, what: string, query = "", base = BASE()): Promise<void> {
  await page.goto(`${base}/${l}/dashboard/my-agent${query}`);
  for (const id of TILES) await until(`${what}: the ${id} tile`, tile(page, id).waitFor());
  await networkQuiet(page, `${what}: the page's first loads`);
}

/** A signed-in session with the open recorder installed in every document. */
async function session(l: Locale, w: Width, account: number, motion: "reduce" | "no-preference" = "reduce"): Promise<{ context: BrowserContext; page: Page }> {
  const s = await newSession(l, w);
  await s.context.addInitScript(INSTRUMENT);
  await s.context.addInitScript(HOLD_DIAG);
  await s.context.addInitScript(LATE_SHRINK);
  await s.context.addInitScript(RECORDER);
  await s.context.addInitScript(GRID_SAMPLER);
  await s.context.addInitScript(MODULE_SAMPLER);
  if (motion !== "reduce") await s.page.emulateMedia({ reducedMotion: motion });
  await signIn(s.page, l, account);
  return s;
}

/** "timing: <section> <s>" lines: the gate's browser step is measured per section. */
let mark = Date.now();
function timing(section: string): void {
  const now = Date.now();
  console.log(`timing: ${section} ${((now - mark) / 1000).toFixed(1)}s`);
  mark = now;
}

void runSuite(async () => {
  mark = Date.now();
  // ── 9. The fake-transport pass: the live states, alone ─────────────────
  const fake = voiceFakeBase();
  if (fake) {
    const userAgent = await headedChromeUa();
    for (const [l, w] of [["fr", 1280], ["fr", 390], ["he", 1280], ["he", 390]] as const) {
      await liveStates({
        site: "reception",
        l,
        w,
        userAgent,
        card: '[data-tile-panel="voice"] [data-voice-module] [data-vm-test]',
        signIn: (page) => signIn(page, l, ACCOUNTS["tile-open"][0], undefined, fake),
        open: async (page) => {
          await until(`fake app: ${l} ${w} the voice tile`, page.goto(`${fake}/${l}/dashboard/my-agent?tile=voice`, { waitUntil: "load" }));
          await until(`fake app: ${l} ${w} the mic card`, page.locator('[data-tile-panel="voice"] [data-voice-module] [data-vm-test-button]').waitFor());
        },
      });
      timing(`tile-open · 9. live states ${l} ${w} (fake transport)`);
    }
    console.log("skipped: tile-open · sections 0–8: the fake-transport pass runs only its live states (the default run runs them)");
    return;
  }
  console.log(voiceFakeSkipLine("tile-open"));
  // ── 0. MAIN FIRST (section 4's cause, on main's own build) ─────────────
  if (MAIN_BASE && runsDefault()) {
    const t = Date.now();
    const { context, page } = await newSession("fr", 390);
    await context.addInitScript(GRID_SAMPLER);
    await signIn(page, "fr", ACCOUNTS["tile-open"][0], undefined, MAIN_BASE);
    await named(page, "fr 390 · main ?tile=persona: the 20 px shift", async () => {
      const v = await gridHold(page, "fr", "?tile=persona", MAIN_BASE);
      console.log(`main: Δ ${v.delta} px (fr 390 ?tile=persona on ${MAIN_BASE}: ${v.line})`);
      assert.ok(v.delta >= 19 && v.delta <= 21, `the cause is elsewhere: main's grid moved ${v.delta} px, not the 20 px of the 10/12 finding (${v.line})`);
    });
    await context.close();
    gridMs += Date.now() - t;
    timing("tile-open · 0. main: the grid's shift");
  } else {
    console.log(MAIN_BASE ? "main: not measured (a named pass alone: section 0 belongs to the default run)" : "main: not measured (no --main-base-url): this run does not prove the cause on main");
  }

  // ── 1. Presence controls (fr 390) ──────────────────────────────────────
  if (PRESENCE_RUNS) {
    const { context, page } = await session("fr", 390, ACCOUNTS["tile-open"][0]);
    await myAgentReady(page, "fr", "presence");

    // Control: today's open passes the sensor here (else the plants prove nothing).
    await clickOpen(page, "persona");
    const base = await readOpen(page, "presence base");
    assert.equal(openProblem(base, "persona"), null, `presence base: the persona open must pass before the plants: ${openProblem(base, "persona")} ${JSON.stringify(base)}`);

    // (a) The two-writer open re-created: the grid scrolled to the top a frame after the click.
    await page.evaluate(() => {
      document.addEventListener(
        "click",
        (e) => {
          if (!(e.target as Element | null)?.closest?.("[data-tile]")) return;
          requestAnimationFrame(() => document.querySelector("[data-tile]")?.closest("section")?.scrollIntoView({ block: "start" }));
        },
        true,
      );
    });
    await clickOpen(page, "voice");
    const a = await readOpen(page, "presence (a)");
    const whyA = openProblem(a, "voice");
    assert.ok(whyA, `presence (a): the re-created two-writer open must be RED, the sensor saw it pass: ${JSON.stringify(a)}`);
    ok(`presence (a): the two-writer open re-created in-page is seen RED (${whyA})`);

    // (b) A late writer: the page scrolled 200 px two frames after the click.
    await myAgentReady(page, "fr", "presence (b)");
    await page.evaluate(() => {
      document.addEventListener(
        "click",
        (e) => {
          if (!(e.target as Element | null)?.closest?.("[data-tile]")) return;
          requestAnimationFrame(() => requestAnimationFrame(() => window.scrollBy({ top: 200, behavior: "instant" })));
        },
        true,
      );
    });
    await clickOpen(page, "tools");
    const b = await readOpen(page, "presence (b)");
    const whyB = openProblem(b, "tools");
    assert.ok(whyB, `presence (b): a late 200 px jump must be RED, the sensor saw it pass: ${JSON.stringify(b)}`);
    ok(`presence (b): a planted late jump is seen RED (${whyB})`);

    // (c) The no-twitch sensor: an in-place open with a planted 30 px twitch.
    await myAgentReady(page, "fr", "presence (c)");
    await clickOpen(page, "persona");
    await readOpen(page, "presence (c) persona");
    await page.evaluate(() => {
      document.addEventListener(
        "click",
        (e) => {
          if (!(e.target as Element | null)?.closest?.("[data-tile]")) return;
          requestAnimationFrame(() => window.scrollBy({ top: 30, behavior: "instant" }));
        },
        true,
      );
    });
    const twitch = await inPlaceOpen(page, "voice");
    assert.ok(inPlaceProblem(twitch, "voice"), `presence (c): a planted 30 px twitch on an in-place open must be RED: ${JSON.stringify(twitch)}`);
    ok(`presence (c): a planted twitch on an in-place open is seen RED (${inPlaceProblem(twitch, "voice")})`);

    // (d) Section 4's grid sensor: a late +4 px move of the grid (a
    // margin planted on the grid 500 ms after it first exists, i.e. after
    // hydration; React never touches a style it does not own), on a NEW page
    // of this signed-in context (the plant stays on that page only) → RED.
    const t = Date.now();
    const planted = await context.newPage();
    await named(planted, "fr 390 · presence (d): a late move of the grid (+4 px net)", async () => {
      await planted.addInitScript(() => {
        const wait = () => {
          const g = document.querySelector<HTMLElement>("[data-tile]")?.parentElement;
          if (!g) {
            requestAnimationFrame(wait);
            return;
          }
          // marginTop 20px collapses with the 16 px `mb-4` of the heading block above,
          // so the grid moves +4 px net: the sensor must catch even that (Δ > 1 px).
          setTimeout(() => (g.style.marginTop = "20px"), 500);
        };
        requestAnimationFrame(wait);
      });
      const v = await gridHold(planted, "fr", "?tile=persona");
      assert.ok(v.problem, `PRESENCE: a late +4 px move of the grid must make the grid check RED; it passed: ${v.line}`);
      ok(`presence (d): a late +4 px move of the grid (margin 20 px collapsing with the 16 px above) is seen RED (${v.problem}; ${v.line})`);
    });
    gridMs += Date.now() - t;

    // (e) 4b's module sensor (Q3): a 24 px element planted inside the voice module 500 ms after it first exists → RED.
    const growing = await context.newPage();
    await named(growing, "fr 390 · presence (e): a late-growing element in the voice module", async () => {
      await growing.addInitScript(() => {
        const wait = () => {
          const m = document.querySelector("[data-voice-module]");
          if (!m) {
            requestAnimationFrame(wait);
            return;
          }
          setTimeout(() => {
            const x = document.createElement("div");
            x.style.height = "24px";
            m.appendChild(x);
          }, 500);
        };
        requestAnimationFrame(wait);
      });
      await growing.goto(`${BASE()}/fr/dashboard/my-agent?tile=voice`);
      const v = await moduleHoldRead(growing, "presence (e)");
      assert.ok(v.problem, `PRESENCE: a late 24 px element in the module must be RED; it passed: ${v.line}`);
      ok(`presence (e): a late-growing element in the voice module is seen RED (${v.problem}; ${v.line})`);
    });
    await context.close();
    timing("tile-open · 1. presence controls (fr 390)");
  }

  // ── 2. The fix, reduced motion ─────────────────────────────────────────
  for (const [i, l] of LOCALES.entries()) {
    for (const w of WIDTHS) {
      if (!comboRuns(l, w)) {
        if (isRtlDesktop(l, w)) console.log(movedSkipLine("rtl-desktop", `tile-open · 2. ${l} ${w} (opens, toggle, trace, in-place, one write, cold loads)`));
        continue;
      }
      const { context, page } = await session(l, w, ACCOUNTS["tile-open"][i]);
      await myAgentReady(page, l, `${l} ${w}`);
      await step(page, `${l} ${w} · the page direction`, async () => {
        const dir = await page.evaluate(() => getComputedStyle(document.documentElement).direction);
        assert.equal(dir, l === "he" ? "rtl" : "ltr");
      });
      if (GRID_HOLD_READS.has(`${l} ${w} `)) await gridHoldStep(page, l, w, "");

      // WebKit pass (--engine webkit): only the hold checks and the cold loads.
      if (!WEBKIT) {
      const landings = new Map<string, number[]>();
      let opens = 0;
      const before = failures.count;
      for (const target of TILES) {
        // OPENS DIFFERENT previous tiles; the order STARTS from a tile that is not
        // the one left open (the 09/12 run's red: voice, left open by its own
        // round, was clicked first in persona's round and closed).
        const current = await openTileId(page);
        const others = TILES.filter((t) => t !== target).sort((a, b) => Number(a === current) - Number(b === current));
        for (let k = 0; k < OPENS; k++) {
          const from = others[k % others.length];
          for (const id of [from, target]) {
            const prev = await openTileId(page);
            const ctx = `${l} ${w} · ${target} open ${k + 1}/${OPENS} · ${id === target ? "target" : "previous"} ${id} · open before: ${prev ?? "none"}`;
            await step(page, ctx, async () => {
              await clickOpen(page, id);
              const r = await readOpen(page, ctx);
              const why = openProblem(r, id);
              assert.equal(why, null, `${why} ${JSON.stringify(r)}`);
              opens++;
              if (id === target) landings.set(target, [...(landings.get(target) ?? []), lastTop(r) - r.header]);
            });
          }
        }
        await step(page, `${l} ${w} · ${target}: the ${OPENS} opens land at the same place`, async () => {
          const ls = landings.get(target) ?? [];
          assert.ok(ls.length === OPENS && Math.max(...ls) - Math.min(...ls) <= 1, `${ls.length} landings: ${ls.join(", ")} px under the header`);
        });
      }
      timing(`tile-open · 2. ${l} ${w} · opens (${TILES.length} tiles × ${OPENS})`);
      if (failures.count === before) ok(`${l} ${w}: ${opens} opens (each tile ${OPENS}× from ${OPENS} different open tiles): heading in [0, ${BAND}] px under the header from the first frame, same place every time; ${[...landings].map(([t, ls]) => `${t} ${fmt(ls[0])}`).join(", ")}`);

      // Its own case: a click on the ALREADY-OPEN tile closes it (main's
      // toggle, config-form.tsx onClick, kept): no panel left, nothing revealed.
      await step(page, `${l} ${w} · click the already-open tile`, async () => {
        const open = await openTileId(page);
        assert.ok(open, "a tile is open before the toggle");
        await tile(page, open as string).click();
        await until(`the ${open} tile to close`, page.locator(`[data-tile="${open}"][aria-pressed="false"]`).waitFor());
        const left = await page.evaluate(() => document.querySelectorAll("[data-tile-panel]").length);
        assert.equal(left, 0, `no panel after closing ${open}`);
        ok(`${l} ${w}: a click on the already-open tile (${open}) closes it: aria-pressed false, no panel (main's toggle, kept)`);
      });

      // One tile traced frame by frame for ~500 ms after the click.
      await step(page, `${l} ${w} · persona 500 ms trace (previous voice)`, async () => {
        await clickOpen(page, "voice");
        await readOpen(page, "voice before the trace");
        await setTrace(page, 500);
        await clickOpen(page, "persona");
        const trace = await readOpen(page, "persona trace");
        await setTrace(page, 0);
        assert.equal(openProblem(trace, "persona"), null, `${openProblem(trace, "persona")} ${JSON.stringify(trace)}`);
        assert.ok(trace.frames.length >= 10, `the trace read ${trace.frames.length} frames in 500 ms`);
        ok(`${l} ${w}: persona traced over ${trace.frames.length} frames (~500 ms): top ${trace.frames[0].top} on every frame from the first (header ${trace.header})`);
      });
      await captureForReview(page, `tile-open-${l}-${w}-persona`);

      // An open whose heading is already in place: the page does not move.
      await step(page, `${l} ${w} · in-place open tools (previous persona)`, async () => {
        const still = await inPlaceOpen(page, "tools");
        assert.equal(inPlaceProblem(still, "tools"), null, `${inPlaceProblem(still, "tools")} ${JSON.stringify(still)}`);
        ok(`${l} ${w}: an open already in place (persona → tools, heading at ${fmt(lastTop(still) - still.header)} px) keeps scrollY ${still.yBefore} on all ${still.frames.length} frames`);
      });

      } // end of the Chromium-only click checks

      // ONE WRITE, NOTHING LISTENING: a warm open (reduced motion) makes
      // exactly ONE page scroll write (the reveal), and after it ends none of
      // the reveal's listeners is attached.
      if (writePresenceHere(l, w)) {
        await named(page, `${l} ${w} · PRESENCE: a planted extra writer after the reveal`, async () => {
          await page.evaluate(() => {
            const plant = (e: Event) => {
              if (!(e.target as Element | null)?.closest?.("[data-tile]")) return;
              window.removeEventListener("click", plant, true);
              requestAnimationFrame(() => requestAnimationFrame(() => window.scrollBy({ top: 1, behavior: "instant" })));
            };
            window.addEventListener("click", plant, true);
          });
          const v = await oneWriteVerdict(page, "voice");
          assert.ok(v.problem, `PRESENCE: an extra writer must make the one-write verdict RED; it passed: ${v.detail}`);
          ok(`${l} ${w}: presence: a planted extra writer is seen RED (${v.problem})`);
          await page.evaluate(() => window.scrollBy({ top: -1, behavior: "instant" }));
        });
      }
      await step(page, `${l} ${w} · warm open: one write, nothing listening`, async () => {
        const id = (await openTileId(page)) === "persona" ? "voice" : "persona";
        const v = await oneWriteVerdict(page, id);
        assert.equal(v.problem, null, `${v.problem} ${v.detail}`);
        ok(`${l} ${w}: a warm open (${id}) makes exactly ONE scroll write (the reveal) and leaves NO reveal listener attached ${v.detail}`);
      });
      // PRESENCE for the narrowed listener count (fr 390, fail-fast): a planted
      // "hold" that registers like the reveal (one function, capture, all six
      // intent types) and LEAVES its listener attached after a wheel must be
      // counted (> 0), and nothing once it is removed.
      if (writePresenceHere(l, w)) {
        await named(page, `${l} ${w} · PRESENCE: a planted hold leaving its listener attached`, async () => {
          const t0 = await pageNow(page);
          await page.evaluate(() => {
            const leak = () => {};
            (globalThis as unknown as { __leak: () => void }).__leak = leak;
            for (const ev of ["wheel", "touchstart", "touchmove", "pointerdown", "keydown", "focusin"]) window.addEventListener(ev, leak, { capture: true, passive: true });
          });
          await page.mouse.wheel(0, -40);
          const leaked = await listenersSince(page, t0);
          assert.ok(leaked > 0, `PRESENCE: a planted listener left attached must be counted; counted ${leaked}`);
          await page.evaluate(() => {
            const leak = (globalThis as unknown as { __leak: () => void }).__leak;
            for (const ev of ["wheel", "touchstart", "touchmove", "pointerdown", "keydown", "focusin"]) window.removeEventListener(ev, leak, true);
          });
          assert.equal(await listenersSince(page, t0), 0, "removed → counted 0");
          ok(`${l} ${w}: presence: a planted hold leaving its listener attached is counted (${leaked} listener types) → RED; removed → 0`);
        });
      }

      // COLD LOADS: a FRESH navigation to ?tile=<x> (e-mails, alerts and
      // onboarding links land there; main fails it 100 % at 1280, 918 px):
      // OPENS per tile, the page still mounting; settled, the heading in the band
      // and the title fully visible.
      timing(`tile-open · 2. ${l} ${w} · toggle, trace, in-place, one write`);
      const cold = new Map<string, number[]>();
      const coldLog: string[] = [];
      const coldBefore = failures.count;
      const coldN = coldLoadsAt(w);
      for (const id of TILES) {
        for (let k = 0; k < coldN; k++) {
          await step(page, `${l} ${w} · cold load ?tile=${id} ${k + 1}/${coldN}`, async () => {
            const r = await coldLoad(page, l, id);
            assert.equal(openProblem(r, id), null, `${openProblem(r, id)} ${JSON.stringify({ ...r, frames: r.frames.slice(-3) })}`);
            cold.set(id, [...(cold.get(id) ?? []), lastTop(r) - r.header]);
            // The layout shifts of this load and the page's writes (reveal + hold corrections).
            const log = await page.evaluate(() => ({
              writes: ((globalThis as unknown as { __writes: Write[] }).__writes ?? []).map((x) => `${Math.round(x.t)}:${x.kind}`),
              // Any window.scrollTo after the first (the reveal), in px: expected none.
              corrections: ((globalThis as unknown as { __writes: Write[] }).__writes ?? [])
                .filter((x) => x.kind === "window.scrollTo")
                .slice(1)
                .map((x) => (typeof x.top === "number" && typeof x.y === "number" ? Math.round(x.top - x.y) : 0)),
              shifts: (globalThis as unknown as { __shifts: { t: number; value: number; y: number; sources: string[] }[] }).__shifts ?? [],
            }));
            coldLog.push(`  ${l} ${w} ${id} #${k + 1}: final ${fmt(lastTop(r) - r.header)} px, title ${titleVisible(r) ? "visible" : "NOT visible"}; nav ${r.cold?.nav} (left ${r.cold?.prevUrl} at y${r.cold?.prevY}); scroll events [${r.cold?.scrolls.join(" ") ?? ""}]; extra writes after the reveal ${log.corrections.length}${log.corrections.length ? ` (${log.corrections.join(", ")} px)` : ""}; writes ${log.writes.length} [${log.writes.join(" ")}]; shifts ${log.shifts.length}${log.shifts.length ? ": " + log.shifts.map((x) => `${x.t}ms v${x.value} y${x.y} {${x.sources.join("; ")}}`).join(" | ") : ""}`);
          });
          // The Linux-font width check on this same load (390 only, the first cold load of each tile; no extra navigation).
          if (w === 390 && k === 0) await step(page, `${l} ${w} · width fit ?tile=${id}`, async () => void (await fitReport.page(page, `${l} 390 ?tile=${id}`)));
          // The voice module at 1280 in the voice tile, on this same load (no extra navigation).
          // 4b (Q3): the module mounted without a layout shift, on this same load (every combo).
          if (id === "voice" && k === 0)
            await step(page, `${l} ${w} · the voice module mounts without layout shift`, async () => {
              const v = await moduleHoldRead(page, `${l} ${w} module hold`);
              assert.equal(v.problem, null, `${v.problem} ${v.line}`);
              ok(`${l} ${w}: the voice module holds its height from its first paint: ${v.line}`);
            });
          if (w === 1280 && id === "voice" && k === 0) {
            await moduleFitStep(page, l);
            await testCardBesideStep(page, l);
          }
          // Section 4 on this same load (no extra navigation).
          if (id === "persona" && k === 0 && GRID_HOLD_READS.has(`${l} ${w} ?tile=persona`)) await gridHoldStep(page, l, w, "?tile=persona");
        }
      }
      console.log(`cold loads ${l} ${w}: the page's scroll writes (ms:kind; window.scrollTo = the reveal; scrollTop= = the live-test transcript's own box) and the layout shifts (Chromium anchoring did not absorb what shows here):\n${coldLog.join("\n")}`);
      timing(`tile-open · 2. ${l} ${w} · cold loads (${TILES.length} tiles × ${coldN})`);
      if (failures.count === coldBefore) ok(`${l} ${w}: ${TILES.length * coldN} cold loads (?tile=, page.goto each, ${coldN} per tile): heading in [0, ${BAND}] px, title visible, settled; ${[...cold].map(([t, ls]) => `${t} ${ls.map(fmt).join("/")}`).join(", ")}`);
      if (w === 390 && !WEBKIT) await lateShrinkChecks(page, l, w);
      await context.close();
    }
  }

  // ── 3. Normal motion: animated; at most ONE page scroll write after
  //    300 ms and it is the landing (ceiling 400 ms); the heading in the band
  //    after the fade (WAITED for, bounded by FADE_WAIT_MS, then read once more). PRESENCE first
  //    (fr 1280): the OLD animation's ending re-planted (two timed scrollTo writes past 300 ms) → the
  //    settle verdict must be RED; an endless animation planted on the panel → the fade check RED.
  const MOTION_RUNS: [Locale, Width, boolean][] = WEBKIT ? [] : [["fr", 1280, true], ...LOCALES.flatMap((x) => WIDTHS.map((y): [Locale, Width, boolean] => [x, y, false]))];
  for (const [l, w, plantOld] of MOTION_RUNS) {
    // The plant (a presence control) runs whenever a sensor it proves runs.
    if (plantOld ? !PRESENCE_RUNS : !comboRuns(l, w)) {
      if (!plantOld && isRtlDesktop(l, w)) console.log(movedSkipLine("rtl-desktop", `tile-open · 3. ${l} ${w} normal motion`));
      continue;
    }
    const { context, page } = await session(l, w, ACCOUNTS["tile-open"][l === "he" ? 1 : 0], "no-preference");
    await myAgentReady(page, l, `${l} ${w} normal motion${plantOld ? " (old animation planted)" : ""}`);
    if (plantOld) {
      // The old ending re-planted (settle-verdict.ts oldEndingPlant), on TIMERS, not frames: under load
      // frame-paced steps bunched inside the window or landed after the read, and the control passed.
      // The sensor's window is SMOOTH_MS (300 ms after the click). Two real, visible window.scrollTo
      // writes: at OLD_ENDING_LATE_MS[0] = SMOOTH_MS + 150 (450 ms) the page moved OLD_ENDING_STEP_PX
      // (24 px) off the app's landing, at OLD_ENDING_LATE_MS[1] = SMOOTH_MS + 300 (600 ms) back on it
      // (the old late landing). A timer never fires EARLY, so both land past the window at any load;
      // the judge waits for both before it reads the writes.
      await page.evaluate(
        ([late, step]) => {
          const g = globalThis as unknown as { __oldEndingDone?: boolean };
          g.__oldEndingDone = false;
          const plant = (e: Event) => {
            if (!(e.target as Element | null)?.closest?.("[data-tile]")) return;
            window.removeEventListener("click", plant, true);
            let landY = 0;
            setTimeout(() => {
              landY = scrollY;
              window.scrollTo({ top: landY - step, behavior: "instant" });
            }, late[0]);
            setTimeout(() => {
              window.scrollTo({ top: landY, behavior: "instant" });
              g.__oldEndingDone = true;
            }, late[1]);
          };
          window.addEventListener("click", plant, true);
        },
        [OLD_ENDING_LATE_MS, OLD_ENDING_STEP_PX] as const,
      );
    }
    // The plant: the trace runs past its last write (+ 200 ms), so the final frame reads the page after it.
    await setTrace(page, plantOld ? OLD_ENDING_LATE_MS[1] + 200 : 700);
    const what = `${l} ${w} normal motion${plantOld ? " (old animation planted)" : ""}`;
    const judge = async () => {
      const since = await pageNow(page);
      await clickOpen(page, "business");
      const r = await readOpen(page, "normal motion business");
      if (plantOld) await until(`${what}: the planted old ending's two late writes`, page.waitForFunction(() => (globalThis as unknown as { __oldEndingDone?: boolean }).__oldEndingDone === true, undefined, { timeout: 10_000 }));
      const sp = sensorProblem(r, "business");
      assert.equal(sp, null, sp ?? "");
      // The trace's length is fixed (ms after the click); on a slow runner the fade starts late and is still
      // running at its last frame (main 16/12, CI run 49932797392). So: WAIT for the panel's own fade to end
      // (bounded), then read the heading ONCE more through the recorder's own frame reader, as the trace's
      // final frame: the settle verdict judges the page AFTER the fade, at any runner speed.
      const fade = await fadeSettled(page, "business");
      r.frames.push(await settledFrame(page));
      // The page's scroll writes since the click, in ms since the click (the
      // recorder's t0), each with the scrollY it writes.
      const clickT0 = await page.evaluate(() => (globalThis as unknown as { __tileOpen: { t0: number } }).__tileOpen.t0);
      const writes = (await writesSince(page, since)).flatMap((x) => {
        const base = { t: Math.round(x.t - clickT0), kind: x.kind };
        if (x.kind === "window.scrollTo" || x.kind === "window.scroll") return [{ ...base, to: typeof x.top === "number" ? x.top : Number.NaN }];
        if (x.kind === "window.scrollBy") return [{ ...base, to: typeof x.top === "number" && typeof x.y === "number" ? x.y + x.top : Number.NaN }];
        if (x.kind === "Element.scrollIntoView") return [{ ...base, to: Number.NaN }];
        return []; // an inner box's own scroll (the live-test transcript's scrollTop) does not scroll the page
      });
      const v = settleVerdict(r.frames, r.header, writes);
      if (plantOld) {
        assert.ok(v.problem, `PRESENCE: the old animation's late steps must make the settle verdict RED; it passed: ${v.line}`);
        // The late-write sensor itself saw them (not only the heading's band): both planted writes past SMOOTH_MS.
        assert.ok(v.after >= 2, `PRESENCE: the settle verdict must count the plant's two writes after ${SMOOTH_MS} ms; it counted ${v.after}: ${v.line}`);
        ok(`presence: ${what}: the settle verdict is RED (${v.problem.split(" (")[0]})`);
        // PRESENCE for the bounded wait: an animation on the panel that never ends (planted, infinite) is
        // still running after the wait's bound → the fade check is RED (the wait never hides it).
        await page.evaluate(() => { document.querySelector('[data-tile-panel="business"]')?.animate([{ opacity: 1 }, { opacity: 0.99 }], { duration: 1000, iterations: Infinity, id: "planted-endless" }); });
        const stuck = await fadeSettled(page, "business");
        await page.evaluate(() => document.querySelector('[data-tile-panel="business"]')?.getAnimations().filter((x) => x.id === "planted-endless").forEach((x) => x.cancel()));
        const stuckWhy = fadeProblem(stuck);
        assert.ok(stuckWhy && stuck.waited >= FADE_WAIT_MS - 50, `PRESENCE: an endless animation on the panel must keep the fade check RED after the ${FADE_WAIT_MS} ms wait; read ${JSON.stringify(stuck)}`);
        ok(`presence: ${what}: a planted endless animation on the panel is RED after the bounded wait (${stuckWhy})`);
      } else {
        // The heading is judged AFTER the panel's 600 ms fade-up: none running after the bounded wait.
        const fadeWhy = fadeProblem(fade);
        assert.equal(fadeWhy, null, fadeWhy ?? "");
        assert.equal(v.problem, null, v.problem ?? "");
        ok(`${what}: animated over ${v.distinct} positions; ${v.after} write(s) after ${SMOOTH_MS} ms, the landing write at ${v.landing} ms on the final scrollY (the write before at ${v.preLanding} ms; ≤ ${LANDING_CEILING_MS} ceiling), heading ${fmt(v.final - r.header)} px under the header after the fade (no animation running)`);
      }
    };
    // The re-planted old animation is a presence control: fail-fast.
    if (plantOld) await named(page, `${what} · business (previous none)`, judge);
    else await step(page, `${what} · business (previous none)`, judge);
    await context.close();
    timing(`tile-open · 3. ${what}`);
  }

  console.log(`timing: tile-open · grid holds still (section 4, all its checks) ${(gridMs / 1000).toFixed(1)}s`);

  // ── 4b. The live test's « unavailable » line at 320, fr + en + he ────
  await liveTestUnavailableLine();
  timing("tile-open · 4b. the live test's unavailable line at 320");

  // ── 5. --captures only: TODAY's reception voice labels, for review ────
  if (process.env.BROWSER_CAPTURES_DIR && !WEBKIT) {
    // Reception's per-card « Écouter » in every capture: mock samples planted for the missing keys only, removed after.
    const planted = plantReceptionSamples();
    try {
    await receptionVoiceViewportCaptures();
    timing("tile-open · 5a. reception voice viewport, the dock vs the mic (--captures only)");
    await receptionVoiceCaptures();
    timing("tile-open · 5. reception voice captures (--captures only)");
    // ── 6. --captures only: the #666 slug proof (reception + outbound), with writes ──
    await voiceSlugProof();
    timing("tile-open · 6. #666 voice slug proof (--captures only)");
    await adminSampleFailureCapture();
    timing("tile-open · 6b. #666 admin sample-failure line (--captures only)");
    // ── 7. --captures only: the voice cards without tone words, the connectors' unreachable line per role ──
    await voiceCardCaptures();
    timing("tile-open · 7. reception voice cards (--captures only)");
    await connectorUnreachableCaptures();
    timing("tile-open · 7b. reception connector unreachable line per role (--captures only)");
    // ── 8. --captures only: the sample agent's address row, note and saved marker ──
    await sampleAddressCaptures();
    timing("tile-open · 8. reception sample address (--captures only)");
    // ── 9. --captures only: Q2 (VP 17/12), each shot ASSERTED ──
    await q2ReceptionCaptures();
    timing("tile-open · 9. Q2 reception captures (--captures only)");
    } finally {
      removeReceptionSamples(planted);
    }
  }

  console.log(fitReport.timingLine("tile-open"));
  if (fitReport.lines.length) failures.record("width fit at 390", new Error(fitReport.message()));
  // The ONE final verdict: every recorded failure, listed.
  failures.throwIfAny();
});

/** The page's own state of the #693 plant ("applied" / "removed" / undefined). */
const plantState = (page: Page) => page.evaluate(() => (globalThis as unknown as { __plant693?: string }).__plant693 ?? "none");
const setPlant = (page: Page, on: boolean | "manual") => page.evaluate((v) => (v ? localStorage.setItem("plant693", v === "manual" ? "manual" : "1") : localStorage.removeItem("plant693")), on);
const windowWrites = async (page: Page, since = 0) => (await writesSince(page, since)).filter((x) => x.kind === "window.scrollTo");

/** The user's actions during a link open's hold (#693 condition 2): each must stop it for good. */
type HoldAction = { name: string; act: (page: Page) => Promise<void>; seen: (page: Page) => Promise<string | null> };
const HOLD_ACTIONS: HoldAction[] = [
  {
    // A real wheel whose default (the scroll) a later, non-passive listener cancels: the wheel EVENT reaches
    // the page and nothing scrolls, so only the intent listener can stop the hold (not the "page scrolled" path).
    name: "a wheel (its scroll cancelled)",
    act: async (page) => {
      await page.evaluate(() => document.addEventListener("wheel", (e) => e.preventDefault(), { capture: true, passive: false }));
      await page.mouse.move(195, 500);
      await page.mouse.wheel(0, 40);
    },
    seen: async (page) => ((await page.evaluate(() => (globalThis as unknown as { __wheelSeen: number }).__wheelSeen)) > 0 ? null : "no wheel event reached the page"),
  },
  {
    // A real touch (CDP Input.dispatchTouchEvent: touchstart, then touchend; no move, nothing scrolls).
    name: "a touch (touchstart)",
    act: async (page) => {
      await page.evaluate(() => window.addEventListener("touchstart", () => ((globalThis as unknown as { __touchSeen: number }).__touchSeen = 1), { capture: true, passive: true }));
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 195, y: 500 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
    },
    seen: async (page) => ((await page.evaluate(() => (globalThis as unknown as { __touchSeen?: number }).__touchSeen ?? 0)) > 0 ? null : "no touchstart reached the page"),
  },
  {
    // A real PageDown whose default (the scroll) a later listener cancels: only the key itself can stop the hold.
    name: "a keyboard scroll key (PageDown, its scroll cancelled)",
    act: async (page) => {
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur?.();
        document.addEventListener("keydown", (e) => { (globalThis as unknown as { __keySeen: string }).__keySeen = e.key; e.preventDefault(); }, { capture: true });
      });
      await page.keyboard.press("PageDown");
    },
    seen: async (page) => ((await page.evaluate(() => (globalThis as unknown as { __keySeen?: string }).__keySeen)) === "PageDown" ? null : "no PageDown reached the page"),
  },
  {
    // A scrollbar drag fires no wheel / key / touch / pointer event on the page: the page just scrolls. The hold
    // must read it as a scroll its layout did not cause and stop (holdStep: scrolled, layout unmoved).
    name: "a scrollbar drag (a page scroll with no input event)",
    act: async (page) => {
      await page.evaluate(() => {
        (globalThis as unknown as { __noInput: number }).__noInput = 0;
        for (const ev of ["wheel", "touchstart", "touchmove", "pointerdown", "keydown", "focusin"]) window.addEventListener(ev, () => (globalThis as unknown as { __noInput: number }).__noInput++, { capture: true, passive: true });
        document.documentElement.scrollTop += 40;
      });
    },
    seen: async (page) => ((await page.evaluate(() => (globalThis as unknown as { __noInput: number }).__noInput)) === 0 ? null : "an input event fired: not a bare scroll"),
  },
];

/**
 * One cold ?tile=business load with the shrink held back (plant "manual"): as soon as the reveal wrote,
 * `action` (or nothing, the control), then the shrink; returns the window.scrollTo writes after the action
 * and the settled heading. The hold is alive at the action's time iff the control (no action) corrects.
 */
async function holdActionRun(page: Page, l: Locale, action: HoldAction | null): Promise<{ writes: Write[]; top: number; header: number; seen: string | null }> {
  await page.goto(`${BASE()}/${l}/dashboard/my-agent?tile=business`);
  await until("the reveal's write (manual plant)", page.waitForFunction(() => (globalThis as unknown as { __plant693?: string }).__plant693 === "wrote", undefined, { polling: "raf" }));
  const t0 = await pageNow(page);
  if (action) await action.act(page);
  const seen = action ? await action.seen(page) : null;
  await page.evaluate(() => (globalThis as unknown as { __plant693Release: () => void }).__plant693Release());
  // The hold's step runs on the next frame; four frames leave it room to correct (or not).
  await page.evaluate(() => new Promise((res) => { let n = 0; const f = () => (++n >= 4 ? res(null) : requestAnimationFrame(f)); requestAnimationFrame(f); }));
  const writes = await windowWrites(page, t0);
  const g = await geometry(page, "business");
  const top = (await page.evaluate(() => { const h = document.querySelector('[data-tile-panel="business"] [data-tile-heading]'); return h ? Math.round(h.getBoundingClientRect().top * 10) / 10 : Number.NaN; }));
  return { writes, top, header: g.header, seen };
}

/**
 * #693 (17/12), a cold ?tile= load whose layout is still settling: the content above the heading
 * LATE_SHRINK_PX taller when the reveal measures, back one frame after its write (LATE_SHRINK).
 * PRESENCE (he 390, fail-fast): the same shrink after a CLICK open, the single write and nothing after
 * it (the pre-fix behaviour of every open), leaves the heading above the header → RED (else the plant
 * or the sensor proves nothing). THE FIX: each sighting's tile as a cold load with the plant, its
 * heading in the band, settled; the plant applied then removed on each load (it took effect).
 */
async function lateShrinkChecks(page: Page, l: Locale, w: Width): Promise<void> {
  if (l === "he") {
    await named(page, `${l} ${w} · PRESENCE: a late ${LATE_SHRINK_PX} px shrink after a click open (single write, no hold)`, async () => {
      await myAgentReady(page, l, `${l} ${w} late-shrink presence`);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.evaluate(() => (globalThis as unknown as { __plant693Arm: () => void }).__plant693Arm());
      await clickOpen(page, "business");
      const r = await readOpen(page, "late-shrink presence");
      await until("the presence plant's removal", page.waitForFunction(() => (globalThis as unknown as { __plant693?: string }).__plant693 === "removed"));
      assert.equal(sensorProblem(r, "business"), null, `the sensor is on the opened panel: ${sensorProblem(r, "business")}`);
      // The settled heading, two frames after the plant's removal (its frame + one).
      await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
      const g = await geometry(page, "business");
      const top = (await page.evaluate(() => (globalThis as unknown as { __tileFrame: () => Frame }).__tileFrame())).top;
      assert.ok(top < g.header - 0.5, `PRESENCE: the late shrink after a click open must leave the heading above the header (${g.header}px); it is at ${top}px`);
      ok(`${l} ${w}: presence: a late ${LATE_SHRINK_PX} px shrink after a click open (single write, nothing after it) → RED: the heading's top ${top}px is above the header's bottom ${g.header}px`);
    });
  }
  await setPlant(page, true);
  const lines: string[] = [];
  const before = failures.count;
  for (const id of LATE_SHRINK_TILES) {
    await step(page, `${l} ${w} · late shrink: cold load ?tile=${id}`, async () => {
      const r = await coldLoad(page, l, id);
      const plant = await plantState(page);
      assert.equal(plant, "removed", `the plant must be applied then removed after the reveal's write (state: ${plant})`);
      assert.equal(openProblem(r, id), null, `${openProblem(r, id)} ${JSON.stringify({ ...r, frames: r.frames.slice(-3) })}`);
      // Reduced motion (the suite's default): the hold's correction is INSTANT (behavior "instant", the page is
      // at its target when the call returns), the page's scroll-behavior is auto, nothing left animating.
      const ws = await windowWrites(page);
      assert.ok(ws.length >= 2, `the hold corrected (a write after the reveal's): ${JSON.stringify(ws)}`);
      for (const x of ws.slice(1)) {
        assert.equal(x.behavior, "instant", `the hold's write is instant: ${JSON.stringify(x)}`);
        assert.equal(x.after, x.top, `the page is at the hold's target when the write returns (no smooth scroll): ${JSON.stringify(x)}`);
      }
      const motion = await page.evaluate(() => ({ reduce: matchMedia("(prefers-reduced-motion: reduce)").matches, behavior: getComputedStyle(document.documentElement).scrollBehavior, running: document.getAnimations().filter((a) => a.playState === "running").length }));
      assert.deepEqual(motion, { reduce: true, behavior: "auto", running: 0 }, "reduced motion: scroll-behavior auto, nothing animating");
      // Diagnostics (test-side): the correction names the element that moved the heading: the planted one.
      const diag = await page.evaluate(() => (globalThis as unknown as { __holdDiag?: string[] }).__holdDiag ?? []);
      assert.match(diag[0] ?? "", new RegExp(`^div\\.relative\\.z-10\\.mx-auto Δ -${LATE_SHRINK_PX} px`), `the diagnostics name the planted shrink: ${JSON.stringify(diag)}`);
      lines.push(`${id} ${fmt(lastTop(r) - r.header)} px (writes ${r.cold?.writes.length ?? 0})`);
    });
  }
  await setPlant(page, false);
  if (l === "he") {
    // #693 condition 2: the user's intent during the hold stops it for good (no correction after it).
    await setPlant(page, "manual");
    const intent: string[] = [];
    const ib = failures.count;
    await step(page, `${l} ${w} · hold: the control (no action) corrects`, async () => {
      const c = await holdActionRun(page, l, null);
      assert.equal(c.writes.length, 1, `the control: the hold alive at the action's time corrects once after the shrink: ${JSON.stringify(c.writes)}`);
      intent.push(`control: 1 correction, heading ${fmt(c.top - c.header)} px`);
    });
    for (const a of HOLD_ACTIONS) {
      await step(page, `${l} ${w} · hold: ${a.name} stops it`, async () => {
        const r = await holdActionRun(page, l, a);
        assert.equal(r.seen, null, `${a.name}: the action took effect`);
        assert.equal(r.writes.length, 0, `${a.name}: no write after it (the hold stopped): ${JSON.stringify(r.writes)}`);
        assert.ok(r.top < r.header - 0.5 || a.name.includes("scrollbar"), `${a.name}: the shrink happened and nothing corrected it (heading ${r.top}, header ${r.header})`);
        intent.push(`${a.name}: 0 writes`);
      });
    }
    await setPlant(page, false);
    if (failures.count === ib) ok(`${l} ${w}: the link open's hold yields to the user (#693): ${intent.join("; ")}`);
  }
  if (failures.count === before) ok(`${l} ${w}: late ${LATE_SHRINK_PX} px shrink above the heading after the reveal (cold ?tile= loads, #693): the heading held in the band: ${lines.join(", ")}`);
}

/**
 * A COLD load of ?tile=<id> (page.goto: a fresh navigation, the page still
 * mounting), then the heading of that tile's panel read every frame until it
 * and scrollY have not moved for 10 frames (timeout 8 s, naming it).
 */
async function coldLoad(page: Page, l: Locale, id: string): Promise<OpenRead> {
  const prev = await page.evaluate(() => ({ y: Math.round(scrollY), url: location.pathname + location.search })).catch(() => ({ y: null, url: "" }));
  await page.goto(`${BASE()}/${l}/dashboard/my-agent?tile=${id}`);
  await until(`the ${id} panel's heading`, page.locator(`[data-tile-panel="${id}"] [data-tile-heading]`).waitFor());
  await networkQuiet(page, `cold ?tile=${id}: its loads`, 300);
  const frames = await page.evaluate(async (want) => {
    const out: { t: number; top: number; y: number }[] = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 8000) {
      await new Promise((r) => requestAnimationFrame(r));
      const h = document.querySelector(`[data-tile-panel="${want}"] [data-tile-heading]`);
      out.push({ t: Math.round(performance.now() - t0), top: h ? Math.round(h.getBoundingClientRect().top * 10) / 10 : Number.NaN, y: Math.round(scrollY) });
      const n = out.length;
      if (n >= 10 && out.slice(-10).every((f) => f.top === out[n - 1].top && f.y === out[n - 1].y)) return out;
    }
    throw new Error(`the ${want} heading never settled in 8 s: ${out.slice(-5).map((f) => `${f.t}:${f.top}/${f.y}`).join(" ")}`);
  }, id);
  const trace = await page.evaluate(() => {
    const g = globalThis as unknown as { __writes?: Write[]; __scrolls?: { t: number; y: number; focus: string }[] };
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return {
      nav: nav?.type ?? "?",
      restoration: history.scrollRestoration,
      writes: (g.__writes ?? []).map((x) => `${Math.round(x.t)}:${x.kind}${typeof x.top === "number" ? `→${Math.round(x.top)}` : ""}@${x.y ?? "?"}`),
      scrolls: (g.__scrolls ?? []).map((x) => `${x.t}:y${x.y}${x.focus ? ` focus ${x.focus}` : ""}`),
    };
  });
  // #693 diagnostics: ONE line per load the hold corrected (a window.scrollTo after the reveal's), naming what moved.
  const diag = await page.evaluate(() => (globalThis as unknown as { __holdDiag?: string[] }).__holdDiag ?? []);
  if (trace.writes.filter((x) => x.includes("window.scrollTo")).length > 1) console.log(`hold corrected (#693 diagnostics) ${l} ?tile=${id}: ${diag.join(" | ") || "no diagnostics recorded"}`);
  // The settled reads only: a cold load is judged once it has settled.
  return { frames: frames.slice(-10), want: id, yBefore: frames[0]?.y ?? 0, ...(await geometry(page, id)), cold: { prevY: prev.y, prevUrl: prev.url, ...trace } };
}

/** The voice module inside reception's voice tile. */
const VOICE_MODULE = '[data-tile-panel="voice"] [data-voice-module]';
/** fitCheck's targets in it: the voice cards, « Rythme de parole » and the slider's three stop labels. */
const MODULE_FIT_TARGETS = '[role="radio"][data-voice-id], [data-vm-pace] > div:first-child > span:first-child, [data-vm-pace] > div:last-child > span';
/** The presence plant: every voice card squeezed to 40 px (what the 16/12 1280 captures showed). */
const NARROW_CARD_PLANT = "[data-voice-module] .vm-card{max-width:40px !important}";

/**
 * The voice module's geometry in the voice tile (pure reads, no write): each visible voice card >= 120 px wide and
 * its name not cut (… = scrollWidth > clientWidth); « Rythme de parole » on ONE line; each of the slider's three stop
 * labels on ONE line and their text boxes pairwise disjoint. `problems` empty = fits.
 */
async function moduleGeometry(page: Page): Promise<{ problems: string[]; line: string }> {
  return page.evaluate((rootSel) => {
    const root = document.querySelector(rootSel);
    if (!root) return { problems: ["sensor: no voice module in the voice panel"], line: "" };
    const problems: string[] = [];
    const range = (el: Element) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return r;
    };
    const lineCount = (el: Element) => new Set(Array.from(range(el).getClientRects()).filter((b) => b.width > 0).map((b) => Math.round(b.top))).size;
    const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
    const cards = [...root.querySelectorAll<HTMLElement>("[data-voice-card]")].filter((c) => c.getBoundingClientRect().height > 0);
    if (cards.length === 0) problems.push("sensor: no voice card measured");
    const widths = cards.map((c) => Math.round(c.getBoundingClientRect().width * 10) / 10);
    cards.forEach((c, i) => {
      if (widths[i] < 120) problems.push(`card « ${c.dataset.voiceCard} » ${widths[i]} px wide (< 120)`);
      const name = c.querySelector<HTMLElement>('[role="radio"] > span > span:first-child');
      if (!name) problems.push(`sensor: card « ${c.dataset.voiceCard} » has no name line`);
      else if (name.scrollWidth > name.clientWidth + 0.5) problems.push(`card « ${c.dataset.voiceCard} »: its name « ${text(name)} » is cut (${name.scrollWidth} > ${name.clientWidth} px)`);
    });
    const pace = root.querySelector("[data-vm-pace]");
    if (!pace) problems.push("sensor: no « Rythme de parole » slider");
    else {
      const label = pace.querySelector(":scope > div:first-child > span:first-child");
      const n = label ? lineCount(label) : 0;
      if (n !== 1) problems.push(`« ${text(label)} » on ${n} lines (want 1)`);
      const stops = [...pace.querySelectorAll(":scope > div:last-child > span")];
      if (stops.length !== 3) problems.push(`sensor: ${stops.length} stop labels (want 3)`);
      for (const st of stops) {
        const k = lineCount(st);
        if (k !== 1) problems.push(`stop label « ${text(st)} » on ${k} lines (want 1)`);
      }
      const boxes = stops.map((st) => range(st).getBoundingClientRect());
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i];
          const b = boxes[j];
          if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) problems.push(`stop labels « ${text(stops[i])} » and « ${text(stops[j])} » overlap`);
        }
    }
    return { problems, line: `${cards.length} cards ${widths.length ? `${Math.min(...widths)}–${Math.max(...widths)}` : "–"} px wide` };
  }, VOICE_MODULE);
}

/**
 * 1280 (fr; he in the rtl-desktop pass), on the ?tile=voice cold load: the voice module FITS reception's voice tile
 * (16/12 captures: two columns inside the ~528 px panel, cards ~40 px, « Rythme de parole » wrapping per word, the
 * slider's stop labels overlapping). fitCheck (no wrap, no clip) on the cards, the pace label and its stop labels,
 * plus moduleGeometry. PRESENCE first (fail-fast): a planted 40 px card must read RED.
 */
async function moduleFitStep(page: Page, l: Locale): Promise<void> {
  await until(`${l} 1280: the voice cards`, page.locator(`${VOICE_MODULE} [data-voice-card]`).first().waitFor());
  await named(page, `${l} 1280 · PRESENCE: a voice card squeezed to 40 px`, async () => {
    await page.evaluate((css) => {
      const st = document.createElement("style");
      st.id = "vm-fit-plant";
      st.textContent = css;
      document.head.append(st);
    }, NARROW_CARD_PLANT);
    try {
      const planted = await moduleGeometry(page);
      assert.ok(planted.problems.some((x) => /px wide \(< 120\)/.test(x)), `PRESENCE: a 40 px card must read RED; read: ${planted.problems.join("; ") || "no problem"} (${planted.line})`);
      ok(`${l} 1280: presence: a planted 40 px voice card reads RED (${planted.problems.filter((x) => /< 120/.test(x)).length} card(s) < 120 px)`);
    } finally {
      await page.evaluate(() => document.getElementById("vm-fit-plant")?.remove());
    }
  });
  await step(page, `${l} 1280 · the voice module fits the voice tile`, async () => {
    const fit = await fitCheck(page, VOICE_MODULE, FIT_HEADROOM, MODULE_FIT_TARGETS);
    assert.ok(fit.rows.length >= 4, `sensor: fitCheck measured ${fit.rows.length} card(s) / label(s) in the voice module`);
    const g = await moduleGeometry(page);
    const bad = [...fit.rows.filter((r) => !r.ok).map((r) => fitLine(`${l} 1280 voice module`, r)), ...g.problems];
    assert.deepEqual(bad, [], `the voice module does not fit the voice tile at 1280 (${g.line}):\n${bad.join("\n")}`);
    ok(`${l} 1280: the voice module fits the voice tile: ${g.line}, ${fit.rows.length} labels with ${FIT_HEADROOM} px to spare, « Rythme de parole » and its 3 stop labels on one line each, disjoint`);
  });
}

/**
 * Waits until the layout an in-page style just changed has finished moving. Under reduced motion every element has a
 * 0.01ms transition (app/globals.css), which ends one frame later or several: its own end is awaited, not a number of
 * frames. Then two frames more. Waits for transitions only: a layout that does not change is read as it is.
 */
async function transitionsDone(page: Page, rootSel: string): Promise<void> {
  const left = await page.evaluate(async (sel) => {
    const root = document.querySelector(sel);
    if (!root) return `no ${sel}`;
    const moving = () => root.getAnimations({ subtree: true }).filter((x) => x instanceof CSSTransition);
    // A finished transition can start another one inside (a container query that switches).
    const end = performance.now() + 5000;
    for (let now = moving(); now.length > 0; now = moving()) {
      if (performance.now() > end) return `${now.length} transition(s) still running after 5 s`;
      await Promise.race([Promise.allSettled(now.map((x) => x.finished)), new Promise((r) => setTimeout(r, 1000))]);
    }
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    return "";
  }, rootSel);
  assert.equal(left, "", `sensor: ${left}`);
}

/** The voice module's panel and its test card, as boxes (pure reads). */
async function moduleBoxes(page: Page): Promise<{ panel: DOMRect | null; test: DOMRect | null }> {
  return page.evaluate((rootSel) => {
    const box = (sel: string) => {
      const el = document.querySelector(`${rootSel} ${sel}`);
      return el ? (el.getBoundingClientRect().toJSON() as DOMRect) : null;
    };
    return { panel: box("[data-voice-panel]"), test: box("[data-voice-test-column]") };
  }, VOICE_MODULE);
}

/** null = the test card sits BESIDE the panel (after it in reading order: right in LTR, left in RTL); else why not. */
function besideProblem(b: { panel: DOMRect | null; test: DOMRect | null }, rtl: boolean): string | null {
  if (!b.panel || !b.test) return `sensor: panel ${b.panel ? "found" : "missing"}, test card ${b.test ? "found" : "missing"}`;
  const side = rtl ? b.test.right <= b.panel.left + 0.5 : b.test.left >= b.panel.right - 0.5;
  const sameRow = b.test.top < b.panel.bottom;
  if (side && sameRow) return null;
  return `the test card is not beside the panel: panel x ${Math.round(b.panel.left)}–${Math.round(b.panel.right)} y ${Math.round(b.panel.top)}–${Math.round(b.panel.bottom)}, test card x ${Math.round(b.test.left)}–${Math.round(b.test.right)} y ${Math.round(b.test.top)}`;
}

/**
 * The OUTBOUND agent editor at 1280 (follow-up PR: VoiceBrick → the module there). The editor is one column (no
 * live-test column beside the tiles: its Live Test sits UNDER the editor at every width, and today's voice tile only
 * linked down to it), so no open-panel span: the module's own container query (@container ≥ 48rem: the editor is
 * max-w-5xl) puts its test card BESIDE its panel. REAL check on the untouched page, then the PRESENCE: the module's
 * root narrowed in-page to 40rem (below its split) → the card stacks under → RED.
 */
async function outboundTestCardBeside(page: Page): Promise<void> {
  const ROOT_SEL = "[data-voice-module]";
  const boxes = () =>
    page.evaluate((rootSel) => {
      const box = (sel: string) => {
        const el = document.querySelector(`${rootSel} ${sel}`);
        return el ? (el.getBoundingClientRect().toJSON() as DOMRect) : null;
      };
      return { panel: box("[data-voice-panel]"), test: box("[data-voice-test-column]") };
    }, ROOT_SEL);
  const b = await boxes();
  const problem = besideProblem(b, false);
  assert.equal(problem, null, `outbound 1280: ${problem ?? ""}`);
  ok(`fr 1280 outbound editor: the module's test card is beside its panel (panel ${Math.round(b.panel!.left)}–${Math.round(b.panel!.right)} px, card ${Math.round(b.test!.left)}–${Math.round(b.test!.right)} px)`);
  const before = await page.evaluate((rootSel) => {
    const root = document.querySelector(rootSel) as HTMLElement | null;
    if (!root) return null;
    const was = root.style.getPropertyValue("max-width");
    root.style.setProperty("max-width", "40rem", "important");
    return was;
  }, ROOT_SEL);
  assert.ok(before !== null, "sensor: the outbound module's root");
  try {
    await transitionsDone(page, ROOT_SEL);
    const planted = besideProblem(await boxes(), false);
    assert.ok(planted && !planted.startsWith("sensor"), `PRESENCE: the outbound module narrowed below its split must stack its card (RED); read: ${planted ?? "beside"}`);
    ok(`fr 1280 outbound editor: presence: the module narrowed to 40rem → the test card stacks (${planted})`);
  } finally {
    await page.evaluate(
      ([rootSel, was]) => {
        const root = document.querySelector(rootSel) as HTMLElement | null;
        if (!root) return;
        if (was) root.style.setProperty("max-width", was);
        else root.style.removeProperty("max-width");
      },
      [ROOT_SEL, before ?? ""] as const,
    );
  }
}

/**
 * 1280 (fr; he in the rtl-desktop pass), on the ?tile=voice cold load (VP 16/12): the open voice panel spans the
 * tile column + the (empty) live-test column, so the module puts its test card BESIDE its panel by its own
 * container query (as « Tester en direct » sat beside the tile before). The REAL check first on the untouched page, then the PRESENCE: the open
 * panel's span removed in-page (margin-inline-end 0, the pre-span width) → the card stacks under → RED.
 */
async function testCardBesideStep(page: Page, l: Locale): Promise<void> {
  const rtl = l === "he";
  await step(page, `${l} 1280 · the test card beside the voice panel`, async () => {
    const b = await moduleBoxes(page);
    const problem = besideProblem(b, rtl);
    assert.equal(problem, null, problem ?? "");
    ok(`${l} 1280: the module's test card is beside its panel (panel ${Math.round(b.panel!.left)}–${Math.round(b.panel!.right)} px, card ${Math.round(b.test!.left)}–${Math.round(b.test!.right)} px)`);
  });
  await named(page, `${l} 1280 · PRESENCE: the open panel without its span`, async () => {
    const before = await page.evaluate(() => {
      // From the module itself up to ITS open panel, then the panel's room (the element carrying the span): a bare
      // [data-tile-panel] query can match another element first.
      const panel = document.querySelector("[data-voice-module]")?.closest("[data-tile-panel]");
      const room = panel?.parentElement as HTMLElement | undefined;
      if (!room) return null;
      const was = room.style.getPropertyValue("margin-inline-end");
      room.style.setProperty("margin-inline-end", "0px", "important");
      (window as unknown as { __spanRoom?: Element }).__spanRoom = room;
      return was;
    });
    assert.ok(before !== null, "sensor: the open panel's room");
    try {
      await transitionsDone(page, ":has(> [data-tile-panel] [data-voice-module])"); // the room itself, where the span is
      const planted = besideProblem(await moduleBoxes(page), rtl);
      // If it reads « beside », say what became of the plant.
      const facts = planted
        ? ""
        : await page.evaluate(() => {
            const was = (window as unknown as { __spanRoom?: HTMLElement }).__spanRoom;
            const now = document.querySelector("[data-voice-module]")?.closest("[data-tile-panel]")?.parentElement;
            return ` | same room ${was === now}, still in the page ${was?.isConnected}, its style "${was?.getAttribute("style")}", now ${now ? `${Math.round(now.getBoundingClientRect().width)} px wide, margin ${getComputedStyle(now).marginInlineEnd}` : "none"}, modules ${document.querySelectorAll("[data-voice-module]").length}`;
          });
      assert.ok(planted && !planted.startsWith("sensor"), `PRESENCE: without the span the card must stack (RED); read: ${planted ?? "beside"}${facts}`);
      ok(`${l} 1280: presence: the open panel without its span → the test card stacks (${planted})`);
    } finally {
      await page.evaluate((was) => {
        const room = document.querySelector("[data-voice-module]")?.closest("[data-tile-panel]")?.parentElement as HTMLElement | undefined;
        if (!room) return;
        if (was) room.style.setProperty("margin-inline-end", was);
        else room.style.removeProperty("margin-inline-end");
      }, before ?? "");
    }
  });
}

/**
 * Opens `id` (a real click) and judges it: exactly ONE page scroll write
 * since the click (the reveal), and none of the reveal's listeners attached
 * once it ended (two frames after the recorder settled).
 */
async function oneWriteVerdict(page: Page, id: string): Promise<{ problem: string | null; detail: string }> {
  const t0 = await pageNow(page);
  await clickOpen(page, id);
  await readOpen(page, `one write ${id}`);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  const writes = await writesSince(page, t0);
  const listeners = await listenersSince(page, t0);
  const detail = `(writes ${JSON.stringify(writes.map((x) => x.kind))}, reveal listeners attached ${listeners})`;
  if (writes.length !== 1) return { problem: `${writes.length} page scroll writes (want exactly 1, the reveal)`, detail };
  if (listeners !== 0) return { problem: `${listeners} reveal listener(s) still attached`, detail };
  return { problem: null, detail };
}

type GridHold = { problem: string | null; line: string; delta: number };

/**
 * A fresh load of my-agent (+ `query`, on `base`), then gridHoldRead.
 */
async function gridHold(page: Page, l: Locale, query: string, base = BASE()): Promise<GridHold> {
  const what = `grid hold ${query || "plain load"}`;
  await myAgentReady(page, l, what, query, base);
  if (query) await until(`${what}: the panel's heading`, page.locator("[data-tile-panel] [data-tile-heading]").waitFor());
  return gridHoldRead(page, what);
}

/**
 * The current document's tile grid: its document top read by GRID_SAMPLER on
 * every frame from its first paint until it held still (GRID_STILL_MS, cap
 * GRID_CAP_MS), then once more after the page settled. problem null = every
 * read within 1 px of the first-paint read; the line prints first paint →
 * settled and the largest Δ.
 */
async function gridHoldRead(page: Page, what: string): Promise<GridHold> {
  await until(`${what}: the grid sampler to stop (still ${GRID_STILL_MS} ms, cap ${GRID_CAP_MS} ms)`, page.waitForFunction(() => (globalThis as unknown as { __gridDone?: boolean }).__gridDone === true, undefined, { timeout: GRID_CAP_MS + 10_000 }));
  await networkQuiet(page, `${what}: settled`, 300);
  const r = await page.evaluate(() => {
    const g = document.querySelector("[data-tile]")?.parentElement;
    return {
      samples: ((globalThis as unknown as { __gridTops?: { t: number; top: number }[] }).__gridTops ?? []).slice(),
      settled: g ? Math.round((g.getBoundingClientRect().top + scrollY) * 10) / 10 : Number.NaN,
    };
  });
  const first = r.samples[0];
  if (!first) return { problem: "the grid was never sampled (no [data-tile] in the window)", line: "no samples", delta: Number.NaN };
  const reads = [...r.samples, { t: Number.NaN, top: r.settled }];
  const worst = reads.reduce((a, b) => (Math.abs(b.top - first.top) > Math.abs(a.top - first.top) ? b : a), first);
  const delta = Math.round(Math.abs(worst.top - first.top) * 10) / 10;
  const line = `first paint ${first.top} px (at ${first.t} ms) → settled ${r.settled} px; largest Δ ${delta} px${Number.isFinite(worst.t) ? ` at ${worst.t} ms` : " (the settled read)"} over ${r.samples.length} frames (to ${r.samples[r.samples.length - 1]?.t ?? 0} ms) + the settled read`;
  if (!Number.isFinite(r.settled)) return { problem: "no grid at the settled read", line, delta };
  if (delta > 1) return { problem: `the grid's top moved ${delta} px after its first paint`, line, delta };
  return { problem: null, line, delta };
}

/** Section 4 on the load section 2 just made (recorded, never fail-fast); fr 390 ?tile=persona prints "branch: Δ". */
async function gridHoldStep(page: Page, l: Locale, w: Width, query: string): Promise<void> {
  const t = Date.now();
  await step(page, `${l} ${w} · the grid holds still (${query || "plain load"})`, async () => {
    const v = await gridHoldRead(page, `${l} ${w} grid hold ${query || "plain load"}`);
    if (l === "fr" && w === 390 && query === "?tile=persona") console.log(`branch: Δ ${v.delta} px (fr 390 ?tile=persona: ${v.line})`);
    assert.equal(v.problem, null, `${v.problem} ${v.line}`);
    ok(`${l} ${w} ${query || "plain load"}: the tile grid holds still: ${v.line}`);
  });
  gridMs += Date.now() - t;
}

/** The bound on the wait for the open panel's fade (its fade-up is 600 ms): a fade still running after it is RED. */
const FADE_WAIT_MS = 3000;
type FadeRead = { running: number; waited: number };

/**
 * Waits for the animations of panel `id` (its own, the fade-up) to finish, at most FADE_WAIT_MS, then counts
 * those still running (-1 = no panel). `waited` = the ms it waited. Never a fixed sleep: it returns as soon
 * as the fade ends (at once when none runs).
 */
function fadeSettled(page: Page, id: string): Promise<FadeRead> {
  return page.evaluate(
    async ([want, bound]) => {
      const el = document.querySelector(`[data-tile-panel="${want}"]`);
      if (!el) return { running: -1, waited: 0 };
      const t = performance.now();
      const ends = el.getAnimations().map((a) => a.finished.catch(() => undefined));
      await Promise.race([Promise.all(ends), new Promise((res) => setTimeout(res, bound))]);
      return { running: el.getAnimations().filter((x) => x.playState === "running").length, waited: Math.round(performance.now() - t) };
    },
    [id, FADE_WAIT_MS] as const,
  );
}

/** null = the panel's fade has ended; else the sentence (the same one main used, plus the wait). */
function fadeProblem(f: FadeRead): string | null {
  return f.running === 0 ? null : `the panel's fade is still running at the final read (${f.running}) after waiting ${f.waited} ms`;
}

/** One more frame of the last open, read by the recorder's own frame reader (ms since the click). */
const settledFrame = (page: Page) => page.evaluate(() => (globalThis as unknown as { __tileFrame: () => Frame }).__tileFrame());

async function setTrace(page: Page, ms: number): Promise<void> {
  await page.evaluate((v) => ((globalThis as unknown as { __tileOpen: { traceMs: number } }).__tileOpen.traceMs = v), ms);
}

/**
 * With a panel open and its heading in place, a click on another tile
 * WITHOUT bringing that tile into view (element.click(): a keyboard user's
 * activation does the same): the new panel's heading is in the same place.
 * Recorded for ~300 ms.
 */
async function inPlaceOpen(page: Page, id: string): Promise<OpenRead> {
  await setTrace(page, 300);
  await page.evaluate((t) => (document.querySelector(`[data-tile="${t}"]`) as HTMLElement).click(), id);
  await until(`the ${id} tile to be the open one`, page.locator(`[data-tile="${id}"][aria-pressed="true"]`).waitFor());
  const r = await readOpen(page, `in-place open ${id}`);
  await setTrace(page, 0);
  return r;
}

/** null = the in-place open moved nothing (scrollY unchanged on every frame, heading in the band). */
function inPlaceProblem(r: OpenRead, want: string): string | null {
  const s = sensorProblem(r, want);
  if (s) return s;
  const moved = r.frames.filter((f) => f.y !== r.yBefore);
  if (moved.length) return `scrollY moved from ${r.yBefore}: ${moved.map((f) => `${f.t}ms:${f.y}`).join(" ")}`;
  const last = lastTop(r);
  if (!(last >= r.header - 0.5 && last <= r.header + BAND)) return `the heading is not in place (${last}px, header ${r.header}px)`;
  return null;
}

// ── 5. Reception voice captures (--captures only, never in the default run) ──
// The voice labels on the RECEPTION site, for the VP's review: run on a main
// build before the names = the BEFORE set (« Voix 1 · féminine »); run on
// this branch = the AFTER set (« Liat · féminine »), SAME file names.
// Read-only: page loads, scrolls and navigation clicks, no click on a voice,
// no save. fr / en / he × 390 / 1280, one place each:
//   home      the public landing's #features mock
//   hero      /<l>/dashboard/reception: the status card's « Voix » meta (hero-section.tsx)
//   tile      /<l>/dashboard/my-agent: the voice tile's summary (config-form.tsx)
//   picker    /<l>/dashboard/my-agent?tile=voice: the picker's cards (the voice module's VoiceCards.tsx), full page
//   admin     /admin/users/<id>/my-agent?tile=voice: the admin's view of the same account, full page
//   admin-engine-prices-voice-select  (#670 / #684, fr only, 390 + 1280) … the « Moteur vocal »
//             select OPEN (short « name — cost » options), its compact price list and the line
//             under it, a close-up; at 390 the list is MEASURED to fit (presence control)
//   outbound-list    /<l>/dashboard/sales → Agents: the seeded agent's « name · FR » line (admin-only product)
//   outbound-editor  … → Ouvrir: the agent editor (its voice summary / picker), full page
// plus he 390 CLOSE-UPS (the bidi check: the Latin name first, the « · »
// where it belongs): tile-close (the voice tile), hero-close (the status card's voice line).
// Not captured: the campaign setup step's agent list (reaching it creates a
// campaign draft: a write) and the admin sample-failure line (only after a
// failed sample generation).
// Accounts: this suite's own first account (no flow here ever saves it), and
// the seed's admin account (ACCOUNTS.admin, its ONE mock outbound agent from
// fixtures/seed.sql) for the admin and outbound views, read-only.
// A failed capture prints « capture missing » and never fails the suite.
const VOICE_CAPTURE_LOCALES: Locale[] = ["fr", "en", "he"];

async function voiceShot(page: Page, name: string, load: () => Promise<void>, fullPage = false): Promise<void> {
  try {
    await load();
    await reviewCapture(page, name, { fullPage });
  } catch (e) {
    console.log(`capture missing: ${name}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
  }
}

/** A close-up of ONE element (the captures folder only, never committed); never fails the suite. */
async function voiceCloseUp(page: Page, name: string, target: () => Promise<Locator>): Promise<void> {
  const dir = process.env.BROWSER_CAPTURES_DIR;
  if (!dir) return;
  try {
    const el = await target();
    await el.scrollIntoViewIfNeeded();
    mkdirSync(dir, { recursive: true });
    await el.screenshot({ path: path.join(dir, `${process.env.BROWSER_SUITE ?? "tile-open"}-${name}.png`) });
  } catch (e) {
    console.log(`capture missing: ${name}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
  }
}

/**
 * Issue #670 (--captures only, FR only: the admin screens are French). A
 * native select's popup is not drawn in a screenshot, so each select is shown
 * as a list (size = its option count) for the shot: a DOM attribute only, no
 * change event, no save.
 */
async function showSelectOpen(select: Locator): Promise<void> {
  await select.waitFor();
  await select.evaluate((el) => {
    const s = el as HTMLSelectElement;
    s.size = s.options.length;
  });
}

/** The « Moteur vocal » select (« Developer settings ») OPEN, each option « name — cost »; returns its block (select + the line under it).
 *  Reception's voice tile is the voice module: its « Réglages développeur » is the module's disclosure. */
async function adminVoiceEngineSelectOpen(page: Page, L: ReturnType<typeof locale>): Promise<Locator> {
  const dev = page.locator('[data-voice-module] [data-vm-disclosure="developer"] button[aria-expanded]').first();
  await until(`the voice module's « ${L.BR.developerSettings} »`, dev.waitFor());
  if ((await dev.getAttribute("aria-expanded")) !== "true") await dev.click();
  const select = page.locator("select").filter({ has: page.locator('option[value="openai-default"]') }).first();
  await showSelectOpen(select);
  return select.locator("../..");
}

/** The voice module's described admin fields (components/voice-module/dev-fields/DescribedFields.tsx): the price rows
 *  are ONE note per engine, `data-vm-admin-note="price.<engine id>"`; the line under them is the « prices-note » note. */
const PRICE_ROW = '[data-vm-admin-note^="price."]';
/** The ONE GPT-Live line (#671): a note `gpt-live.pointer` | `gpt-live.notice` | `gpt-live.leaving`, aria-live polite. */
const GPT_LIVE_LINE = '[data-vm-admin-note^="gpt-live."]';
/** The described block holding the price rows (the samples' tail is a second, separate described block). */
const PRICE_BLOCK = `[data-vm-admin-described]:has(${PRICE_ROW})`;

/**
 * #684: the price rows (one note per engine, under the « Moteur vocal » select) that overflow their row
 * (scrollWidth > clientWidth), and whether the block overflows its container. `plant` adds one row with an
 * unbreakable over-wide price first (the presence control), removed after the measure. null = no price row
 * (the response carries no `cost` key).
 */
async function priceListOverflow(page: Page, plant: boolean): Promise<string[] | null> {
  return page.evaluate(
    ([plantRow, rowSel, blockSel]) => {
      const list = document.querySelector<HTMLElement>(blockSel);
      if (!list) return null;
      let planted: HTMLElement | null = null;
      if (plantRow) {
        planted = list.querySelector<HTMLElement>(rowSel)!.cloneNode(true) as HTMLElement;
        planted.setAttribute("data-vm-admin-note", "price.planted");
        planted.style.whiteSpace = "nowrap";
        planted.textContent = "OpenAI dès ≈ 0,0000000000000000000000000000000000000000000000000000000000000001 $US / min";
        list.appendChild(planted);
      }
      const out: string[] = [];
      for (const li of list.querySelectorAll<HTMLElement>(rowSel)) {
        if (li.scrollWidth > li.clientWidth) out.push(`${li.getAttribute("data-vm-admin-note")}: ${li.scrollWidth} > ${li.clientWidth}`);
      }
      if (list.scrollWidth > list.clientWidth) out.push(`list: ${list.scrollWidth} > ${list.clientWidth}`);
      planted?.remove();
      return out;
    },
    [plant, PRICE_ROW, PRICE_BLOCK] as const,
  );
}

/**
 * #671 (--captures only, fr): GPT-Live on the admin screens, on the suite's test tenant.
 *   - the reception block, GPT-Live OFF: the pointer under the select;
 *   - ON (realtime_provider = 'openai_live', written here): the notice; the select CHANGED (no save):
 *     the leaving line;
 *   - the account page /admin/users/<id>#gpt-live: the switch IN VIEW (the hash opens its panel and
 *     scrolls), ON then OFF; a Hebrew account: disabled + its reason.
 * Writes realtime_provider and primary_language on that tenant only, read first and restored exactly
 * in the finally.
 */
async function gptLiveCaptures(page: Page, L: ReturnType<typeof locale>, tenantId: string, w: number): Promise<void> {
  const before = psql("select concat_ws(E'\\t', coalesce(realtime_provider, :'n'), coalesce(primary_language, :'n')) from agent_configs where user_id = :'u';", { u: tenantId, n: "<<NULL>>" });
  const [rp0, lang0] = before.split("\t");
  const setRp = (v: string | null) =>
    v === null ? psql("update agent_configs set realtime_provider = null where user_id = :'u';", { u: tenantId }) : psql("update agent_configs set realtime_provider = :'v' where user_id = :'u';", { u: tenantId, v });
  const setLang = (v: string | null) =>
    v === null ? psql("update agent_configs set primary_language = null where user_id = :'u';", { u: tenantId }) : psql("update agent_configs set primary_language = :'v' where user_id = :'u';", { u: tenantId, v });
  // The module's described note (DescribedFields NoteLine): ONE GPT-Live line, its id names its state.
  const underSelect = () => page.locator(`${GPT_LIVE_LINE}:visible`).first();
  const voiceBlock = async () => {
    await page.goto(`${BASE()}/admin/users/${tenantId}/my-agent?tile=voice`);
    await page.locator('[data-tile-panel="voice"]').waitFor();
    await networkQuiet(page, `fr ${w} admin ?tile=voice (gpt-live)`);
    return adminVoiceEngineSelectOpen(page, L);
  };
  const accountPage = async () => {
    await page.goto(`${BASE()}/admin/users/${tenantId}#gpt-live`);
    await page.locator("[data-gpt-live]").first().waitFor({ timeout: 15_000 });
    await networkQuiet(page, `fr ${w} admin account #gpt-live`);
    return page.locator("[data-gpt-live]").first();
  };
  try {
    setRp(null);
    setLang("fr");
    // OFF: the pointer.
    await voiceCloseUp(page, `vp${w}-fr-admin-gpt-live-pointer`, voiceBlock);
    await step(page, `#671 ${w}: GPT-Live off → the pointer under the select`, async () => {
      const t = (await underSelect().innerText()).replace(/\s+/g, " ");
      assert.match(t, /s'active sur la page du compte/, t);
      assert.equal(await underSelect().getAttribute("data-vm-admin-note"), "gpt-live.pointer", "the pointer state");
      assert.equal(await underSelect().getAttribute("aria-live"), "polite", "the line is announced (aria-live polite)");
      assert.equal(await underSelect().locator(`a[href="/admin/users/${tenantId}#gpt-live"]`).count(), 1, "a real link to the switch");
      ok(`#671 ${w}: off → « ${t} »`);
    });
    // ON: the notice, then the leaving line (select changed, NOT saved).
    setRp("openai_live");
    await voiceCloseUp(page, `vp${w}-fr-admin-gpt-live-notice`, voiceBlock);
    await step(page, `#671 ${w}: GPT-Live on → the notice; select changed → the leaving line`, async () => {
      assert.match((await underSelect().innerText()).replace(/\s+/g, " "), /utilisent GPT-Live/);
      assert.equal(await underSelect().getAttribute("data-vm-admin-note"), "gpt-live.notice", "the notice state");
      assert.equal(await underSelect().getAttribute("aria-live"), "polite", "the notice is announced (aria-live polite)");
      const select = page.locator("select").filter({ has: page.locator('option[value="openai-default"]') }).first();
      await select.selectOption("gemini");
      await page.locator('[data-vm-admin-note="gpt-live.leaving"]:visible').first().waitFor({ timeout: 5_000 });
      const t = (await underSelect().innerText()).replace(/\s+/g, " ");
      assert.match(t, /quitte GPT-Live/, t);
      assert.equal(await underSelect().getAttribute("aria-live"), "polite", "the leaving line is announced (aria-live polite)");
      ok(`#671 ${w}: on → the notice; select changed → « ${t} »`);
    });
    await voiceCloseUp(page, `vp${w}-fr-admin-gpt-live-leaving`, async () => underSelect().locator("xpath=ancestor::*[@data-vm-admin-described][1]"));
    // The account page: ON, in view through the hash.
    await voiceCloseUp(page, `vp${w}-fr-admin-gpt-live-switch-on`, accountPage);
    await step(page, `#671 ${w}: the #gpt-live link opens the panel and shows the switch on`, async () => {
      const box = await page.locator("[data-gpt-live]").first().boundingBox();
      const vh = page.viewportSize()?.height ?? 0;
      assert.ok(box && box.y >= 0 && box.y + Math.min(box.height, 80) <= vh, `the switch is in view (${JSON.stringify(box)}, vh ${vh})`);
      assert.equal(await page.locator('[data-gpt-live] [role="switch"]').first().getAttribute("aria-checked"), "true");
      const price = (await page.locator("[data-gpt-live-price]").first().innerText()).replace(/\s+/g, " ");
      assert.match(price, /0,05 \$US \/ min \+ modèle de fond à part/, price);
      ok(`#671 ${w}: #gpt-live → the switch in view (y ${Math.round(box!.y)} of ${vh}), on, « ${price} »`);
    });
    // OFF.
    setRp(null);
    await voiceCloseUp(page, `vp${w}-fr-admin-gpt-live-switch-off`, accountPage);
    await step(page, `#671 ${w}: the switch off`, async () => {
      assert.equal(await page.locator('[data-gpt-live] [role="switch"]').first().getAttribute("aria-checked"), "false");
      ok(`#671 ${w}: the switch off`);
    });
    // Hebrew: disabled + its reason.
    setLang("he");
    await voiceCloseUp(page, `vp${w}-fr-admin-gpt-live-switch-hebrew`, accountPage);
    await step(page, `#671 ${w}: a Hebrew account → disabled + the reason`, async () => {
      const sw = page.locator('[data-gpt-live] [role="switch"]').first();
      assert.ok(await sw.isDisabled(), "disabled");
      const reason = (await page.locator("[data-gpt-live-reason]").first().innerText()).replace(/\s+/g, " ");
      assert.match(reason, /hébreu/, reason);
      ok(`#671 ${w}: Hebrew → disabled, « ${reason} »`);
    });
  } finally {
    setRp(rp0 === "<<NULL>>" ? null : rp0!);
    setLang(lang0 === "<<NULL>>" ? null : lang0!);
  }
}

async function receptionVoiceCaptures(): Promise<void> {
  const tenant = ACCOUNTS["tile-open"][0];
  let tenantId = "";
  try {
    tenantId = psql("select id from users where email = :'e';", { e: accountEmail(tenant) });
  } catch (e) {
    console.log(`capture missing: the admin views: ${accountEmail(tenant)}'s id: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
  }
  for (const l of VOICE_CAPTURE_LOCALES) {
    const L = locale(l);
    const CAMP = L.CAMP;
    for (const w of WIDTHS) {
      const shot = (place: string) => `vp${w}-${l}-reception-voice-${place}`;
      const closeUps = l === "he" && w === 390;
      // Signed out first: the public landing.
      const { context, page } = await newSession(l, w);
      await voiceShot(page, shot("home"), async () => {
        await page.goto(`${BASE()}/${l}`);
        const features = page.locator("#features");
        await features.waitFor();
        await features.scrollIntoViewIfNeeded();
        await networkQuiet(page, `${l} ${w} home #features`);
      });
      try {
        await signIn(page, l, tenant);
      } catch (e) {
        console.log(`capture missing: ${shot("hero/tile/picker")}: sign-in: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
        await context.close();
        continue;
      }
      const heroVoice = () => page.getByText(L.DC.heroVoiceLabel, { exact: true }).first();
      await voiceShot(page, shot("hero"), async () => {
        await page.goto(`${BASE()}/${l}/dashboard/reception`);
        await networkQuiet(page, `${l} ${w} reception`);
        await heroVoice().waitFor();
        await heroVoice().scrollIntoViewIfNeeded();
      });
      // The voice line of the status card: the label's own row (its parent).
      if (closeUps) await voiceCloseUp(page, shot("hero-close"), async () => heroVoice().locator(".."));
      await voiceShot(page, shot("tile"), async () => {
        await myAgentReady(page, l, `${l} ${w} voice captures`);
        await tile(page, "voice").scrollIntoViewIfNeeded();
      });
      if (closeUps) await voiceCloseUp(page, shot("tile-close"), async () => tile(page, "voice"));
      await voiceShot(
        page,
        shot("picker"),
        async () => {
          await page.goto(`${BASE()}/${l}/dashboard/my-agent?tile=voice`);
          await page.locator('[data-tile-panel="voice"]').waitFor();
          await networkQuiet(page, `${l} ${w} ?tile=voice`);
        },
        true,
      );
      await context.close();
      // The admin: the tenant's view (the same form, scoped), then its OWN
      // outbound call centre (admin-only) with the seeded mock agent.
      const admin = await newSession(l, w);
      try {
        await signIn(admin.page, l, ACCOUNTS.admin[0]);
      } catch (e) {
        console.log(`capture missing: ${shot("admin/outbound")}: sign-in: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
        await admin.context.close();
        continue;
      }
      if (tenantId) {
        await voiceShot(
          admin.page,
          shot("admin"),
          async () => {
            await admin.page.goto(`${BASE()}/admin/users/${tenantId}/my-agent?tile=voice`);
            await admin.page.locator('[data-tile-panel="voice"]').waitFor();
            await networkQuiet(admin.page, `${l} ${w} admin ?tile=voice`);
          },
          true,
        );
        // #670 / #684 (fr only: the admin is French): the « Moteur vocal » select open, its compact
        // price list and the line under it; at 390, the list must fit (measured, with a presence control).
        if (l === "fr") {
          await voiceCloseUp(admin.page, `vp${w}-fr-admin-engine-prices-voice-select`, async () => {
            const block = await adminVoiceEngineSelectOpen(admin.page, L);
            // The prices load after the admin chunk mounted: wait for a price row (an element), not a delay.
            await admin.page.locator(PRICE_ROW).first().waitFor({ timeout: 15_000 }).catch(() => console.log(`#684 ${w}: no price row (the response carries no cost key)`));
            return block;
          });
          if (w === 390) {
            await step(admin.page, "#684 the compact price list fits at 390", async () => {
              const planted = await priceListOverflow(admin.page, true);
              if (planted === null) return console.log("#684 390: no price row (no cost key): not measured");
              // The planted row is a module note: its id is « price.planted » (the old list's was « planted »).
              assert.ok(planted.some((x) => x.startsWith("price.planted:")), `presence control: the planted over-wide row is not seen (${planted.join("; ")})`);
              const real = await priceListOverflow(admin.page, false);
              assert.deepEqual(real, [], "a compact list row overflows at 390");
              // #671: the GPT-Live row (the longest label) must be IN the list, so it was measured above.
              const live = await admin.page.evaluate(() => {
                const li = document.querySelector<HTMLElement>('[data-vm-admin-note="price.openai-live"]');
                return li ? { scroll: li.scrollWidth, client: li.clientWidth, text: (li.textContent ?? "").replace(/\s+/g, " ").trim() } : null;
              });
              assert.ok(live, "#671: the GPT-Live row is not in the compact list (no gptLive state on this page): it was not measured");
              assert.ok(live.scroll <= live.client, `#671: the GPT-Live row overflows (${live.scroll} > ${live.client})`);
              ok(`#684 390: the compact list fits (no row wider than its container), incl. the GPT-Live row « ${live.text} » (${live.scroll} px in ${live.client} px); presence: a planted over-wide row is seen (${planted.join("; ")})`);
            });
          }
          // #691 (VP 15/12): ONE measured row beside a floor row. MOCK usage only: 10 calls of 180 s at $0.18
          // (OpenAI's served model, 30 min → $0.06 / min: a MOCK value, above the 0,048 audio floor as real
          // calls would be) on this test tenant, marked, inserted just before this close-up and deleted in the
          // finally (no other suite / capture reads them).
          const seedMarker = "mock-691-measured-capture";
          try {
            psql(
              `insert into events (user_id, source, event, message, metadata, created_at)
               select :'u', 'agent', 'openai_usage', :'m',
                      jsonb_build_object('callId', :'m' || '-' || g, 'provider', 'openai', 'model', 'gpt-realtime-2.1', 'durationSeconds', 180, 'costUsd', 0.18),
                      now() - interval '1 day'
               from generate_series(1, 10) g;`,
              { u: tenantId, m: seedMarker },
            );
            await admin.page.reload();
            await networkQuiet(admin.page, `${l} ${w} admin ?tile=voice (measured)`);
            await voiceCloseUp(admin.page, `vp${w}-fr-admin-measured-and-floor-voice-select`, async () => {
              const block = await adminVoiceEngineSelectOpen(admin.page, L);
              // The measured row is an element of its own: wait for IT (the prices load after the lazy admin chunk).
              await admin.page.locator('[data-vm-admin-note="price.openai-default"]', { hasText: "mesuré" }).first().waitFor({ timeout: 15_000 });
              return block;
            });
            await step(admin.page, `#691 ${w}: a measured row and a floor row, the line explains both`, async () => {
              // The VISIBLE line / rows (the module's described notes: « prices-note » and one « price.<id> » per engine).
              const note = (await admin.page.locator('[data-vm-admin-note="prices-note"]:visible').first().innerText()).replace(/\s+/g, " ");
              const list = (await admin.page.locator(`${PRICE_ROW}:visible`).allInnerTexts()).map((x) => x.replace(/\s+/g, " ")).join(" | ");
              assert.ok(note.length > 0 && list.length > 0, "sensor: the visible line and list were read");
              // The measured row says so and carries ITS sample; the paragraph carries no sample.
              const row = (await admin.page.locator('[data-vm-admin-note="price.openai-default"]:visible').first().innerText()).replace(/\s+/g, " ");
              assert.match(row, /≈ 0,06 \$US \/ min · mesuré/, `the measured row names itself (${row})`);
              assert.match(row, /10 appels, 30 min/, `the measured row carries its sample (${row})`);
              assert.match(list, /dès ≈/, `a floor row is on screen (${list})`);
              assert.match(note, /"dès ≈" = audio seul/, note);
              assert.match(note, /"mesuré" = vos appels réels des 30 derniers jours/, note);
              assert.doesNotMatch(note, /\d+ appels?,/, `no sample in the paragraph (${note})`);
              ok(`#691 ${w}: the measured row « ${row} » beside a floor row; the line explains both: « ${note} »`);
            });
          } finally {
            psql("delete from events where event = 'openai_usage' and message = :'m';", { m: seedMarker });
          }
          await gptLiveCaptures(admin.page, L, tenantId, w);
        }
      }
      const open = () => admin.page.getByRole("button", { name: CAMP.openCta, exact: true }).first();
      await voiceShot(admin.page, shot("outbound-list"), async () => {
        await admin.page.goto(`${BASE()}/${l}/dashboard/sales`);
        await networkQuiet(admin.page, `${l} ${w} sales`);
        await admin.page.locator("button").filter({ hasText: CAMP.agentsBoxTitle }).first().click();
        await open().waitFor();
        await networkQuiet(admin.page, `${l} ${w} outbound agents`);
      });
      await voiceShot(
        admin.page,
        shot("outbound-editor"),
        async () => {
          await open().click();
          await networkQuiet(admin.page, `${l} ${w} outbound agent editor`);
        },
        true,
      );
      await admin.context.close();
    }
  }
}

// ── 6. #666: the stored voice survives a save that does not touch it (--captures only) ──
// VP 14/12: reception (OpenAI, Gemini, xAI accounts) AND outbound (OpenAI only, by rule), fr ×
// 390 + 1280. A NON-default stored voice → the picker shows THAT voice selected → saves that do
// not touch the voice (a persona-name edit on reception, the editor's plain save on outbound) →
// the FULL stored voice tuple compared byte for byte → a reload still shows it. Then an OLD /
// UNKNOWN stored value: the page opens and a save never rewrites it to the default.
// VP's rule: #666 stores EXACTLY what main stores for the same row and request (proven case by case,
// 42 cases, by scripts/voice-save-differential.mjs against origin/main). Main's intended write
// (the voice brick's write-alongside, v1WriteOverStored; persona-voice-config-db C): the first save
// of ANY field writes a NULL voice_config from the columns ({ voiceId: the column's voice }). So
// here, the FULL tuple: save 1 = before, except a NULL contract filled from the columns (the column,
// the overrides and the engine identical; the filled contract names the column's voice); save 2 =
// save 1, byte for byte (tupleProblem; its mutant: one other field changed → RED).
// The page gets the voice by SLUG from SERVER-built props.
// Writes: ACCOUNTS["tile-open"][1]'s receptionist (voice columns, engine, its name / persona) and
// the admin's seeded outbound agent; everything read before and restored exactly in the finally.
// Captures: the two pickers only (the OpenAI accounts).
async function voiceSlugProof(): Promise<void> {
  const tenant = ACCOUNTS["tile-open"][1];
  const email = accountEmail(tenant);
  const adminEmail = accountEmail(ACCOUNTS.admin[0]);
  const NULL_MARK = "<<NULL>>";
  // The FULL stored voice tuple (every voice field the calls read), NULL kept as NULL.
  const receptionVoice = () =>
    psql(
      "select concat_ws(' | ', coalesce(a.voice, :'n'), coalesce(a.voice_config::text, :'n'), coalesce(a.voice_profile::text, :'n'), coalesce(a.realtime_provider, :'n')) from agent_configs a join users u on u.id = a.user_id where u.email = :'email';",
      { email, n: NULL_MARK },
    );
  const outboundVoice = () =>
    psql("select concat_ws(' | ', coalesce(o.voice, :'n'), coalesce(o.voice_config::text, :'n'), coalesce(o.personality::text, :'n'), coalesce(o.noise_reduction_level::text, :'n')) from outbound_agents o join users u on u.id = o.user_id where u.email = :'email' and o.name = 'Agent exemple';", { email: adminEmail, n: NULL_MARK });
  // Everything this block writes, read before any change (no assumed seed state).
  const readReception = () =>
    psql("select concat_ws(E'\\t', coalesce(a.voice, :'n'), coalesce(a.voice_config::text, :'n'), coalesce(a.voice_profile::text, :'n'), coalesce(a.realtime_provider, :'n'), coalesce(a.agent_name, :'n'), coalesce(a.persona_config::text, :'n')) from agent_configs a join users u on u.id = a.user_id where u.email = :'email';", { email, n: NULL_MARK });
  const readOutbound = () =>
    psql("select concat_ws(E'\\t', coalesce(o.voice, :'n'), coalesce(o.voice_config::text, :'n'), coalesce(o.agent_name, :'n'), coalesce(o.persona_config::text, :'n'), o.updated_at::text) from outbound_agents o join users u on u.id = o.user_id where u.email = :'email' and o.name = 'Agent exemple';", { email: adminEmail, n: NULL_MARK });
  const receptionBefore = readReception();
  const outboundBefore = readOutbound();
  const [savedVoice, savedConfig, savedProfile, savedProvider, savedName, savedPersona] = receptionBefore.split("\t");
  const [savedOutVoice, savedOutConfig, savedOutName, savedOutPersona] = outboundBefore.split("\t");
  const field = (tuple: string, i: number) => tuple.split(" | ")[i];
  /** null = the WHOLE tuple identical, byte for byte; else which field moved (named). */
  const tupleProblem = (before: string, after: string): string | null => {
    if (after === before) return null;
    const moved = before.split(" | ").map((b, i) => (b === field(after, i) ? null : `field ${i}: ${b} → ${field(after, i)}`)).filter(Boolean);
    return `the stored voice changed (${moved.join("; ")})`;
  };
  // Mutant (the sensor sees a fill): a NULL contract filled, or any one field changed → RED.
  {
    const sample = `coral | ${NULL_MARK} | ${NULL_MARK} | ${NULL_MARK}`;
    assert.ok(tupleProblem(sample, sample.replace(` | ${NULL_MARK} | `, ' | {"voiceId": "coral"} | ')), "presence: a filled contract is RED");
    assert.ok(tupleProblem(sample, sample.replace("coral", "marin")), "presence: another voice is RED");
    assert.equal(tupleProblem(sample, sample), null);
  }
  /** Main's write of save 1: a NULL contract filled from the columns, nothing else; else identical. */
  const mainWrite = (before: string, after: string): string | null => {
    if (field(before, 1) !== NULL_MARK || field(after, 1) === NULL_MARK) return tupleProblem(before, after);
    const others = [0, 2, 3].filter((i) => field(after, i) !== field(before, i));
    if (others.length) return `fields ${others.join(", ")} moved (${before} → ${after})`;
    const voiceId = (JSON.parse(field(after, 1)) as { voiceId?: string }).voiceId;
    return voiceId === field(before, 0) ? null : `the filled contract names ${voiceId}, not the column's ${field(before, 0)}`;
  };
  {
    const sample = `coral | ${NULL_MARK} | ${NULL_MARK} | ${NULL_MARK}`;
    assert.equal(mainWrite(sample, sample.replace(` | ${NULL_MARK} | `, ' | {"voiceId": "coral"} | ')), null, "main's fill from the columns");
    assert.ok(mainWrite(sample, sample.replace(` | ${NULL_MARK} | `, ' | {"voiceId": "marin"} | ')), "presence: a fill naming another voice is RED");
    assert.ok(mainWrite(sample, `coral | {"voiceId": "coral"} | {"x":1} | ${NULL_MARK}`), "presence: a fill + one more field is RED");
  }
  const sameVoice = (before: string, after1: string, after2: string, what: string) => {
    assert.equal(mainWrite(before, after1), null, `${what}: save 1 (before ${before} → after ${after1})`);
    assert.equal(tupleProblem(after1, after2), null, `${what}: save 2 (before ${after1} → after ${after2})`);
  };
  // Reception's voice tile is the voice module: each card is a role=radio with data-voice-id (= the slug).
  const checked = (page: Page, slug: string) => page.locator(`[data-tile-panel="voice"] [data-voice-module] [role="radio"][data-voice-id="${slug}"][aria-checked="true"]`);
  /** A save that does not touch the voice, possible on every engine: the persona's name (the persona tile). */
  const saveWithoutVoice = async (page: Page, name: string, what: string) => {
    const L = locale("fr");
    await page.goto(`${BASE()}/fr/dashboard/my-agent?tile=persona`);
    const input = page.locator('[data-tile-panel="persona"] input').first();
    await until(`${what}: the persona's name field`, input.waitFor());
    await input.fill(name);
    await until(`${what}: « ${L.DC.unsavedChanges} » in the dock`, saveDock(page).getByText(L.DC.unsavedChanges, { exact: true }).waitFor());
    await saveButton(page).click();
    await until(`${what}: the save dock to clear`, saveDock(page).getByText(L.DC.unsavedChanges, { exact: true }).waitFor({ state: "detached" }));
    await networkQuiet(page, `${what}: saved`);
  };
  const openVoice = async (page: Page, what: string) => {
    await page.goto(`${BASE()}/fr/dashboard/my-agent?tile=voice`);
    await networkQuiet(page, `${what}: ?tile=voice`);
  };
  try {
    for (const w of WIDTHS) {
      const { context, page } = await newSession("fr", w);
      await signIn(page, "fr", tenant);
      // ── Reception: a NON-default stored voice (coral), its stored contract NULL, on each engine.
      for (const engine of [null, "gemini", "xai"] as const) {
        const label = engine ?? "openai";
        psql("update agent_configs set voice = 'coral', voice_config = null, realtime_provider = :'p' where user_id = (select id from users where email = :'email');", { email, p: engine ?? "" });
        if (!engine) psql("update agent_configs set realtime_provider = null where user_id = (select id from users where email = :'email');", { email });
        // The voice the picker selects: the stored voice on the account's engine (the server's choice).
        const want = voiceSlug(catalogueIdFor(engine ?? "openai", effectiveEngineVoiceName({ ...DEFAULT_VOICE, voiceId: "coral" }, engine ?? "openai"))!);
        const what = `#666 reception ${label} ${w}`;
        const before = receptionVoice();
        await openVoice(page, what);
        await until(`${what}: « ${want} » selected`, checked(page, want).waitFor());
        if (!engine) await reviewCapture(page, `vp${w}-fr-666-reception-picker`, { fullPage: true });
        await saveWithoutVoice(page, `Mock ${label} 1`, what);
        const after1 = receptionVoice();
        await saveWithoutVoice(page, `Mock ${label} 2`, what);
        const after2 = receptionVoice();
        sameVoice(before, after1, after2, what);
        await openVoice(page, `${what} reload`);
        await until(`${what}: after the reload, still « ${want} »`, checked(page, want).waitFor());
        ok(`${what}: « ${want} » selected → 2 saves without the voice → reload still « ${want} »; before ${before} → save 1 ${after1} → save 2 ${after2}`);
      }
      // An OLD / UNKNOWN stored value: the page opens, a save never rewrites it to the default.
      psql("update agent_configs set voice = 'retired-mock-voice', voice_config = null, realtime_provider = null where user_id = (select id from users where email = :'email');", { email });
      const oddBefore = receptionVoice();
      await openVoice(page, `#666 reception unknown ${w}`);
      await until("reception: the voice panel opens with an unknown stored voice", page.locator('[data-tile-panel="voice"]').waitFor());
      await saveWithoutVoice(page, "Mock unknown", `#666 reception unknown ${w}`);
      const odd = receptionVoice();
      assert.equal(mainWrite(oddBefore, odd), null, `reception ${w}: an unknown stored voice: main's write only (before ${oddBefore} → after ${odd})`);
      assert.ok(!odd.includes('"marin"'), `reception ${w}: no default voice written anywhere (${odd})`);
      ok(`#666 reception unknown fr ${w}: opens and survives a save; before ${oddBefore} → after ${odd}`);
      await context.close();

      // ── Outbound (OpenAI only, by rule): the admin's seeded agent, stored « cedar » (= « Noam »).
      psql("update outbound_agents set voice = 'cedar', voice_config = null where name = 'Agent exemple' and user_id = (select id from users where email = :'email');", { email: adminEmail });
      const admin = await newSession("fr", w);
      await signIn(admin.page, "fr", ACCOUNTS.admin[0]);
      const L = locale("fr");
      const openEditor = async () => {
        await admin.page.goto(`${BASE()}/fr/dashboard/sales`);
        await networkQuiet(admin.page, `#666 outbound ${w} sales`);
        await admin.page.locator("button").filter({ hasText: L.CAMP.agentsBoxTitle }).first().click();
        await admin.page.getByRole("button", { name: L.CAMP.openCta, exact: true }).first().click();
        await networkQuiet(admin.page, `#666 outbound ${w} editor`);
      };
      const save = async () => {
        await admin.page.getByRole("button", { name: L.CAMP.saveCta, exact: true }).first().click();
        await networkQuiet(admin.page, `#666 outbound ${w} saved`);
      };
      // The outbound editor's voice tile is the voice module (follow-up PR): its cards carry data-voice-id.
      const oChecked = () => admin.page.locator('[data-voice-module] [role="radio"][data-voice-id="noam"][aria-checked="true"]');
      const oBefore = outboundVoice();
      await openEditor();
      await until("outbound: the stored voice « noam » selected", oChecked().first().waitFor());
      await reviewCapture(admin.page, `vp${w}-fr-666-outbound-picker`, { fullPage: true });
      if (w === 1280) await outboundTestCardBeside(admin.page);
      await save();
      const oAfter1 = outboundVoice();
      await openEditor();
      await save();
      const oAfter2 = outboundVoice();
      sameVoice(oBefore, oAfter1, oAfter2, `#666 outbound ${w}`);
      await openEditor();
      await until("outbound: after the reload, still « noam »", oChecked().first().waitFor());
      ok(`#666 outbound openai fr ${w}: « noam » selected → 2 saves without the voice → reload still « noam »; before ${oBefore} → save 1 ${oAfter1} → save 2 ${oAfter2}`);
      // An unknown stored value: the editor opens, the unchanged save keeps it (VP: only a NEW invalid voice is refused).
      psql("update outbound_agents set voice = 'retired-mock-voice', voice_config = null where name = 'Agent exemple' and user_id = (select id from users where email = :'email');", { email: adminEmail });
      const oOddBefore = outboundVoice();
      await openEditor();
      await save();
      const oOdd = outboundVoice();
      assert.equal(mainWrite(oOddBefore, oOdd), null, `outbound ${w}: an unknown stored voice: main's write only (before ${oOddBefore} → after ${oOdd})`);
      ok(`#666 outbound unknown fr ${w}: opens and survives a save; before ${oOddBefore} → after ${oOdd}`);
      await admin.context.close();
    }
  } finally {
    psql(
      "update agent_configs set voice = nullif(:'v', :'n'), voice_config = nullif(:'c', :'n')::jsonb, voice_profile = nullif(:'vp', :'n')::jsonb, realtime_provider = nullif(:'p', :'n'), agent_name = nullif(:'an', :'n'), persona_config = nullif(:'pc', :'n')::jsonb where user_id = (select id from users where email = :'email');",
      { email, v: savedVoice, c: savedConfig, vp: savedProfile, p: savedProvider, an: savedName, pc: savedPersona, n: NULL_MARK },
    );
    psql(
      "update outbound_agents set voice = nullif(:'v', :'n'), voice_config = nullif(:'c', :'n')::jsonb, agent_name = nullif(:'an', :'n'), persona_config = nullif(:'pc', :'n')::jsonb where name = 'Agent exemple' and user_id = (select id from users where email = :'email');",
      { email: adminEmail, v: savedOutVoice, c: savedOutConfig, an: savedOutName, pc: savedOutPersona, n: NULL_MARK },
    );
    // The restore itself is checked: byte-for-byte what was read (updated_at excepted: a write moves it).
    assert.equal(readReception(), receptionBefore, "#666: the reception columns restored exactly");
    const strip = (t: string) => t.split("\t").slice(0, 4).join("\t");
    assert.equal(strip(readOutbound()), strip(outboundBefore), "#666: the outbound agent restored exactly");
  }
}

// ── 6b. #666: the admin's sample-failure line names the voice by OUR name (--captures only, fr 1280) ──
// VP: the SERVER builds the label (lib/voice/voice-slugs.ts failuresForBrowser, called by
// POST /api/admin/voice-samples/generate). A failure is never stored (only the generate answer
// carries it), and a real run needs a provider key: the generate answer is routed IN-PAGE to a
// mock whose body IS failuresForBrowser's output for a known OpenAI store key (« cedar » → « Noam »)
// and an unmapped one (→ « Voix personnalisée »). Mock data only, nothing reaches a provider. The
// admin's view of ACCOUNTS["tile-open"][1] with its developer mode on (read before, restored exactly).
async function adminSampleFailureCapture(): Promise<void> {
  const L = locale("fr");
  const fr = JSON.parse(readFileSync(path.resolve(__dirname, "..", "..", "..", "messages/fr.json"), "utf8")) as { AdminVoiceProfile: { samplesGenerate: string }; Voices: { custom: string } };
  const email = accountEmail(ACCOUNTS["tile-open"][1]);
  const devBefore = psql("select developer_mode::text from users where email = :'email';", { email });
  const tenantId = psql("select id from users where email = :'email';", { email });
  const failed = failuresForBrowser([
    { voiceId: "cedar", style: "warm", language: "fr", error: "mock render error" },
    { voiceId: "retired-mock-voice", style: "warm", language: "fr", error: "mock render error" },
  ]);
  const engines = Object.fromEntries(["openai", "gemini", "xai"].map((e) => [e, { keySet: true, env: "MOCK_KEY", ready: 0, total: 72, orphaned: 0, unrenderable: [], stale: 0 }]));
  const admin = await newSession("fr", 1280);
  try {
    psql("update users set developer_mode = true where email = :'email';", { email });
    await admin.page.route("**/api/voice/samples", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ samples: [], admin: { engines } }) }));
    await admin.page.route("**/api/admin/voice-samples/generate**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generated: 0, failed, remaining: failed.length }) }),
    );
    await signIn(admin.page, "fr", ACCOUNTS.admin[0]);
    await admin.page.goto(`${BASE()}/admin/users/${tenantId}/my-agent?tile=voice`);
    await admin.page.locator('[data-tile-panel="voice"]').waitFor();
    await networkQuiet(admin.page, "#666 admin voice tile");
    // Reception's voice tile is the voice module: its « Réglages développeur » disclosure.
    const dev = admin.page.locator('[data-voice-module] [data-vm-disclosure="developer"] button[aria-expanded]').first();
    await until(`#666 admin: the voice module's « ${L.BR.developerSettings} »`, dev.waitFor());
    await dev.click();
    await admin.page.getByRole("button", { name: fr.AdminVoiceProfile.samplesGenerate, exact: true }).first().click();
    // The module's described samples tail (components/bricks/voice/reception-admin-fields.ts sampleRows): ONE note per
    // failure, id « samples.<engine>.failed.<slug>/<style>/<language> », text « <label> · <style> · <LANG> — <error> ».
    const voices = admin.page.locator('[data-vm-admin-note*=".failed."]');
    await until("#666 admin: the failure line", voices.first().waitFor());
    const lines = (await voices.allTextContents()).map((x) => x.replace(/\s+/g, " ").trim());
    const shown = lines.map((x) => x.split(" · ")[0]);
    assert.deepEqual(shown, ["Noam", fr.Voices.custom], `#666 admin: the server's label, « ${fr.Voices.custom} » only for an unmapped value (${lines.join(" | ")})`);
    for (const [i, x] of lines.entries()) assert.equal(x, `${shown[i]} · warm · FR — mock render error`, `#666 admin: the failure line names the voice, its style, language and error (${x})`);
    await voiceCloseUp(admin.page, "vp1280-fr-666-admin-sample-failure", async () => voices.first().locator("xpath=ancestor::*[@data-vm-admin-described][1]"));
    ok(`#666 admin fr 1280: the sample-failure line reads « ${shown.join(" », « ")} » (server-built labels)`);
  } finally {
    await admin.context.close();
    psql("update users set developer_mode = :'v'::boolean where email = :'email';", { email, v: devBefore });
    assert.equal(psql("select developer_mode::text from users where email = :'email';", { email }), devBefore, "#666: developer mode restored exactly");
  }
}

// ── 5a. The voice tile's viewport: the save dock vs the mic button (--captures only) ──
// VP 16/12: VIEWPORT shots (not full page) at 1280×800 and 390×844, fr, ACCOUNTS["tile-open"][0] as seeded (no
// write), ?tile=voice scrolled so the module's mic button is in view: vp1280-fr-reception-voice-viewport /
// vp390-fr-reception-voice-viewport, both boxes printed. At 1280 the fixed dock's box must NOT intersect the mic
// button's (recorded as a failure); at 390 it is captured and printed only.
async function receptionVoiceViewportCaptures(): Promise<void> {
  const tenant = ACCOUNTS["tile-open"][0];
  for (const w of [1280, 390] as Width[]) {
    const name = `vp${w}-fr-reception-voice-viewport`;
    const { context, page } = await newSession("fr", w);
    try {
      await signIn(page, "fr", tenant);
      await page.goto(`${BASE()}/fr/dashboard/my-agent?tile=voice`);
      const mic = page.locator(`${VOICE_MODULE} [data-vm-test-button]`);
      await until(`${name}: the module's mic button`, mic.waitFor());
      await networkQuiet(page, `${name}: ?tile=voice`);
      await mic.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.mouse.move(0, 0);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const micBox = await mic.boundingBox();
      const dock = saveDock(page);
      const dockBox = (await dock.count()) > 0 && (await dock.first().isVisible()) ? await dock.first().boundingBox() : null;
      await reviewCapture(page, name);
      const fmtBox = (b: { x: number; y: number; width: number; height: number } | null) => (b ? `x ${Math.round(b.x)}–${Math.round(b.x + b.width)} y ${Math.round(b.y)}–${Math.round(b.y + b.height)}` : "none");
      console.log(`capture ${name}: viewport ${w}×${w === 1280 ? 800 : 844}; mic button ${fmtBox(micBox)}; save dock ${fmtBox(dockBox)}`);
      if (w === 1280)
        await step(page, `fr 1280 · the save dock does not cover the voice module's mic button`, async () => {
          assert.ok(micBox, "sensor: the mic button's box");
          const hit = !!dockBox && micBox.x < dockBox.x + dockBox.width && dockBox.x < micBox.x + micBox.width && micBox.y < dockBox.y + dockBox.height && dockBox.y < micBox.y + micBox.height;
          assert.ok(!hit, `the save dock (${fmtBox(dockBox)}) intersects the mic button (${fmtBox(micBox)})`);
          ok(`fr 1280: the save dock (${fmtBox(dockBox)}) does not intersect the mic button (${fmtBox(micBox)})`);
        });
    } catch (e) {
      console.log(`capture missing: ${name}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    } finally {
      await context.close();
    }
  }
}

/** The mock samples the captures plant (warm, fr, as suite 10): the OpenAI recommended voices by name, every Grok voice by our id. */
const RECEPTION_SAMPLE_IDS = [...RECOMMENDED_VOICE_IDS, ...engineVoices("xai").map((v) => v.id)];

/** Plants 1 s of silence per MISSING key only; returns the ids of the rows it inserted (removed after). */
function plantReceptionSamples(): string[] {
  const out = psql(
    `insert into voice_samples (voice_id, style, language, version, audio_pcm, sample_rate)
     select k.voice, 'warm', 'fr', :v, decode(repeat('00', 48000), 'hex'), 24000
       from unnest(string_to_array(:'ids', ',')) as k(voice)
      where not exists (select 1 from voice_samples s where s.voice_id = k.voice and s.style = 'warm' and s.language = 'fr' and s.version = :v)
     returning id;`,
    { v: VOICE_SAMPLE_VERSION, ids: RECEPTION_SAMPLE_IDS.join(",") },
  );
  const ids = out ? out.split("\n").filter(Boolean) : [];
  console.log(`captures: ${ids.length} reception mock sample(s) planted (missing keys only), removed after`);
  return ids;
}

function removeReceptionSamples(rowIds: string[]): void {
  if (rowIds.length) psql(`delete from voice_samples where id::text = any(string_to_array(:'ids', ','));`, { ids: rowIds.join(",") });
}

// ── 7. The reception voice cards (--captures only, never in the default run) ──
// VP 15/12 (#697): each card shows the voice's NAME on the lead line and its gender under it (no
// tone word); « Écouter » stays where it was, under the list. fr / en / he × 390 / 1280 (he = RTL),
// on ACCOUNTS["tile-open"][0]'s receptionist as seeded (no write): /<l>/dashboard/my-agent?tile=voice,
// the voice list scrolled to the top of the viewport. When the list is short (« Voir les N voix »),
// a second shot with it EXPANDED (a click on that button: UI state only, no save).
// Files: vp{w}-{l}-reception-voice-cards(.png | -expanded.png). A failed capture prints
// « capture missing » and never fails the suite.
async function voiceCardCaptures(): Promise<void> {
  const tenant = ACCOUNTS["tile-open"][0];
  for (const l of ["fr", "en", "he"] as Locale[]) {
    const L = locale(l);
    for (const w of WIDTHS) {
      const name = `vp${w}-${l}-reception-voice-cards`;
      const { context, page } = await newSession(l, w);
      try {
        await signIn(page, l, tenant);
        await page.goto(`${BASE()}/${l}/dashboard/my-agent?tile=voice`);
        const panel = page.locator('[data-tile-panel="voice"]');
        await until(`${name}: the voice panel`, panel.waitFor());
        await networkQuiet(page, `${name}: ?tile=voice`);
        // The voice module's cards: the radiogroup holding data-voice-id cards (the gender filter is a radiogroup too).
        const group = panel.locator('[data-voice-module] [role="radiogroup"]:has([data-voice-id])').first();
        await until(`${name}: the voice list`, group.waitFor());
        // The list's heading (« Voix ») and its gender filter sit just above the radiogroup: start there.
        const top = group.locator("..");
        await top.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
        await page.mouse.move(0, 0);
        const cards = await group.locator('[role="radio"][data-voice-id]').count();
        const listen = panel.locator("[data-voice-module] [data-voice-listen]").first();
        const listenInView = (await listen.count()) > 0 && (await listen.isVisible()) && (await listen.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
        await reviewCapture(page, name);
        console.log(`capture ${name}: ${accountEmail(tenant)}'s receptionist as seeded (no write), ?tile=voice, the list at the top; ${cards} voice cards; « ${L.VB.listen} » ${listenInView ? "in view" : "below the fold"}`);
        const more = panel.locator('[data-voice-module] [data-voice-show-all][aria-expanded="false"]').first();
        if ((await more.count()) > 0) {
          await more.click();
          await until(`${name}: the list expanded`, panel.locator('[data-voice-module] [data-voice-show-all][aria-expanded="true"]').first().waitFor());
          await top.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
          await page.mouse.move(0, 0);
          const all = await group.locator('[role="radio"][data-voice-id]').count();
          await reviewCapture(page, `${name}-expanded`, { fullPage: true });
          console.log(`capture ${name}-expanded: the same page after a click on the module's show-all button (UI only, no save); ${all} voice cards; full page`);
        } else console.log(`capture ${name}: the list is not collapsed (no show-all button): no -expanded shot`);
      } catch (e) {
        console.log(`capture missing: ${name}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      } finally {
        await context.close();
      }
    }
  }
}

// ── 7b. The connectors list's unreachable line, per role (--captures only, never in the default run) ──
// VP 14/12 (#697): under an unreachable connector the reception list says what the CALLER gets, by the
// connector's role: lead « Tamara répond seule en attendant. », voice « Tamara s'excuse auprès de
// l'appelant en attendant. ». The page is /<l>/dashboard/agent (« Connecter vos agents »), on
// ACCOUNTS["tile-open"][0], made to OWN connect and to hold ONE unreachable connector, BY SQL on the
// run's throwaway DB (mock data, as suite 93's agentSql):
//   users.products = { base: reception_multi, addons: [connect] } (the menu's « owned »; with prod's
//     CLIENT_AGENT=all, scripts/lib/prod-switches.mjs, the page shows the connectors list);
//   a phone_numbers row in the reserved +33 1 99 00 range (no_number would win otherwise);
//   a connector: an example.com address, a MOCK plain secret (no_secret would win otherwise), enabled,
//     a FAILED last test (last_test_at = now(), last_test_ok = false) → state « unreachable »
//     (lib/connectors/state.ts); mode 'lead', then 'voice'.
// Everything is put back in the finally (the connector and the number deleted, users.products as read).
// fr × 390 / 1280 + en 390. Each shot ASSERTS (fails the suite, captures runs only) that the role's
// sentence is the ONE red line and is visible, and that the other role's sentence is absent, so a
// capture can never silently show the wrong state.
// Files: vp{w}-{l}-reception-connector-unreachable-{lead|voice}.png.
const CONNECTOR_NUMBER = "+33199000925";
async function connectorUnreachableCaptures(): Promise<void> {
  const email = accountEmail(ACCOUNTS["tile-open"][0]);
  const copy = (l: Locale) =>
    (JSON.parse(readFileSync(path.join(__dirname, "..", "..", "..", "messages", `${l}.json`), "utf8")) as { ConnectorsList: { unreachableByRole: Record<"lead" | "voice", string> } }).ConnectorsList.unreachableByRole;
  const productsBefore = psql("select coalesce(products::text, '') from users where email = :'email';", { email });
  try {
    psql(`update users set products = '{"base": "reception_multi", "addons": ["connect"]}'::jsonb where email = :'email';`, { email });
    psql(
      "insert into phone_numbers (user_id, phone_number, country_code) select id, :'num', 'FR' from users where email = :'email' on conflict (phone_number) do nothing;",
      { email, num: CONNECTOR_NUMBER },
    );
    psql(
      `insert into connectors (user_id, name, url, mode, secret, enabled, phone_number_id, last_test_at, last_test_ok)
       select u.id, 'Agent exemple', 'https://agent.example.com/reception', 'lead', 'browser-mock-secret-not-real', true, p.id, now(), false
         from users u join phone_numbers p on p.user_id = u.id and p.phone_number = :'num'
        where u.email = :'email';`,
      { email, num: CONNECTOR_NUMBER },
    );
    for (const mode of ["lead", "voice"] as const) {
      psql("update connectors set mode = :'mode', last_test_at = now(), last_test_ok = false where user_id = (select id from users where email = :'email') and deleted_at is null;", { email, mode });
      for (const [l, w] of [["fr", 390], ["fr", 1280], ["en", 390], ["he", 390]] as [Locale, Width][]) {
        const name = `vp${w}-${l}-reception-connector-unreachable-${mode}`;
        const want = copy(l)[mode];
        const other = copy(l)[mode === "lead" ? "voice" : "lead"];
        const { context, page } = await newSession(l, w);
        try {
          await signIn(page, l, ACCOUNTS["tile-open"][0]);
          await page.goto(`${BASE()}/${l}/dashboard/agent`);
          await networkQuiet(page, `${name}: /dashboard/agent`);
          const card = page.locator('[data-connector][data-state="unreachable"]');
          assert.equal(
            await card.count(),
            1,
            `${name}: ONE unreachable connector card on /${l}/dashboard/agent (the list shows only when the account owns connect AND CLIENT_AGENT=all: run with prod's switches)`,
          );
          const note = card.locator("[data-unreachable-note]");
          assert.equal(await note.count(), 1, `${name}: one red line under the pill`);
          assert.equal(await note.getAttribute("data-unreachable-note"), mode, `${name}: the line is the ${mode} role's`);
          assert.equal((await note.innerText()).trim(), want, `${name}: the ${mode} sentence`);
          await note.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
          await page.mouse.move(0, 0);
          assert.ok(await note.isVisible(), `${name}: the line is visible`);
          assert.ok(!(await page.locator("body").innerText()).includes(other), `${name}: the other role's sentence is absent`);
          ok(`${name}: the ${mode} line « ${want} » is the one red line, visible; the other role's « ${other} » is absent`);
          await reviewCapture(page, name);
          console.log(
            `capture ${name}: state by SQL on the throwaway DB: ${email} owns connect (users.products), one connector (mode ${mode}, number ${CONNECTOR_NUMBER}, mock secret, a failed last test → unreachable)`,
          );
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    psql("delete from connectors where user_id = (select id from users where email = :'email');", { email });
    psql("delete from phone_numbers where phone_number = :'num' and user_id = (select id from users where email = :'email');", { email, num: CONNECTOR_NUMBER });
    if (productsBefore === "") psql("update users set products = null where email = :'email';", { email });
    else psql("update users set products = :'p'::jsonb where email = :'email';", { email, p: productsBefore });
  }
}

// ── 8. The sample agent's address row, its note, the saved marker (--captures only, never in the default run) ──
// On /<l>/dashboard/agent#client-agent (the hash opens the editor), ACCOUNTS["tile-open"][0] made to own
// connect (users.products, as 7b), fr + he × 390 / 1280. Three states, each ASSERTED visible before its shot:
//   (1) empty address field → the suggestion row ([data-sample-agent-slot]) → vp{w}-{l}-reception-sample-row;
//   (2) « Utiliser » ([data-sample-agent-use]) → the field holds SAMPLE_AGENT_URL, the note
//       ([data-sample-agent-note]) → vp{w}-{l}-reception-sample-note (scrolled to the centre);
//   (3) SAVED: agent_configs.tools_config.clientAgent.url = SAMPLE_AGENT_URL by SQL, reload → the marker
//       ([data-sample-agent-marker]) → vp{w}-{l}-reception-sample-marker.
// users.products and agent_configs.tools_config are read first and put back in the finally.
async function sampleAddressCaptures(): Promise<void> {
  const email = accountEmail(ACCOUNTS["tile-open"][0]);
  const productsBefore = psql("select coalesce(products::text, '') from users where email = :'email';", { email });
  const toolsBefore = psql("select coalesce(tools_config::text, '') from agent_configs where user_id = (select id from users where email = :'email');", { email });
  // GET /api/dashboard/tools shows the brick only for a VALID stored tools_config (lib/tools/store.ts parseTools is
  // strict: every capability object and every key; a partial value is dropped for the derived defaults, whose
  // clientAgent is OFF). So the write is a FULL Tools value: the stored one when it has every capability, else
  // the defaults of lib/tools/adapters.ts toolsFromTileToggles; only clientAgent is set. enabled=true is what
  // shows the brick under prod's SITES_LIVE=vox (a reception non-admin account is not OFFERED the legacy card,
  // lib/connectors/legacy.ts legacyCardOffered; app/api/dashboard/tools/route.ts:120).
  const fullTools = (url: string): string => {
    let base: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(toolsBefore) as Record<string, unknown>;
      if (["booking", "contacts", "transfer", "orders"].every((k) => parsed[k] && typeof parsed[k] === "object")) base = parsed;
    } catch {
      base = null;
    }
    return JSON.stringify({
      version: 1,
      booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
      contacts: { enabled: true },
      transfer: { enabled: true, when: "always" },
      orders: { enabled: false, ask: "" },
      ...(base ?? {}),
      clientAgent: { enabled: true, url, mode: "lead", secret: null },
    });
  };
  const setSaved = (url: string | null) => {
    psql("update agent_configs set tools_config = :'t'::jsonb where user_id = (select id from users where email = :'email');", { email, t: fullTools(url ?? "") });
  };
  try {
    psql(`update users set products = '{"base": "reception_multi", "addons": ["connect"]}'::jsonb where email = :'email';`, { email });
    for (const l of ["fr", "he"] as Locale[]) {
      for (const w of [390, 1280] as Width[]) {
        const pre = `vp${w}-${l}-reception-sample`;
        const { context, page } = await newSession(l, w);
        try {
          await signIn(page, l, ACCOUNTS["tile-open"][0]);
          const open = async (what: string) => {
            // goto() to the URL the page is ALREADY on (same path + hash) is a same-document no-op: no reload, the
            // served tools stay stale. A real reload when we are already there.
            const target = `${BASE()}/${l}/dashboard/agent#client-agent`;
            const reloaded = page.url() === target;
            console.log(`${pre}: ${what}: ${reloaded ? "page.reload()" : "page.goto()"}`);
            if (reloaded) await page.reload();
            else await page.goto(target);
            await networkQuiet(page, `${pre}: ${what}`);
          };
          // What is on screen, in one line (so a failure explains itself): the editor, the address field, the hints.
          const screen = async (what: string) => {
            const st = await page.evaluate(() => ({
              url: location.pathname + location.hash,
              brick: document.querySelectorAll("#client-agent").length,
              loading: document.querySelectorAll("[data-connector-editor] [aria-busy=true]").length,
              editor: document.querySelectorAll("[data-connector-editor]").length,
              field: (document.querySelector("#client-agent input[type=url], #client-agent input[type=text]") as HTMLInputElement | null)?.value ?? "<no field>",
              slot: document.querySelectorAll("[data-sample-agent-slot]").length,
              note: document.querySelectorAll("[data-sample-agent-note]").length,
              marker: document.querySelectorAll("[data-sample-agent-marker]").length,
            }));
            // The server's own answer for this session (never the secret): why the brick shows or not.
            const api = await page.evaluate(async () => {
              const r = await fetch("/api/dashboard/tools");
              const j = (await r.json().catch(() => null)) as { clientAgentTool?: { visible?: boolean; offOnly?: boolean }; tools?: { clientAgent?: { enabled?: boolean; url?: string } } } | null;
              return { status: r.status, visible: j?.clientAgentTool?.visible, offOnly: j?.clientAgentTool?.offOnly, enabled: j?.tools?.clientAgent?.enabled, hasUrl: Boolean(j?.tools?.clientAgent?.url), url: j?.tools?.clientAgent?.url ?? null };
            });
            console.log(`${pre}: ${what}: on screen ${JSON.stringify(st)}; GET /api/dashboard/tools ${JSON.stringify(api)}; stored url === SAMPLE_AGENT_URL: ${api.url === SAMPLE_AGENT_URL}`);
          };
          // The editor opens in an effect AFTER hydration (hash → setTimeout): wait for the element, never read it at once.
          const visible = async (sel: string, what: string) => {
            const el = page.locator(sel);
            await el.first().waitFor({ state: "visible", timeout: 10_000 }).catch(() => undefined);
            await screen(what);
            assert.ok((await el.count()) === 1 && (await el.isVisible()), `${pre}: ${what} (${sel}) is not visible (one match expected; the account must own connect and CLIENT_AGENT=all, and the address must be empty)`);
            return el;
          };
          // (1) empty field: the suggestion row.
          setSaved(null);
          await open("empty field");
          const row = await visible("[data-sample-agent-slot]", "the suggestion row");
          await row.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
          await page.mouse.move(0, 0);
          await reviewCapture(page, `${pre}-row`);
          // (2) « Utiliser »: the field holds the sample, the note shows.
          await page.locator("[data-sample-agent-use]").click();
          const note = await visible("[data-sample-agent-note]", "VP's note after « Utiliser »");
          const held = await page.locator("[data-sample-agent-note]").evaluate((el) => el.closest("div")?.querySelector("input")?.value ?? "");
          assert.equal(held, SAMPLE_AGENT_URL, `${pre}: the field holds the sample address after « Utiliser »`);
          await note.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
          await page.mouse.move(0, 0);
          await reviewCapture(page, `${pre}-note`);
          // (3) saved: the marker.
          setSaved(SAMPLE_AGENT_URL);
          await open("saved sample");
          const marker = await visible("[data-sample-agent-marker]", "the saved « Agent de démo » marker");
          await marker.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
          await page.mouse.move(0, 0);
          await reviewCapture(page, `${pre}-marker`);
          ok(`${pre}: row, note and marker visible and captured`);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    if (toolsBefore === "") psql("update agent_configs set tools_config = null where user_id = (select id from users where email = :'email');", { email });
    else psql("update agent_configs set tools_config = :'t'::jsonb where user_id = (select id from users where email = :'email');", { email, t: toolsBefore });
    if (productsBefore === "") psql("update users set products = null where email = :'email';", { email });
    else psql("update users set products = :'p'::jsonb where email = :'email';", { email, p: productsBefore });
  }
}

// ── 9. Q2 (VP 17/12) reception captures (--captures only, never in the default run) ──
// Each shot ASSERTS its state (a failure is RECORDED: captures runs only), fr, on ACCOUNTS["tile-open"][0]'s
// /fr/dashboard/my-agent?tile=voice, with the mock samples section 5 planted. Files (the suite's prefix +):
//   q2-refusal-reception-{1280,390}       a save REFUSED, intercepted IN THE TEST ONLY (page.route answers the PUT
//                                          400 { error: "invalid_voice_config", fields: ["voice.patience"] }, nothing
//                                          reaches the server): « Patience avant de répondre » aria-invalid, described
//                                          by its sentence, FOCUSED, « Plus de réglages » open, no generic sentence;
//   q2-filter-female-reception-{1280,390} (+ -expanded) the list filtered to « Féminine », its « Voir les N voix
//                                          féminines », then expanded: every card shown is female;
//   q2-playing-reception-1280             a card PLAYING: data-state « playing », the stop icon's name, the
//                                          progress ring (the audio paused right there by a test hook, so the shot
//                                          holds the state; then stopped);
//   q2-voice-once-reception-1280          the open tile: the header names the voice, the summary line does not;
/**
 * Test-only (VP 17/12): hold a PLAYING sample at a mid point for the shot: each live audio is paused at its first
 * timeupdate past 30 % of its duration (in the page, so no tick is missed; capped at 8 s, never hangs), then the
 * module's ring is read until it shows 20–80 %.
 */
async function holdAtForty(page: Page, audios: "__q2Audios" | "__vmAudios", ring: Locator): Promise<number> {
  await page.evaluate(async (key) => {
    const live = ((window as unknown as Record<string, HTMLMediaElement[] | undefined>)[key] ?? []).filter((a) => !a.paused && (a.getAttribute("src") ?? "") !== "");
    const held = live.map(
      (a) =>
        new Promise<void>((resolve) => {
          const check = () => {
            if (Number.isFinite(a.duration) && a.duration > 0 && a.currentTime / a.duration >= 0.3) {
              a.removeEventListener("timeupdate", check);
              a.pause();
              resolve();
            }
          };
          a.addEventListener("timeupdate", check);
          check();
        }),
    );
    await Promise.race([Promise.all(held), new Promise((r) => setTimeout(r, 8000))]);
  }, audios);
  return (await waitUntil("the ring between 20 and 80 %", async () => {
    const v = Number(await ring.getAttribute("data-vm-listen-progress"));
    return v >= 20 && v <= 80 ? v : null;
  }))!;
}

const Q2_AUDIO_HOOK = `(() => {
  const P = HTMLMediaElement.prototype;
  const play = P.play;
  window.__q2Audios = [];
  P.play = function () { if (!window.__q2Audios.includes(this)) window.__q2Audios.push(this); return play.call(this); };
})();`;

// The page's panel says the live test is unavailable, whole at 320 px, in the three languages. The line is the
// one shown when a test ends before the agent spoke (when it shows: live-test-early-end.test.ts); here the token
// route, answered IN THE TEST ONLY, brings it up without a room.
async function liveTestUnavailableLine(): Promise<void> {
  const tenant = ACCOUNTS["tile-open"][0];
  for (const l of ["fr", "en", "he"] as const) {
    const name = `live-test-unavailable-reception-${l}-320`;
    const { context, page } = await newSession(l, 390);
    try {
      await page.setViewportSize({ width: 320, height: 640 });
      await signIn(page, l, tenant);
      await step(page, `${name}: the sentence, not cut, no sideways scroll`, async () => {
        await page.route("**/api/live-test/token", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "unavailable" }) }));
        await page.goto(`${BASE()}/${l}/dashboard/my-agent`);
        await until(`${name}: the panel`, page.locator("#live-test button").first().waitFor());
        await networkQuiet(page, name);
        await page.locator("#live-test button").first().click();
        const line = page.locator('#live-test [role="log"] [role="alert"]');
        await until(`${name}: the line`, line.waitFor());
        const want = (JSON.parse(readFileSync(path.resolve(__dirname, "..", "..", "..", "messages", `${l}.json`), "utf8")) as { LiveTest: { errors: { unavailable: string } } }).LiveTest.errors.unavailable;
        assert.equal((await line.textContent())?.trim(), want, "the sentence of this language");
        const fit = await line.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return { inside: r.left >= 0 && r.right <= innerWidth, cut: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight, sideways: document.documentElement.scrollWidth - innerWidth };
        });
        assert.deepEqual(fit, { inside: true, cut: false, sideways: 0 }, "whole, inside the page");
        await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await reviewCapture(page, name);
        ok(`${name}: « ${want} », whole at 320`);
      });
    } finally {
      await context.close();
    }
  }
}

async function q2ReceptionCaptures(): Promise<void> {
  const tenant = ACCOUNTS["tile-open"][0];
  const M = VOICE_MODULE_MESSAGES.fr;
  const open = async (w: Width, hook = false) => {
    const s = await newSession("fr", w);
    if (hook) await s.context.addInitScript(Q2_AUDIO_HOOK);
    await signIn(s.page, "fr", tenant);
    await s.page.goto(`${BASE()}/fr/dashboard/my-agent?tile=voice`);
    await until("q2: the voice module", s.page.locator(VOICE_MODULE).waitFor());
    await networkQuiet(s.page, "q2: ?tile=voice");
    return s;
  };
  const cardGroup = (page: Page) => page.locator(`${VOICE_MODULE} [data-voice-cards] [role="radiogroup"]:has([data-voice-id])`);

  // ── The refusal, ON the control, focused ──
  for (const w of WIDTHS) {
    const name = `q2-refusal-reception-${w}`;
    const { context, page } = await open(w);
    try {
      await step(page, `${name}: a refused save marks « patience » and focuses it`, async () => {
        let intercepted = 0;
        await page.route("**/api/dashboard/config", (route) => {
          if (route.request().method() !== "PUT") return route.continue();
          intercepted++;
          return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "invalid_voice_config", fields: ["voice.patience"] }) });
        });
        // An edit (another card) makes the form dirty, then the dock saves.
        await cardGroup(page).locator('[role="radio"][aria-checked="false"]').first().click();
        await saveButton(page).click();
        const line = page.locator(`${VOICE_MODULE} [data-vm-field-error="patience"]`);
        await until(`${name}: the patience sentence`, line.waitFor());
        const slider = page.locator(`${VOICE_MODULE} [data-vm-field="patience"] input[type="range"]`);
        await waitUntil(`${name}: the patience slider focused`, () => slider.evaluate((el) => document.activeElement === el));
        const read = await slider.evaluate((el) => {
          // The danger token resolved in the control's own scope (a probe), against its drawn border.
          const probe = document.createElement("span");
          probe.style.color = "var(--vm-danger)";
          el.parentElement!.appendChild(probe);
          const danger = getComputedStyle(probe).color;
          probe.remove();
          return {
            invalid: el.getAttribute("aria-invalid"),
            describedBy: el.getAttribute("aria-describedby") ?? "",
            vmInvalid: el.getAttribute("data-vm-invalid"),
            forceRing: el.getAttribute("data-vm-force-ring"),
            // A native range paints no border: the danger mark is its holder's outline (voice-module.css).
            border: getComputedStyle(el.parentElement!).outlineColor,
            borderWidth: getComputedStyle(el).borderTopWidth,
            outline: getComputedStyle(el).outlineStyle,
            danger,
          };
        });
        const lineId = await line.getAttribute("id");
        assert.equal(intercepted, 1, "the PUT was answered by the test's route (nothing reached the server)");
        assert.equal(read.invalid, "true", "the slider is aria-invalid");
        assert.ok(lineId && read.describedBy.split(" ").includes(lineId), `the slider is described by its sentence (${read.describedBy})`);
        assert.equal((await line.textContent())?.trim(), VOICE_FIELD_SENTENCES.patience.fr, "the sentence is the module's");
        // VP 17/12: visible WITHOUT :focus-visible: the error border (data-vm-invalid, the danger token) + the forced ring.
        assert.equal(read.vmInvalid, "", "data-vm-invalid on the slider");
        assert.equal(read.border, read.danger, `the slider's field is outlined in the danger token (${read.border} vs ${read.danger})`);
        assert.equal(read.forceRing, "", "data-vm-force-ring set by the refusal's focus move");
        assert.equal(read.outline, "solid", "the forced ring is drawn (outline solid)");
        assert.equal(await page.locator('[data-vm-disclosure="more"] > h3 > button').getAttribute("aria-expanded"), "true", "« Plus de réglages » opened");
        const generic = locale("fr").DC.errVoiceSave;
        assert.equal(await saveDock(page).getByText(generic, { exact: true }).count(), 0, "every id placed: no generic sentence");
        // The form is dirty here: the dock says unsaved, the module draws no « Non enregistré » tag of its own (VP: once).
        assert.equal(await page.locator(`${VOICE_MODULE} [data-vm-summary-unsaved], ${VOICE_MODULE} [data-vm-summary]`).count(), 0, "no module summary / unsaved tag");
        await page.mouse.move(0, 0);
        await reviewCapture(page, name);
        ok(`${name}: PUT intercepted (400 voice.patience) → slider aria-invalid + data-vm-invalid (its field outlined ${read.border} = --vm-danger), described by « ${VOICE_FIELD_SENTENCES.patience.fr} », focused with the forced ring, its disclosure open, no generic`);
        await page.unroute("**/api/dashboard/config");
      });
    } finally {
      await context.close();
    }
  }

  // ── The live test refused for the account's state (22/12): the token route answered IN THE TEST ONLY ──
  for (const w of WIDTHS) {
    const name = `mic-trial_ended-reception-${w}`;
    const { context, page } = await open(w);
    try {
      await step(page, `${name}: the true cause on the module's card, then on the page's own panel`, async () => {
        await page.route("**/api/live-test/token", (route) => route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "trial_ended" }) }));
        const fact = TEST_CARD_MESSAGES.fr.account.trial_ended.fact;
        await page.locator(`${VOICE_MODULE} [data-vm-test-button]`).click();
        const line = page.locator(`${VOICE_MODULE} [data-vm-test] [role="alert"]`);
        await until(`${name}: the callout`, line.waitFor());
        assert.ok(((await line.textContent()) ?? "").trim().startsWith(fact), "the module says the trial is over");
        await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await reviewCapture(page, name);
        await page.goto(`${BASE()}/fr/dashboard/my-agent`);
        await until(`${name}: the page's panel`, page.locator("#live-test button").first().waitFor());
        await networkQuiet(page, `${name}: panel`);
        await page.locator("#live-test button").first().click();
        const panel = page.locator('#live-test [role="alert"]');
        await until(`${name}: the panel's line`, panel.waitFor());
        assert.ok(((await panel.textContent()) ?? "").trim().startsWith(fact), "the panel says the same");
        await panel.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await reviewCapture(page, `${name}-panel`);
        ok(`${name}: the module and the page's panel say « ${fact} »`);
      });
    } finally {
      await context.close();
    }
  }

  // ── The list filtered to « Féminine », its count, expanded ──
  for (const w of WIDTHS) {
    const name = `q2-filter-female-reception-${w}`;
    const { context, page } = await open(w);
    try {
      await step(page, `${name}: « ${M.genderFemale} » + « Voir les N voix féminines » → expanded, all female`, async () => {
        await page.locator(`${VOICE_MODULE} [data-voice-filter] [role="radio"][data-id="female"]`).click();
        const more = page.locator(`${VOICE_MODULE} [data-voice-show-all]`);
        await until(`${name}: the show-all button`, more.waitFor());
        const label = (await more.textContent())?.trim() ?? "";
        const m = new RegExp(`^${M.allVoicesFemale.replace("{count}", "(\\d+)")}$`).exec(label);
        assert.ok(m, `the button reads « ${M.allVoicesFemale} » (got « ${label} »)`);
        const top = cardGroup(page).locator("..");
        await top.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
        await page.mouse.move(0, 0);
        await reviewCapture(page, name);
        await more.click();
        await until(`${name}: expanded`, page.locator(`${VOICE_MODULE} [data-voice-show-all][aria-expanded="true"]`).waitFor());
        const labels = await cardGroup(page).locator('[role="radio"][data-voice-id]').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
        assert.equal(labels.length, Number(m![1]), `expanded: ${m![1]} cards (got ${labels.length})`);
        assert.ok(labels.every((x) => x.endsWith(`, ${M.genderFemale}`)), `every card is female (${labels.join(" | ")})`);
        await top.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
        await page.mouse.move(0, 0);
        await reviewCapture(page, `${name}-expanded`);
        ok(`${name}: « ${label} » → ${labels.length} female cards`);
      });
    } finally {
      await context.close();
    }
  }

  // ── A card playing, the voice named once ──
  {
    const { context, page } = await open(1280, true);
    try {
      await step(page, "q2-playing-reception-1280: a card PLAYING (stop + progress ring)", async () => {
        const listen = page.locator(`${VOICE_MODULE} [data-voice-listen]`).first();
        await until("q2: an « Écouter » (samples planted)", listen.waitFor());
        await listen.click();
        await waitUntil("q2: the toggle reads « playing » with its ring", async () => (await listen.getAttribute("data-state")) === "playing" && (await listen.locator("[data-vm-listen-progress]").count()) === 1);
        // Hold the state for the shot mid-sample (test only: paused past 30 %; the player still shows it playing).
        const at = await holdAtForty(page, "__q2Audios", listen.locator("[data-vm-listen-progress]"));
        assert.equal(await listen.getAttribute("data-state"), "playing", "still « playing » for the shot");
        const nameAttr = (await listen.getAttribute("aria-label")) ?? "";
        assert.ok(nameAttr.startsWith(M.stopListen.split("{name}")[0]), `the toggle is named « ${M.stopListen} » (got « ${nameAttr} »)`);
        await listen.evaluate((el) => el.closest("[data-voice-card]")?.scrollIntoView({ block: "center", behavior: "instant" }));
        await page.mouse.move(0, 0);
        await reviewCapture(page, "q2-playing-reception-1280");
        ok(`q2-playing-reception-1280: « ${nameAttr} », data-state playing, the ring at ${at} % (held 20–80)`);
        await listen.click();
      });
      await step(page, "q2-voice-once-reception-1280: the header names the voice, the summary does not", async () => {
        await page.goto(`${BASE()}/fr/dashboard/my-agent?tile=voice`);
        await until("q2: the voice module", page.locator(VOICE_MODULE).waitFor());
        await networkQuiet(page, "q2: voice once");
        const checked = ((await cardGroup(page).locator('[role="radio"][aria-checked="true"]').getAttribute("aria-label")) ?? "").split(",")[0].trim();
        assert.ok(checked, "a card is checked");
        const header = ((await page.locator('[data-tile-panel="voice"] [data-tile-heading] p').first().textContent()) ?? "").trim();
        const parts = await page.locator(`${VOICE_MODULE} [data-vm-summary-part]`).allTextContents();
        assert.ok(header.startsWith(`${checked} · `), `the header is the module's string, the voice first (« ${header} »)`);
        assert.doesNotMatch(header, /féminine|masculine/i, "no gender in the header (VP)");
        assert.deepEqual(parts, [], `no in-panel summary line: every part is on its own row (${JSON.stringify(parts)})`);
        await page.locator('[data-tile-panel="voice"]').evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
        await page.mouse.move(0, 0);
        await reviewCapture(page, "q2-voice-once-reception-1280");
        ok(`q2-voice-once-reception-1280: header « ${header} », summary ${JSON.stringify(parts)}`);
      });
    } finally {
      await context.close();
    }
  }

  // ── q2-grok-account-reception-1280: a Grok account whose STORED voice is « liat » (OpenAI's voice-101) ──
  // State by SQL on the run's throwaway DB (agent_configs: realtime_provider 'xai', voice_config NULL, the voice
  // column 'marin' = liat), every column put back + asserted in the finally. ASSERTED: the checked card, the voice
  // tile's header subtitle and the hero's « Voix » value name the SAME served voice, and « Liat » is nowhere in the
  // tile or the header. They differing is the contradiction VP asks about: the step then FAILS with all three.
  {
    const email = accountEmail(tenant);
    const where = "user_id = (select id from users where email = :'email')";
    const cols = "coalesce(realtime_provider, '<<NULL>>') || E'\\t' || voice || E'\\t' || coalesce(voice_config::text, '<<NULL>>')";
    const before = psql(`select ${cols} from agent_configs where ${where};`, { email });
    const [rp, vc, cfg] = before.split("\t");
    const { context, page } = await newSession("fr", 1280);
    try {
      await signIn(page, "fr", tenant);
      psql(`update agent_configs set realtime_provider = 'xai', voice = 'marin', voice_config = null where ${where};`, { email });
      await step(page, "q2-grok-account-reception-1280: card, tile header and hero name the SAME served voice, never « Liat »", async () => {
        const served = await page.evaluate(async () => (await fetch("/api/dashboard/config", { cache: "no-store" })).json());
        assert.equal(served.voiceConfig?.voiceId, "liat", `the stored voice is liat (served voiceConfig.voiceId ${served.voiceConfig?.voiceId})`);
        await page.goto(`${BASE()}/fr/dashboard/my-agent?tile=voice`);
        await until("q2 grok: the voice module", page.locator(VOICE_MODULE).waitFor());
        await networkQuiet(page, "q2 grok: ?tile=voice");
        const card = ((await cardGroup(page).locator('[role="radio"][aria-checked="true"]').getAttribute("aria-label")) ?? "").split(",")[0].trim();
        const header = ((await page.locator('[data-tile-panel="voice"] [data-tile-heading] p').first().textContent()) ?? "").trim();
        const tileText = (await page.locator('[data-tile-panel="voice"]').innerText()) ?? "";
        await page.locator('[data-tile-panel="voice"]').evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
        await page.mouse.move(0, 0);
        await reviewCapture(page, "q2-grok-account-reception-1280");
        await page.goto(`${BASE()}/fr/dashboard/reception`);
        const label = page.getByText(locale("fr").DC.heroVoiceLabel, { exact: true }).first();
        await until("q2 grok: the hero's « Voix »", label.waitFor());
        const hero = ((await label.locator("xpath=following-sibling::p[1]").textContent()) ?? "").trim();
        const three = `card « ${card} », tile header « ${header} », hero « ${hero} »`;
        assert.ok(card && header.split(" · ")[0] === card && hero.split(" · ")[0] === card, `the three differ: ${three}`);
        assert.ok(!/\bLiat\b/.test(tileText) && !/\bLiat\b/.test(header) && !/\bLiat\b/.test(hero), `« Liat » shows somewhere: ${three}`);
        ok(`q2-grok-account-reception-1280: xai + stored liat → ${three}; « Liat » nowhere`);
      });
    } finally {
      await context.close();
      psql(`update agent_configs set realtime_provider = nullif(:'rp', '<<NULL>>'), voice = :'v', voice_config = nullif(:'c', '<<NULL>>')::jsonb where ${where};`, { rp, v: vc, c: cfg, email });
      assert.equal(psql(`select ${cols} from agent_configs where ${where};`, { email }), before, "q2 grok: agent_configs put back exactly");
    }
  }

  // (No « voix équivalente » shot on reception: Q2 found its language case unreachable there, so the adapter emits
  // no voice note; vox's line is unchanged. See the Q2 report.)
}

// EVERY FOCUSABLE ELEMENT SHOWS A FOCUS SIGN OF >= 3:1 AGAINST ITS OWN
// SURFACE (VP decision 09/12, option B: the base fallback is in @layer base,
// so outline-none wins and each control's own ring is its focus sign; the one
// definition, app/globals.css: a teal OUTLINE ring + a white band drawn as
// Tailwind's ring-offset shadow, for the fallback and `focus-visible:focus-ring`).
//
// On the public landing, sign-in and sign-up (signed out, keys "public: …"),
// then the main tenant pages (reception, my-agent + its 6 tenant tiles, calls,
// clients, billing, settings), fr × 1280, and an RTL subset in he × 1280
// (HE_TENANT_PAGES / HE_PUBLIC_PAGES below, the 5-min ceiling): real Tab presses from the top
// of each page through every focusable element; each one's sign is measured
// in pixels (scripts/tests/browser/focus-measure.ts: focused vs blurred, each
// changed pixel against the same pixel unfocused, WCAG contrast, sRGB) and
// must cover SIGN_SHARE of its perimeter at >= 3:1. The shared header /
// sidebar is measured once per locale. Failures not in
// focus-visible-known-failures.ts → red; that list only shrinks.
//
// Presence controls first (the sensor must SEE a failure and a pass), probes
// planted on a white card and on the scan dialog's REAL indigo → violet
// gradient header (the scan answered by stubScan):
//   - the colour parser (lab / oklch / … → sRGB);
//   - the OLD pink outline (#db2777, no band) on violet → FAILS (the measured
//     pink-on-violet ✗, ~1.2:1);
//   - the fallback (a plain button) on white and on violet → PASSES, with a
//     teal outline AND the white band in its computed style;
//   - the fallback + `shadow-sm` (no outline-none) on white and on violet →
//     PASSES: the band survives a Tailwind shadow class;
//   - the fallback + a box-shadow written outside Tailwind (inline) → the band
//     is LOST, by construction: on white it PASSES (teal ring alone), on violet
//     it FAILS, named "teal only": the known degradation, never a pass;
//   - `focus-visible:focus-ring` on an outline-none button on violet → PASSES;
//   - outline-none and nothing else → no sign at all.
//
// The he 390 save-dock walk and (c) landings (fr 390) are the NAMED PASS
// `save-dock` (scripts/lib/browser-passes.mjs, VP 15/12): the default run
// skips each with one line naming the pass (the fr 390 save-dock walk stays);
// `--pass save-dock` runs them alone (none of the default sections above).
import {
  accountEmail,
  ACCOUNTS,
  assert,
  BASE,
  captureForReview,
  dirtyForm,
  locale,
  newSession,
  notCoveredBy,
  ok,
  openBusinessTile,
  probeScanLimit,
  runSuite,
  saveButton,
  saveDock,
  signIn,
  until,
  type Locale,
} from "./helpers";
import { KNOWN_FOCUS_SIGNS, parseSignBaseline, STEP1_BASELINE_90 } from "./focus-visible-known-failures";
import { fmtSign, installSrgb, signListProblems, tabWalk } from "./focus-measure";
import { pageReady, presence, sessionEmail } from "./focus-probes";
import { landingProblems, type VariantLandings } from "./landing-equal";
import { FitReport } from "./width-fit";
import type { Page } from "playwright-core";
import { focusVisibleDockRuns, movedSkipLine, runsDefault, runsPass } from "../../lib/browser-passes.mjs";

const LOCALES: Locale[] = ["fr", "he"];
/**
 * The tenant's tiles on « Mon agent » (config/sections.ts). NOT "prompt": it
 * is admin-only, so for this TENANT account ?tile=prompt opens no panel and
 * the page is /my-agent again (every run: its dock walk ended on the tile
 * grid's last button, « Canaux », where every other tile ends in its panel;
 * its landing read scrollY 0): a duplicate page, dropped 10/12.
 */
const TILES = ["voice", "persona", "business", "tools", "notifs", "channels"];
const PAGES = [
  "reception",
  "my-agent",
  ...TILES.map((t) => `my-agent?tile=${t}`),
  "calls",
  "clients",
  "billing",
  "settings",
];

/**
 * The VP's FULL-VIEWPORT captures at 390 × 844 (not element crops), each with
 * a control focused by real Tab presses, the page around it: written only
 * when the run gives a captures folder (helpers.ts capture: never committed),
 * named vp390-context-<page>-<locale>. CAPTURES ONLY: a target not reached is
 * a printed note, never a check, so the suite's verdict does not depend on them.
 */
async function vpContextCaptures(tenantAccount: number): Promise<void> {
  void tenantAccount;
  const shots: { page: string; l: Locale; path: string; target: string; admin?: boolean }[] = [
    { page: "signup", l: "fr", path: "/fr/signup", target: 'form button[type="submit"]:not([name])' },
    { page: "signup", l: "he", path: "/he/signup", target: 'form button[type="submit"]:not([name])' },
    { page: "signin", l: "he", path: "/he/login", target: 'form button[type="submit"]' },
    { page: "landing-hero-call", l: "fr", path: "/fr", target: "button.h-28.w-28" },
    { page: "admin", l: "fr", path: "/admin", target: "main button, main a[href], main input, main select", admin: true },
  ];
  for (const s of shots) {
    const { context, page } = await newSession(s.l, 390);
    try {
      if (s.admin) await signIn(page, s.l, ACCOUNTS.admin[0]);
      await page.goto(`${BASE()}${s.path}`);
      await pageReady(page, `${s.l} 390 ${s.page} (VP capture)`);
      // the LAST matching submit on sign-up (the main « create » button, after the Google one)
      const targets = page.locator(s.target);
      const n = await targets.count();
      if (!n) {
        console.log(`note: VP capture ${s.page} ${s.l}: no « ${s.target} » on the page; not captured`);
        continue;
      }
      const target = s.page === "signup" ? targets.nth(n - 1) : targets.first();
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        window.scrollTo(0, 0);
      });
      let reached = false;
      for (let i = 0; i < 120 && !reached; i++) {
        await page.keyboard.press("Tab");
        reached = await target.evaluate((e) => e === document.activeElement);
      }
      if (!reached) {
        console.log(`note: VP capture ${s.page} ${s.l}: « ${s.target} » not reached by Tab in 120 presses; not captured`);
        continue;
      }
      // the focused control in view, with its page around it
      await target.evaluate((e) => e.scrollIntoView({ block: "center", inline: "nearest" }));
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await captureForReview(page, `vp390-context-${s.page}-${s.l}`);
      console.log(`VP capture: vp390-context-${s.page}-${s.l} (390 × 844, « ${s.target} » focused by Tab)`);
    } catch (e) {
      console.log(`note: VP capture ${s.page} ${s.l} failed: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
    } finally {
      await context.close();
    }
  }
}

/** Signed out, before the tenant pages: the public landing, sign-in, sign-up. */
const PUBLIC_PAGES = ["", "/login", "/signup"];

/**
 * The browser-step ceiling (VP, 10/12: the runner's « flows » line <= 300 s):
 * the FULL walks run in fr; he walks an RTL SUBSET. No focus-sign defect has
 * ever been found in he only on a page outside it. The RTL-specific defects
 * found so far are each KEPT in he, by the suite that found them:
 *   - the persona radio under the save dock at he 390: this suite's 390
 *     save-dock walk, still run in fr AND he (dockCheck);
 *   - the switch knob out of its track in he, and the centre drawer's
 *     Saturday switch under its footer: 92-switches' he passes (1280 + 390,
 *     every switch page incl. the business tile's centre drawer).
 * The he subset below keeps the RTL-heavy tenant panels (persona's radios,
 * the business tile with its drawer button, notifs' switches + cards) and the
 * public landing (its FAQ known list holds in fr: the count is the most in
 * ONE locale).
 */
const HE_TENANT_PAGES = ["my-agent?tile=persona", "my-agent?tile=business", "my-agent?tile=notifs"];
const HE_PUBLIC_PAGES = [""];
const tenantPages = (l: Locale) => (l === "he" ? HE_TENANT_PAGES : PAGES);
const publicPages = (l: Locale) => (l === "he" ? HE_PUBLIC_PAGES : PUBLIC_PAGES);

// The list at step 1, FROZEN ("<key> = <count>" per line). Never add a line;
// lower or remove one when fixed (optional: the list itself must shrink anyway).
// (in focus-visible-known-failures.ts: STEP1_BASELINE_90, frozen from run 10)
const baseline = parseSignBaseline(STEP1_BASELINE_90);

/** Walks `paths` (Tab through each), counting the failing signs per key (prefixed) into perKey. */
async function walkPages(page: Page, scratch: Page, l: Locale, paths: string[], prefix: string, perKey: Map<string, number>, lines: string[], notes: string[]) {
  const seen = new Set<string>();
  let measured = 0;
  let presses = 0;
  for (const p of paths) {
    await page.goto(`${BASE()}${p}`);
    const note = await pageReady(page, `${l} ${p}`);
    if (note) notes.push(note);
    const r = await tabWalk(page, scratch, { skip: (t) => seen.has(t.label) });
    presses += r.presses;
    for (const w of r.walked) {
      seen.add(w.target.label);
      if (!w.sign) continue;
      measured++;
      if (w.sign.pass) continue;
      const key = `${prefix}${w.target.key}`;
      perKey.set(key, (perKey.get(key) ?? 0) + 1);
      lines.push(`  ${l} ${p}: ${w.target.label}: ${fmtSign(w.sign)}`);
    }
  }
  return { measured, presses };
}

// ── The save dock never covers a control reached by Tab (390, fr + he) ──
// The dashboard's floating save dock sits over the page bottom; run 3 showed
// the persona radio (he 390) under it. While the dock is shown, <html
// data-save-dock> + --save-dock-h (its REAL height, a ResizeObserver in
// config-form.tsx) give scroll-padding-bottom (app/globals.css), and the form
// keeps a bottom room >= that height, so even the LAST control can scroll clear.

/** Tab from the top through the page; every focused control outside the dock must not sit under it (sampled elementFromPoint). */
async function coverWalk(page: Page, max = 150): Promise<{ checked: number; covered: string[]; last: string }> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
    document.querySelectorAll("[data-fv-cover-seen]").forEach((e) => e.removeAttribute("data-fv-cover-seen"));
  });
  const covered: string[] = [];
  let checked = 0;
  let last = "";
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a || a === document.body || a.hasAttribute("data-fv-cover-seen")) return null;
      a.setAttribute("data-fv-cover-seen", "");
      document.querySelectorAll("[data-fv-cover]").forEach((e) => e.removeAttribute("data-fv-cover"));
      a.setAttribute("data-fv-cover", "");
      // the dock's own controls, and controls in a fixed layer (header, a dialog), are not scrolled by Tab
      let fixed = false;
      for (let n: HTMLElement | null = a; n; n = n.parentElement) if (getComputedStyle(n).position === "fixed") fixed = true;
      const r = a.getBoundingClientRect();
      return { fixed, label: `${a.tagName.toLowerCase()}${a.getAttribute("role") ? `[role=${a.getAttribute("role")}]` : ""} « ${(a.getAttribute("aria-label") || a.innerText || "").trim().slice(0, 30)} »`, visible: r.width > 1 && r.height > 1 };
    });
    if (!info) break;
    if (info.fixed || !info.visible) continue;
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    checked++;
    last = info.label;
    const c = await notCoveredBy(page.locator("[data-fv-cover]"), saveDock(page));
    if (c.covered > 0) covered.push(`${info.label} (${c.covered}/${c.sampled} points under the dock)`);
  }
  return { checked, covered, last };
}

/**
 * The opened tile's sensor: the panel found by ITS OWN id
 * (data-tile-panel="<tile>", the same as suite 91), its heading's top, and
 * which tile is open (aria-pressed). Until 10/12 this suite read "the first
 * [class*=scroll-mt-24]", which is the #live-test div above the tiles, NOT
 * the opened panel (every tile "landed" at the same -1129 px in the #631
 * run): `panelSensorProblem` now checks every read is ON the opened panel.
 */
type ScrollRead = {
  scrollY: number;
  scrollHeight: number;
  /** The heading top of [data-tile-panel=<tile>] [data-tile-heading], null when that panel is absent. */
  tileTop: number | null;
  /** The data-tile-panel of the panel measured, and the open tile (aria-pressed). */
  panel: string | null;
  open: string | null;
  /** What the OLD sensor (the first [class*=scroll-mt-24]) pointed at: its id or tag. */
  oldSensor: string | null;
  dockShown: boolean;
  dockH: string;
  frames: number;
  focusLog?: string[];
};

/** null = the read is ON the opened panel of `tile`; else why not. */
function panelSensorProblem(r: Pick<ScrollRead, "panel" | "open" | "tileTop">, tile: string): string | null {
  if (r.open !== tile) return `the open tile is ${r.open}, not ${tile}`;
  if (r.panel !== tile) return `no panel with data-tile-panel="${tile}" (found ${r.panel})`;
  if (r.tileTop === null) return `the ${tile} panel has no [data-tile-heading]`;
  return null;
}

/** Init script: every focusin of the document, with scrollY at the event and two frames later (the VP's candidate 2: a focus after the tile opens). */
const FOCUS_LOG = `(() => {
  globalThis.__fvFocusLog = [];
  document.addEventListener("focusin", (e) => {
    const el = e.target;
    const name = el && el.tagName ? el.tagName.toLowerCase() + (el.getAttribute("role") ? "[role=" + el.getAttribute("role") + "]" : "") + (el.getAttribute("aria-label") ? " " + el.getAttribute("aria-label").slice(0, 30) : "") : "?";
    const y0 = Math.round(scrollY);
    requestAnimationFrame(() => requestAnimationFrame(() => globalThis.__fvFocusLog.push(name + " (scrollY " + y0 + " -> " + Math.round(scrollY) + ", at " + Math.round(performance.now()) + " ms)")));
  }, true);
})();`;

/**
 * The page's scroll state once SETTLED: read every animation frame until two
 * consecutive reads are equal (scrollY, scrollHeight, the opened tile's top),
 * or fail red after 10 s naming what did not settle (run 7: one read per load
 * gave persona 1421 px without vs 728 px with the padding, cause unknown).
 * Logged for both loads: scrollHeight, the tile's top, scrollY, the dock, --save-dock-h.
 */
async function settledScroll(page: Page, tile: string, what: string): Promise<ScrollRead> {
  const r = await page.evaluate(async (want) => {
    const read = () => {
      const panel = document.querySelector(`[data-tile-panel="${want}"]`);
      const heading = panel?.querySelector("[data-tile-heading]");
      const old = document.querySelector('[class*="scroll-mt-24"]');
      return {
        scrollY: Math.round(window.scrollY),
        scrollHeight: document.documentElement.scrollHeight,
        tileTop: heading ? Math.round(heading.getBoundingClientRect().top) : null,
        panel: panel?.getAttribute("data-tile-panel") ?? null,
        open: document.querySelector('[data-tile][aria-pressed="true"]')?.getAttribute("data-tile") ?? null,
        oldSensor: old ? (old.id ? `#${old.id}` : old.getAttribute("data-tile-panel") ? `panel ${old.getAttribute("data-tile-panel")}` : old.tagName.toLowerCase()) : null,
        dockShown: document.documentElement.hasAttribute("data-save-dock"),
        dockH: getComputedStyle(document.documentElement).getPropertyValue("--save-dock-h").trim(),
      };
    };
    const t0 = performance.now();
    let prev = read();
    let frames = 0;
    while (performance.now() - t0 < 10_000) {
      await new Promise((res) => requestAnimationFrame(res));
      frames++;
      const cur = read();
      if (cur.scrollY === prev.scrollY && cur.scrollHeight === prev.scrollHeight && cur.tileTop === prev.tileTop) return { ok: true, ...cur, frames };
      prev = cur;
    }
    return { ok: false, ...prev, frames };
  }, tile);
  const { ok: settled, ...rest } = r;
  const focusLog = await page.evaluate(() => ((globalThis as unknown as { __fvFocusLog?: string[] }).__fvFocusLog ?? []).slice());
  const read: ScrollRead = { ...rest, focusLog };
  console.log(`scroll read: ${what}: ${JSON.stringify(read)}${settled ? "" : " (NOT SETTLED)"}`);
  assert.ok(settled, `${what}: the scroll never settled in 10 s (two equal consecutive reads): ${JSON.stringify(read)}`);
  return read;
}

/** --save-dock-h on <html> and the dock bar's height, in px. */
const dockHeights = (page: Page) =>
  page.evaluate(() => ({
    attr: document.documentElement.hasAttribute("data-save-dock"),
    varPx: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--save-dock-h")) || 0,
    barPx: Math.ceil(document.querySelector("[data-save-dock-bar]")?.getBoundingClientRect().height ?? 0),
    pill: Math.round((document.querySelector("[data-save-dock-bar] > .pointer-events-auto") as HTMLElement | null)?.getBoundingClientRect().height ?? 0),
    scrollH: document.documentElement.scrollHeight,
  }));

/** The Linux-font width check's offenders on the reception's calls / billing pages (390, fr + he): ONE assert at the end of the suite. */
const fitReport = new FitReport();

async function dockCheck(l: Locale, account: number): Promise<number> {
  const L = locale(l);
  const { context, page } = await newSession(l, 390);
  await context.addInitScript(FOCUS_LOG);
  await signIn(page, l, account);
  // The pages no other suite loads at 390 (before the tiles dirty a form: no « leave the page? »): 2 loads, 1 check each.
  for (const p of ["calls", "billing"]) {
    await page.goto(`${BASE()}/${l}/dashboard/${p}`);
    await pageReady(page, `${l} 390 ${p} (width fit)`);
    await fitReport.page(page, `${l} 390 ${p}`);
  }
  // the longest tile: its LAST focusable must also scroll clear (VP condition a)
  const heights: [string, number][] = [];
  const tileOpenScroll = new Map<string, ScrollRead>();
  let walked = 0;
  for (const t of TILES) {
    await page.goto(`${BASE()}/${l}/dashboard/my-agent?tile=${t}`);
    await pageReady(page, `${l} 390 tile ${t}`);
    const h = await dockHeights(page);
    assert.ok(h.attr && h.barPx > 0 && Math.abs(h.varPx - h.barPx) <= 1, `${l} 390 ${t}: --save-dock-h (${h.varPx}px) follows the dock bar's height (${h.barPx}px), <html data-save-dock> set`);
    heights.push([t, h.scrollH]);
    const s = await settledScroll(page, t, `${l} 390 tile ${t} (with the scroll padding)`);
    // The sensor is ON the opened panel (its own id), before anything is read from it.
    const sp = panelSensorProblem(s, t);
    assert.equal(sp, null, `${l} 390 tile ${t}: the tile sensor is not on the opened panel: ${sp}`);
    tileOpenScroll.set(t, s);
    const r = await coverWalk(page);
    // A tile may hold a single control (channels, run 6); one with NONE outside
    // a fixed layer is reported, not failed (nothing there can sit under the dock).
    walked += r.checked;
    if (r.checked === 0) {
      ok(`${l} 390 tile ${t}: REPORTED: 0 Tab-reachable controls outside a fixed layer (nothing to check)`);
      continue;
    }
    assert.deepEqual(r.covered, [], `${l} 390 ${t}: a control reached by Tab sits under the save dock`);
    ok(`${l} 390 tile ${t}: ${r.checked} control(s) reached by Tab, none under the dock (dock ${h.barPx}px = --save-dock-h; last « ${r.last} »)`);
  }
  assert.ok(walked >= TILES.length, `${l} 390: the cover walk reaches the tiles' controls (${walked} over ${TILES.length} tiles)`);
  const [longest] = [...heights].sort((a, b) => b[1] - a[1]);
  ok(`${l} 390: the longest tile is ${longest[0]} (${longest[1]}px); its last control was checked above`);

  // Presence control: the old CSS (no scroll padding) on the longest tile → a control IS covered.
  await page.goto(`${BASE()}/${l}/dashboard/my-agent?tile=${longest[0]}`);
  await pageReady(page, `${l} 390 tile ${longest[0]} (presence)`);
  await page.evaluate(() => document.documentElement.removeAttribute("data-save-dock"));
  const old = await coverWalk(page);
  assert.ok(old.covered.length > 0, `${l} 390: presence: without the scroll padding, the cover walk must SEE a control under the dock on ${longest[0]} (saw none in ${old.checked})`);
  ok(`${l} 390: presence: without the scroll padding, ${old.covered.length} control(s) under the dock on ${longest[0]} (e.g. ${old.covered[0]})`);

  // The persona radio (run 3 + 4: under the dock), focused by Tab, captured.
  await page.goto(`${BASE()}/${l}/dashboard/my-agent?tile=persona`);
  await pageReady(page, `${l} 390 tile persona (the radio)`);
  const radio = page.locator('[role="radiogroup"] [role="radio"][aria-checked="true"]').first();
  await until(`${l} 390: the persona radio`, radio.waitFor());
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  let reached = false;
  for (let i = 0; i < 80 && !reached; i++) {
    await page.keyboard.press("Tab");
    reached = await radio.evaluate((e) => e === document.activeElement);
  }
  assert.ok(reached, `${l} 390: the persona radio is reached by Tab`);
  const rc = await notCoveredBy(radio, saveDock(page));
  assert.equal(rc.covered, 0, `${l} 390: the persona radio, focused by Tab, sits under the save dock (${rc.covered}/${rc.sampled})`);
  await captureForReview(page, `vp-390-${l}-persona-radio-focused`);
  ok(`${l} 390: the persona radio, focused by Tab, is clear of the dock (0/${rc.sampled} points under it)`);

  // The long message (VP condition b): the dock wraps, --save-dock-h follows, still nothing covered.
  await openBusinessTile(page, L);
  const single = await dockHeights(page);
  await dirtyForm(page, L);
  await page.locator('[data-company-sheet] input[autocomplete="email"]').first().fill("contact@@example.com");
  await saveButton(page).click();
  await until(`the dock to say « ${L.DC.saveStoppedSheetEmail} »`, saveDock(page).getByText(L.DC.saveStoppedSheetEmail, { exact: true }).waitFor());
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const long = await dockHeights(page);
  assert.ok(Math.abs(long.varPx - long.barPx) <= 1, `${l} 390: with the long message, --save-dock-h (${long.varPx}px) follows the bar (${long.barPx}px)`);
  const r = await coverWalk(page);
  assert.deepEqual(r.covered, [], `${l} 390: with the long message (dock ${long.barPx}px), a control reached by Tab sits under the dock`);
  ok(`${l} 390: the long message « ${L.DC.saveStoppedSheetEmail.slice(0, 30)}… »: dock ${single.barPx}px → ${long.barPx}px (pill ${single.pill} → ${long.pill}px), --save-dock-h follows; ${r.checked} controls, none under it`);
  // For the VP's eye (only when the run gives a captures folder): the tile WITH the dock showing (its long message).
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await captureForReview(page, `vp-390-${l}-business-tile-save-dock-long-message`);
  await context.close();
  return single.barPx;
}

/** The variants of the landing check: the style injected AFTER load (verified in-page before the tile opens). */
const LANDING_VARIANTS: { name: string; css: string; expectPadding: "dock" | "0"; expectFormPb: "fix" | "6rem" }[] = [
  { name: "with (step 1)", css: "", expectPadding: "dock", expectFormPb: "fix" },
  { name: "without the scroll padding", css: "html[data-save-dock]{scroll-padding-bottom:0 !important}", expectPadding: "0", expectFormPb: "fix" },
  {
    name: "step 1's CSS removed (main)",
    css: "html[data-save-dock]{scroll-padding-bottom:0 !important} form[novalidate].relative{padding-bottom:6rem !important}",
    expectPadding: "0",
    expectFormPb: "6rem",
  },
  { name: "step 1 minus only the form's bottom padding", css: "form[novalidate].relative{padding-bottom:6rem !important}", expectPadding: "dock", expectFormPb: "6rem" },
];
/** Traced every frame for ~500 ms after the open (step 1's variant only): the cause analysis' log. */
const TRACED = new Set(["persona", "channels"]);

/**
 * One load of /my-agent with a variant's style, then tile `t` opened through
 * its deep link (history.pushState ?tile=…, which Next's router follows: the
 * same effect as a ?tile= load); the settled read, its sensor checked ON the
 * opened panel. `plant` (presence only): once settled, a late 200 px scroll
 * UP (always room: the panel sits low on the page), then settled again.
 */
async function landingLoad(page: Page, l: Locale, t: string, v: (typeof LANDING_VARIANTS)[number], opts: { trace?: boolean; plant?: boolean } = {}): Promise<ScrollRead> {
  await page.goto(`${BASE()}/${l}/dashboard/my-agent`);
  await pageReady(page, `${l} 390 my-agent (${v.name})`);
  if (v.css) await page.addStyleTag({ content: v.css });
  const check = await page.evaluate(() => {
    const f = document.querySelector("form[novalidate]");
    return {
      dock: document.documentElement.hasAttribute("data-save-dock"),
      dockH: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--save-dock-h")) || 0,
      padding: parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0,
      formPb: f ? parseFloat(getComputedStyle(f).paddingBottom) : -1,
    };
  });
  const wantPad = v.expectPadding === "0" ? 0 : check.dockH;
  const wantPb = v.expectFormPb === "6rem" ? 96 : Math.max(96, check.dockH + 16);
  assert.ok(check.dock && Math.abs(check.padding - wantPad) <= 1 && Math.abs(check.formPb - wantPb) <= 1, `${l} 390 ${t} (${v.name}): the variant is not what it says, in-page: ${JSON.stringify(check)} (want scroll-padding ${wantPad}px, form padding-bottom ${wantPb}px)`);
  const traced = await page.evaluate(
    async ({ t, trace }) => {
      history.pushState(null, "", `?tile=${t}`);
      const tops: string[] = [];
      if (trace) {
        const t0 = performance.now();
        while (performance.now() - t0 < 500) {
          await new Promise((r) => requestAnimationFrame(r));
          const h = document.querySelector(`[data-tile-panel="${t}"] [data-tile-heading]`);
          tops.push(`${Math.round(performance.now() - t0)}ms:${h ? Math.round(h.getBoundingClientRect().top) : "–"}/${Math.round(scrollY)}`);
        }
      }
      return tops;
    },
    { t, trace: !!opts.trace },
  );
  if (traced.length) console.log(`heading top over time (${l} 390 ${t}, ${v.name}; ms:top/scrollY): ${traced.join(" ")}`);
  await until(`${l} 390 ${t} (${v.name}): the ${t} panel's heading`, page.locator(`[data-tile-panel="${t}"] [data-tile-heading]`).waitFor());
  let r = await settledScroll(page, t, `${l} 390 tile ${t} (${v.name})`);
  if (opts.plant) {
    await page.evaluate(() => window.scrollBy({ top: -200, behavior: "instant" }));
    r = await settledScroll(page, t, `${l} 390 tile ${t} (${v.name}, PLANTED late 200 px scroll)`);
  }
  const sp = panelSensorProblem(r, t);
  assert.equal(sp, null, `${l} 390 ${t} (${v.name}): the landing sensor is not on the opened panel: ${sp}`);
  return r;
}

/**
 * VP condition (c), "step 1 adds NO landing". Until 10/12: 5 loads per tile ×
 * variant and "step 1's landings ⊆ (without-padding ∪ main)", because the
 * tile-open scroll landed at one of several places with identical CSS (runs
 * 8 + 9). With the tile-open fix (#631) the landing is deterministic (suite
 * 91: every open and cold load at the same place, 9 px under the header,
 * over 3 full runs; this check's own reads in the #631 run were of the
 * #live-test div, -1129 px for every tile and variant, so they say nothing
 * about the panel), so: ONE load per tile × variant, the landings EQUAL across the 4
 * variants (landing-equal.ts, 1 px), which is stricter than the subset.
 * The sensor is the opened panel by its own id (data-tile-panel), checked on
 * every read. PRESENCE first (fail-fast): a planted late 200 px scroll on one
 * load must make the comparison RED, and the old sensor (the first
 * [class*=scroll-mt-24]) is shown to be a different element than the panel.
 */
async function landingCheck(l: Locale, account: number): Promise<string[]> {
  const { context, page } = await newSession(l, 390);
  await signIn(page, l, account);
  const variants: VariantLandings[] = [];
  const lines: string[] = [];
  for (const [k, v] of LANDING_VARIANTS.entries()) {
    const landings = new Map<string, number | null>();
    for (const t of TILES) {
      const r = await landingLoad(page, l, t, v, { trace: k === 0 && TRACED.has(t) });
      landings.set(t, r.tileTop);
      lines.push(`${t} · ${v.name}: heading top ${r.tileTop} (scrollY ${r.scrollY}; panel ${r.panel}; the old sensor read ${r.oldSensor})`);
    }
    variants.push({ name: v.name, landings });
  }
  console.log(`landings (${l} 390; ONE load per tile × variant, settled, the heading of [data-tile-panel=<tile>]):\n  ${lines.join("\n  ")}`);

  // PRESENCE (fail-fast): the comparison SEES a different landing. One more
  // load of persona with step 1's CSS and a planted late scroll, swapped in
  // for step 1's read: the verdict must name persona.
  const planted = await landingLoad(page, l, "persona", LANDING_VARIANTS[0], { plant: true });
  const withPlant = variants.map((v, k) => (k === 0 ? { name: `${v.name} + a planted late scroll`, landings: new Map(v.landings).set("persona", planted.tileTop) } : v));
  const seen = landingProblems(withPlant, TILES);
  assert.ok(seen.some((x) => x.startsWith("persona:")), `${l} 390: presence: a planted late 200 px scroll must make the (c) comparison RED on persona; it saw ${JSON.stringify(seen)} (planted read ${planted.tileTop}, step 1's ${variants[0].landings.get("persona")})`);
  ok(`${l} 390: presence: (c) a planted late scroll is seen RED (${seen.find((x) => x.startsWith("persona:"))})`);
  console.log(`${l} 390: the tile sensor reads [data-tile-panel=<tile>] (checked on every read); the old one (the first [class*=scroll-mt-24]) read ${planted.oldSensor}`);

  await context.close();
  const problems = landingProblems(variants, TILES);
  if (!problems.length) ok(`${l} 390: (c) step 1 adds NO landing: each tile lands at ONE place with all ${LANDING_VARIANTS.length} variants (${TILES.map((t) => `${t} ${variants[0].landings.get(t)}`).join(", ")} px)`);
  return problems;
}

/** "timing: <section> <s>" lines: the gate's browser step is measured per section. */
let mark = Date.now();
function timing(section: string): void {
  const now = Date.now();
  console.log(`timing: ${section} ${((now - mark) / 1000).toFixed(1)}s`);
  mark = now;
}

/** The 390 save-dock walk's section name (its `timing:` line). */
const dockSection = (l: Locale) => `focus-visible · ${l} · 390 save-dock walk (${TILES.length} tiles + presence + radio + long message)`;

/**
 * The default run's sections: per locale the probes, the tenant and public
 * walks, the 390 save-dock walk; the VP captures (--captures only); the
 * known list, whose verdict the caller asserts AFTER (c) (so a known-list red
 * never hides (c) in a run with both). Not run under `--pass save-dock` alone.
 */
async function defaultSections(accounts: readonly number[]): Promise<() => void> {
  // key → the most failing elements with that key in one locale
  const failing = new Map<string, number>();
  const lines: string[] = [];
  const notes: string[] = [];
  for (const [i, l] of LOCALES.entries()) {
    const perKey = new Map<string, number>();
    // ── Signed in: the PROBES FIRST (every measurement depends on them), then the tenant pages ──
    {
      const { context, page } = await newSession(l, 1280);
      const scratch = await context.newPage();
      await installSrgb(context, page, scratch);
      // The signed-in sensor, probe first: the session endpoint names nobody
      // before the sign-in, then this account; else FAILED-SIGN-IN (never
      // measured as if signed in).
      assert.equal(await sessionEmail(page), "", `${l}: presence: before the sign-in, the session endpoint names nobody`);
      await signIn(page, l, accounts[i]);
      assert.ok(!/\/login(\/|$)/.test(new URL(page.url()).pathname), `${l}: FAILED-SIGN-IN: still on ${page.url()}`);
      assert.equal(await sessionEmail(page), accountEmail(accounts[i]), `${l}: FAILED-SIGN-IN: the session endpoint does not name ${accountEmail(accounts[i])}`);
      ok(`${l}: signed in (left /login; the session endpoint names ${accountEmail(accounts[i])}, and named nobody before)`);
      await presence(page, scratch, l, accounts[i]);
      timing(`focus-visible · ${l} · sign-in + presence probes`);
      const tp = tenantPages(l);
      const r = await walkPages(page, scratch, l, tp.map((p) => `/${l}/dashboard/${p}`), "", perKey, lines, notes);
      assert.ok(r.measured >= (l === "he" ? 10 : 50), `${l}: the walk measures the tenant pages' focusable elements (${r.measured} measured in ${r.presses} Tab presses)`);
      ok(`${l} × 1280: ${r.measured} focusable elements measured on ${tp.length} tenant pages${l === "he" ? " (the RTL subset)" : ""} (${r.presses} Tab presses)`);
      await context.close();
      timing(`focus-visible · ${l} · tenant walk (${tp.length} pages)`);
    }
    // ── Signed out, a fresh context: the public landing, sign-in, sign-up (keys "public: …", so the area PRs find them by name) ──
    {
      const { context, page } = await newSession(l, 1280);
      const scratch = await context.newPage();
      await installSrgb(context, page, scratch);
      const pp = publicPages(l);
      const r = await walkPages(page, scratch, l, pp.map((p) => `/${l}${p}`), "public: ", perKey, lines, notes);
      assert.ok(r.measured >= 10, `${l}: the walk measures the public pages' focusable elements (${r.measured} measured in ${r.presses} Tab presses)`);
      ok(`${l} × 1280: ${r.measured} focusable elements measured on ${pp.length} public pages${l === "he" ? " (the RTL subset)" : ""} (${r.presses} Tab presses)`);
      await context.close();
      timing(`focus-visible · ${l} · public walk (${pp.length} pages)`);
    }
    // ── 390: the save dock never covers a control reached by Tab (he 390: the pass `save-dock`) ──
    if (focusVisibleDockRuns(l)) {
      await dockCheck(l, accounts[i]);
      timing(dockSection(l));
    } else console.log(movedSkipLine("save-dock", dockSection(l)));
    for (const [k, n] of perKey) failing.set(k, Math.max(failing.get(k) ?? 0, n));
    ok(`${l}: ${[...perKey.values()].reduce((a, b) => a + b, 0)} focus signs below 3:1 across ${perKey.size} keys`);
  }
  if (notes.length) console.log(`pages that never stopped moving under reduced motion (measured anyway; a product finding):\n  ${notes.join("\n  ")}`);
  if (lines.length) console.log(`focus signs below 3:1 (known or not):\n${lines.join("\n")}`);
  const problems = signListProblems(failing, KNOWN_FOCUS_SIGNS, baseline);
  if (problems.length) console.log(`the known-list verdict (asserted after (c) when it runs):\n  ${problems.join("\n  ")}`);
  // The VP's context captures are captures ONLY (never a check): without a
  // captures folder nothing would be written, so they are not walked.
  if (process.env.BROWSER_CAPTURES_DIR) {
    await vpContextCaptures(accounts[0]);
    timing("focus-visible · the VP's 390 context captures");
  } else console.log("VP captures: no captures folder (--captures), not walked");
  return () => {
    assert.deepEqual(problems, [], `every focus sign below 3:1 is a KNOWN one (focus-visible-known-failures.ts), and the list only shrinks:\n${problems.join("\n")}`);
    ok(`every failing focus sign is known (${[...failing.values()].reduce((a, b) => a + b, 0)} across ${failing.size} keys); the list only shrinks`);
  };
}

void runSuite(async () => {
  mark = Date.now();
  const accounts = ACCOUNTS["focus-visible"];
  probeScanLimit(accounts);
  const knownListVerdict = runsDefault() ? await defaultSections(accounts) : null;
  // `--pass save-dock` without the default run: its he 390 save-dock walk here (with the default, inside defaultSections).
  if (!runsDefault() && focusVisibleDockRuns("he")) {
    await dockCheck("he", accounts[LOCALES.indexOf("he")]);
    timing(dockSection("he"));
  }
  // (c) LAST: the named pass `save-dock` (moved out of the default run, VP 15/12).
  const LANDINGS_SECTION = `focus-visible · (c) landings (${TILES.length} tiles × ${LANDING_VARIANTS.length} variants, 1 load each, + 1 presence load)`;
  if (runsPass("save-dock")) {
    const added = await landingCheck("fr", accounts[0]);
    timing(LANDINGS_SECTION);
    knownListVerdict?.();
    assert.deepEqual(added, [], `fr 390: (c) step 1 changes a tile's landing (the landings differ across the CSS variants: a real side effect):\n${added.join("\n")}`);
  } else {
    console.log(movedSkipLine("save-dock", LANDINGS_SECTION));
    knownListVerdict?.();
  }
  console.log(fitReport.timingLine("focus-visible"));
  assert.deepEqual(fitReport.lines, [], fitReport.message());
});

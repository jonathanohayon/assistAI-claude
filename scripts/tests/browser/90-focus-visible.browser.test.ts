// EVERY FOCUSABLE ELEMENT SHOWS A FOCUS SIGN OF >= 3:1 AGAINST ITS OWN
// SURFACE (VP decision 09/12, option B: the base fallback is in @layer base,
// so outline-none wins and each control's own ring is its focus sign; the one
// definition, app/globals.css: a teal OUTLINE ring + a white band drawn as
// Tailwind's ring-offset shadow, for the fallback and `focus-visible:focus-ring`).
//
// On the public landing, sign-in and sign-up (signed out, keys "public: …"),
// then the main tenant pages (reception, my-agent + its 7 tiles, calls,
// clients, billing, settings), fr + he × 1280: real Tab presses from the top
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
import type { Page } from "playwright-core";

const LOCALES: Locale[] = ["fr", "he"];
const PAGES = [
  "reception",
  "my-agent",
  ...["voice", "persona", "business", "tools", "prompt", "notifs", "channels"].map((t) => `my-agent?tile=${t}`),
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
const TILES = ["voice", "persona", "business", "tools", "prompt", "notifs", "channels"];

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

type ScrollRead = { scrollY: number; scrollHeight: number; tileTop: number | null; dockShown: boolean; dockH: string; frames: number; focusLog?: string[] };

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
async function settledScroll(page: Page, what: string): Promise<ScrollRead> {
  const r = await page.evaluate(async () => {
    const read = () => {
      const tile = document.querySelector('[class*="scroll-mt-24"]');
      return {
        scrollY: Math.round(window.scrollY),
        scrollHeight: document.documentElement.scrollHeight,
        tileTop: tile ? Math.round(tile.getBoundingClientRect().top) : null,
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
  });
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

async function dockCheck(l: Locale, account: number): Promise<number> {
  const L = locale(l);
  const { context, page } = await newSession(l, 390);
  await context.addInitScript(FOCUS_LOG);
  await signIn(page, l, account);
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
    tileOpenScroll.set(t, await settledScroll(page, `${l} 390 tile ${t} (with the scroll padding)`));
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
const LOADS = 5;
/** A landing = the opened tile's settled rect.top, rounded to 10 px. */
const landingOf = (top: number) => Math.round(top / 10) * 10;
/** Traced every frame for ~500 ms after the open (load 1): the next PR's cause analysis. */
const TRACED = new Set(["persona", "channels"]);

/**
 * VP condition (c), "step 1 adds NO landing": for every tile × variant, 5
 * loads: /my-agent (no tile) loads, the variant's style is injected and
 * VERIFIED in-page (html scroll-padding-bottom, the form's bottom padding),
 * the tile opens through its deep link (history.pushState ?tile=…, which
 * Next's router follows: the same effect as a ?tile= load), and the settled
 * landing is read. PASS iff step 1's landings ⊆ (without-padding ∪ main's);
 * red otherwise, naming the tile + the new landing. The app's tile-open
 * scroll lands at one of several places with identical CSS (runs 8 + 9),
 * hence unions, not single reads.
 */
async function landingSets(l: Locale, account: number): Promise<string[]> {
  const { context, page } = await newSession(l, 390);
  await signIn(page, l, account);
  const sets = new Map<string, Map<string, Set<number>>>();
  const lines: string[] = [];
  for (const v of LANDING_VARIANTS) {
    const perTile = new Map<string, Set<number>>();
    for (const t of TILES) {
      const seen: string[] = [];
      for (let load = 1; load <= LOADS; load++) {
        await page.goto(`${BASE()}/${l}/dashboard/my-agent`);
        await pageReady(page, `${l} 390 my-agent (${v.name}, load ${load})`);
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
        const trace = TRACED.has(t) && load === 1;
        const traced = await page.evaluate(
          async ({ t, trace }) => {
            history.pushState(null, "", `?tile=${t}`);
            const tops: string[] = [];
            if (trace) {
              const t0 = performance.now();
              while (performance.now() - t0 < 500) {
                await new Promise((r) => requestAnimationFrame(r));
                const tile = document.querySelector('[class*="scroll-mt-24"]');
                tops.push(`${Math.round(performance.now() - t0)}ms:${tile ? Math.round(tile.getBoundingClientRect().top) : "–"}/${Math.round(scrollY)}`);
              }
            }
            return tops;
          },
          { t, trace },
        );
        if (traced.length) console.log(`rect.top over time (${l} 390 ${t}, ${v.name}; ms:top/scrollY): ${traced.join(" ")}`);
        await until(`${l} 390 ${t} (${v.name}): the tile panel`, page.locator('[class*="scroll-mt-24"]').first().waitFor());
        const r = await settledScroll(page, `${l} 390 tile ${t} (${v.name}, load ${load})`);
        assert.ok(r.tileTop !== null, `${l} 390 ${t} (${v.name}): the opened tile`);
        perTile.set(t, (perTile.get(t) ?? new Set<number>()).add(landingOf(r.tileTop as number)));
        seen.push(`${r.tileTop}/${r.scrollY}`);
      }
      lines.push(`${t} · ${v.name}: landings {${[...(perTile.get(t) ?? [])].join(", ")}} (top/scrollY: ${seen.join(" ")})`);
    }
    sets.set(v.name, perTile);
  }
  console.log(`landing sets (${l} 390; ${LOADS} loads per tile × variant, settled, rounded to 10 px):\n  ${lines.join("\n  ")}`);
  const get = (k: number, t: string) => sets.get(LANDING_VARIANTS[k].name)?.get(t) ?? new Set<number>();
  const added: string[] = [];
  for (const t of TILES) {
    const allowed = new Set([...get(1, t), ...get(2, t)]);
    for (const x of get(0, t)) if (!allowed.has(x)) added.push(`${t}: landing ${x} with step 1, never without (without-padding ∪ main: {${[...allowed].join(", ")}})`);
  }
  await context.close();
  if (!added.length) ok(`${l} 390: (c) step 1 adds NO landing: every tile's landings with step 1 ⊆ (without-padding ∪ main)`);
  return added;
}

void runSuite(async () => {
  const accounts = ACCOUNTS["focus-visible"];
  probeScanLimit(accounts);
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
      const r = await walkPages(page, scratch, l, PAGES.map((p) => `/${l}/dashboard/${p}`), "", perKey, lines, notes);
      assert.ok(r.measured >= 50, `${l}: the walk measures the tenant pages' focusable elements (${r.measured} measured in ${r.presses} Tab presses)`);
      ok(`${l} × 1280: ${r.measured} focusable elements measured on ${PAGES.length} tenant pages (${r.presses} Tab presses)`);
      await context.close();
    }
    // ── Signed out, a fresh context: the public landing, sign-in, sign-up (keys "public: …", so the area PRs find them by name) ──
    {
      const { context, page } = await newSession(l, 1280);
      const scratch = await context.newPage();
      await installSrgb(context, page, scratch);
      const r = await walkPages(page, scratch, l, PUBLIC_PAGES.map((p) => `/${l}${p}`), "public: ", perKey, lines, notes);
      assert.ok(r.measured >= 10, `${l}: the walk measures the public pages' focusable elements (${r.measured} measured in ${r.presses} Tab presses)`);
      ok(`${l} × 1280: ${r.measured} focusable elements measured on ${PUBLIC_PAGES.length} public pages (${r.presses} Tab presses)`);
      await context.close();
    }
    // ── 390: the save dock never covers a control reached by Tab ──
    await dockCheck(l, accounts[i]);
    for (const [k, n] of perKey) failing.set(k, Math.max(failing.get(k) ?? 0, n));
    ok(`${l}: ${[...perKey.values()].reduce((a, b) => a + b, 0)} focus signs below 3:1 across ${perKey.size} keys`);
  }
  if (notes.length) console.log(`pages that never stopped moving under reduced motion (measured anyway; a product finding):\n  ${notes.join("\n  ")}`);
  if (lines.length) console.log(`focus signs below 3:1 (known or not):\n${lines.join("\n")}`);
  const problems = signListProblems(failing, KNOWN_FOCUS_SIGNS, baseline);
  // (c) LAST, so its verdict cannot block he 390, the known list or the
  // captures above; it still counts in the suite's verdict (below).
  await vpContextCaptures(accounts[0]);
  const added = await landingSets("fr", accounts[0]);
  assert.deepEqual(problems, [], `every focus sign below 3:1 is a KNOWN one (focus-visible-known-failures.ts), and the list only shrinks:\n${problems.join("\n")}`);
  ok(`every failing focus sign is known (${[...failing.values()].reduce((a, b) => a + b, 0)} across ${failing.size} keys); the list only shrinks`);
  assert.deepEqual(added, [], `fr 390: (c) step 1 ADDS a landing the tile never has without its CSS (a real side effect)`);
});

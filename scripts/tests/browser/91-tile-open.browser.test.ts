// A TILE OPENS WITH ITS HEADING UNDER THE HEADER (09/12 "off-heading open").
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
//    every tile opened 5× from 5 different open tiles (real clicks); after
//    EVERY open the heading's top is in [header, header + 24] from the FIRST
//    frame after the click (instant), the same place every time, the title
//    fully visible (the 5 previous tiles start from one that is NOT already
//    open: a click on the open tile closes it); a click on the ALREADY-OPEN
//    tile closes it (main's toggle, kept: its own case); one 500 ms frame
//    trace; an open whose heading is already in place does NOT move the page
//    (scrollY unchanged); COLD LOADS: 5 fresh navigations to ?tile=<x> per
//    tile, settled, the heading in the band and the title visible.
//    THE HOLD (VP conditions, the page's scroll writes and intent listeners
//    instrumented before the app): a warm open writes once (the reveal),
//    the hold 0 times, ends by 2.5 s with 0 listeners left and never
//    resumes; a user wheel 300 ms after the reveal: the page follows the
//    user, 0 writes after it. Each sign of intent (touch, scrolling keys,
//    a pointer down, focus into a field, a panel change) stops it at once
//    (fr 390). Cold loads log their layout shifts (sources) and writes.
//    Every failure names locale / width / iteration / previous tile and
//    takes a review capture. Expected time: ~6 min (4 × (60 clicks + 30 cold
//    loads ≈ 1.3 min) + presence + normal motion).
// 3. NORMAL MOTION (fr × 390 / 1280): the reveal is animated and settles in
//    the band within 300 ms (+ 2 frames of measurement slack).
import {
  ACCOUNTS,
  BASE,
  ENGINE,
  assert,
  capture,
  networkQuiet,
  newSession,
  ok,
  runSuite,
  signIn,
  until,
  type Locale,
  type Width,
} from "./helpers";
import type { BrowserContext, Page } from "playwright-core";

import { FailureList } from "./failure-list";

const LOCALES: Locale[] = ["fr", "he"];
/** --engine webkit: the presence controls, the hold checks and the cold loads only. */
const WEBKIT = ENGINE === "webkit";
const WIDTHS: Width[] = [390, 1280];
// The tenant's tiles on "Mon agent" (config/sections.ts; "prompt" is admin-only).
const TILES = ["voice", "persona", "business", "tools", "channels", "notifs"] as const;
const OPENS = 5;
const BAND = 24;
const SMOOTH_MS = 300;
const FRAME_SLACK_MS = 34;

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
};

/**
 * Installed in every document: a click on a tile (capture phase, so its reads
 * start on the first frame after the click, before any later writer) records,
 * per frame, the heading of the panel whose data-tile-panel is THAT tile's id.
 * Stops when the last two of >= 4 reads agree, or after traceMs when set.
 */
const RECORDER = `(() => {
  const s = (globalThis.__tileOpen = { frames: [], done: true, traceMs: 0, want: null, yBefore: 0 });
  const heading = (id) => document.querySelector('[data-tile-panel="' + id + '"] [data-tile-heading]');
  globalThis.__tileRecord = (id) => {
    s.frames = []; s.done = false; s.want = id; s.yBefore = Math.round(scrollY);
    const t0 = performance.now();
    const step = () => {
      const h = heading(id);
      s.frames.push({ t: Math.round(performance.now() - t0), top: h ? Math.round(h.getBoundingClientRect().top * 10) / 10 : NaN, y: Math.round(scrollY) });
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
    obj[name] = function (...a) { const o = a[0]; writes.push({ t: now(), kind, y: Math.round(scrollY), top: o && typeof o === "object" ? o.top : typeof o === "number" ? a[1] : undefined }); return orig.apply(this, a); };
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
  globalThis.__wheelSeen = 0;
  add.call(window, "wheel", () => { globalThis.__wheelSeen++; }, { capture: true, passive: true });
  const shifts = (globalThis.__shifts = []);
  const name = (el) => !el ? "?" : el.tagName ? el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.getAttribute && el.getAttribute("data-tile-panel") ? "[panel " + el.getAttribute("data-tile-panel") + "]" : "") + (el.className && typeof el.className === "string" ? "." + el.className.split(/\s+/).slice(0, 2).join(".") : "") : "#text";
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) shifts.push({ t: Math.round(e.startTime), value: Math.round(e.value * 10000) / 10000, y: Math.round(scrollY), sources: (e.sources || []).slice(0, 3).map((s) => name(s.node) + " " + Math.round(s.previousRect.top) + "→" + Math.round(s.currentRect.top) + " h" + Math.round(s.previousRect.height) + "→" + Math.round(s.currentRect.height)) });
    }).observe({ type: "layout-shift", buffered: true });
  } catch {}
})();`;

type Write = { t: number; kind: string; y?: number; top?: number };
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

async function myAgentReady(page: Page, l: Locale, what: string, query = ""): Promise<void> {
  await page.goto(`${BASE()}/${l}/dashboard/my-agent${query}`);
  for (const id of TILES) await until(`${what}: the ${id} tile`, tile(page, id).waitFor());
  await networkQuiet(page, `${what}: the page's first loads`);
}

/** A signed-in session with the open recorder installed in every document. */
async function session(l: Locale, w: Width, account: number, motion: "reduce" | "no-preference" = "reduce"): Promise<{ context: BrowserContext; page: Page }> {
  const s = await newSession(l, w);
  await s.context.addInitScript(INSTRUMENT);
  await s.context.addInitScript(RECORDER);
  if (motion !== "reduce") await s.page.emulateMedia({ reducedMotion: motion });
  await signIn(s.page, l, account);
  return s;
}

void runSuite(async () => {
  // ── 1. Presence controls (fr 390) ──────────────────────────────────────
  {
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
    await context.close();
  }

  // ── 2. The fix, reduced motion ─────────────────────────────────────────
  for (const [i, l] of LOCALES.entries()) {
    for (const w of WIDTHS) {
      const { context, page } = await session(l, w, ACCOUNTS["tile-open"][i]);
      await myAgentReady(page, l, `${l} ${w}`);
      await step(page, `${l} ${w} · the page direction`, async () => {
        const dir = await page.evaluate(() => getComputedStyle(document.documentElement).direction);
        assert.equal(dir, l === "he" ? "rtl" : "ltr");
      });

      // WebKit pass (--engine webkit): only the hold checks and the cold loads.
      if (!WEBKIT) {
      const landings = new Map<string, number[]>();
      let opens = 0;
      const before = failures.count;
      for (const target of TILES) {
        // 5 DIFFERENT previous tiles; the order STARTS from a tile that is not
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
      if (failures.count === before) ok(`${l} ${w}: ${opens} opens (each tile ${OPENS}× from 5 different open tiles): heading in [0, ${BAND}] px under the header from the first frame, same place every time; ${[...landings].map(([t, ls]) => `${t} ${fmt(ls[0])}`).join(", ")}`);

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

      // THE HOLD (VP conditions): a warm open with no shift writes ONCE (the
      // reveal), nothing after; the hold ends by 2.5 s with NO listener left.
      await step(page, `${l} ${w} · warm open voice: writes + hard bound (previous tools)`, async () => {
        const t0 = await pageNow(page);
        await clickOpen(page, "voice");
        await readOpen(page, "warm voice");
        await until("the reveal's listeners to be removed (hard bound 2.5 s)", page.waitForFunction((t) => (globalThis as unknown as { __listenersSince: (t: number) => number }).__listenersSince(t) === 0, t0, { timeout: 4000 }));
        const ended = (await pageNow(page)) - t0;
        const w1 = await writesSince(page, t0);
        assert.ok(ended <= 2500 + 150, `the hold ended at ${Math.round(ended)} ms (> 2.5 s + 150 ms slack)`);
        assert.equal(w1.length, 1, `exactly ONE write (the reveal), none from the hold: ${JSON.stringify(w1)}`);
        // Never resumes: a shift after the end is not corrected by the page.
        const t1 = await pageNow(page);
        await page.evaluate(() => {
          const pad = document.createElement("div");
          pad.style.cssText = "height:120px;overflow-anchor:none";
          const grid = document.querySelector("[data-tile]")?.parentElement;
          grid?.parentElement?.insertBefore(pad, grid);
        });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        assert.deepEqual(await writesSince(page, t1), [], "after the hold ended, a shift gets no write");
        await page.evaluate(() => document.querySelector("[data-tile]")?.parentElement?.previousElementSibling?.remove());
        ok(`${l} ${w}: a warm open writes once (the reveal), the hold makes 0 writes, ends at ${Math.round(ended)} ms with 0 listeners left, and never resumes`);
      });
      // PRESENCE for the narrowed listener count (fr 390, fail-fast): a planted
      // "hold" that registers like the reveal (one function, capture, all six
      // intent types) and LEAVES its listener attached after a wheel must be
      // counted (> 0), and nothing once it is removed.
      if (l === "fr" && w === 390) {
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

      // A user wheel 300 ms after the reveal. Presence first (fr 390): a
      // planted "hold" that writes after the input must make the verdict RED.
      if (l === "fr" && w === 390) {
        await named(page, `${l} ${w} · PRESENCE: a planted hold that writes after the wheel`, async () => {
          await page.evaluate(() =>
            window.addEventListener("wheel", () => requestAnimationFrame(() => window.scrollBy({ top: 1, behavior: "instant" })), { passive: true }),
          );
          const v = await wheelAfterReveal(page, w, "persona");
          assert.ok(v.problem, `PRESENCE: a hold writing after the wheel must be RED; the verdict passed: ${v.detail}`);
          ok(`${l} ${w}: presence: a planted hold writing after the wheel is seen RED (${v.problem})`);
          await myAgentReady(page, l, `${l} ${w} after the wheel presence`);
        });
      }
      await step(page, `${l} ${w} · a user wheel 300 ms after the reveal`, async () => {
        const v = await wheelAfterReveal(page, w, (await openTileId(page)) === "persona" ? "voice" : "persona");
        assert.equal(v.problem, null, `${v.problem} ${v.detail}`);
        ok(`${l} ${w}: a wheel ${v.dir > 0 ? "down" : "up"} 300 ms after the reveal (room ${v.room} px; pointer over ${v.under}): the page follows the user (scrollY ${v.y0} → ${v.y1}), the hold's writes after it = 0 (even with a 150 px shift), its listeners gone at the wheel`);
      });

      // COLD LOADS: a FRESH navigation to ?tile=<x> (e-mails, alerts and
      // onboarding links land there; main fails it 100 % at 1280, 918 px):
      // 5 per tile, the page still mounting; settled, the heading in the band
      // and the title fully visible.
      const cold = new Map<string, number[]>();
      const coldLog: string[] = [];
      const coldBefore = failures.count;
      for (const id of TILES) {
        for (let k = 0; k < OPENS; k++) {
          await step(page, `${l} ${w} · cold load ?tile=${id} ${k + 1}/${OPENS}`, async () => {
            const r = await coldLoad(page, l, id);
            assert.equal(openProblem(r, id), null, `${openProblem(r, id)} ${JSON.stringify({ ...r, frames: r.frames.slice(-3) })}`);
            cold.set(id, [...(cold.get(id) ?? []), lastTop(r) - r.header]);
            // The layout shifts of this load and the page's writes (reveal + hold corrections).
            const log = await page.evaluate(() => ({
              writes: ((globalThis as unknown as { __writes: Write[] }).__writes ?? []).map((x) => `${Math.round(x.t)}:${x.kind}`),
              // The hold's corrections: every window.scrollTo after the first (the reveal), in px.
              corrections: ((globalThis as unknown as { __writes: Write[] }).__writes ?? [])
                .filter((x) => x.kind === "window.scrollTo")
                .slice(1)
                .map((x) => (typeof x.top === "number" && typeof x.y === "number" ? Math.round(x.top - x.y) : 0)),
              shifts: (globalThis as unknown as { __shifts: { t: number; value: number; y: number; sources: string[] }[] }).__shifts ?? [],
            }));
            coldLog.push(`  ${l} ${w} ${id} #${k + 1}: final ${fmt(lastTop(r) - r.header)} px, title ${titleVisible(r) ? "visible" : "NOT visible"}; hold corrections ${log.corrections.length}${log.corrections.length ? ` (${log.corrections.join(", ")} px)` : ""}; writes ${log.writes.length} [${log.writes.join(" ")}]; shifts ${log.shifts.length}${log.shifts.length ? ": " + log.shifts.map((x) => `${x.t}ms v${x.value} y${x.y} {${x.sources.join("; ")}}`).join(" | ") : ""}`);
          });
        }
      }
      console.log(`cold loads ${l} ${w}: the page's scroll writes (ms:kind; 1 = the reveal, more = hold corrections) and the layout shifts (Chromium anchoring did not absorb what shows here):\n${coldLog.join("\n")}`);
      if (failures.count === coldBefore) ok(`${l} ${w}: ${TILES.length * OPENS} cold loads (?tile=, page.goto each, 5 per tile): heading in [0, ${BAND}] px, title visible, settled; ${[...cold].map(([t, ls]) => `${t} ${ls.map(fmt).join("/")}`).join(", ")}`);
      await context.close();
    }
  }

  // ── 2b. Each sign of intent stops the reveal at once, for good (fr 390) ──
  {
    const { context, page } = await session("fr", 390, ACCOUNTS["tile-open"][1]);
    await myAgentReady(page, "fr", "intents");
    const INTENTS: [string, (p: Page) => Promise<void>][] = [
      ["a touch move", (p) => p.evaluate(() => void window.dispatchEvent(new Event("touchmove")))],
      ["a touch start", (p) => p.evaluate(() => void window.dispatchEvent(new Event("touchstart")))],
      ["a scrolling key (PageDown)", (p) => p.keyboard.press("PageDown")],
      ["a scrolling key (ArrowDown)", (p) => p.keyboard.press("ArrowDown")],
      ["a scrolling key (Space)", (p) => p.keyboard.press(" ")],
      ["a scrolling key (Home)", (p) => p.keyboard.press("Home")],
      ["a scrolling key (Tab)", (p) => p.keyboard.press("Tab")],
      // down at the right edge, released far away: no click lands on a control
      ["a pointer down at the right edge (the scrollbar's place)", async (p) => { const vw = await p.evaluate(() => innerWidth); await p.mouse.move(vw - 3, 420); await p.mouse.down(); await p.mouse.move(vw - 3, 5); await p.mouse.up(); }],
      ["focus into a field", (p) => p.evaluate(() => (document.querySelector("[data-tile-panel] input, [data-tile-panel] textarea") as HTMLElement | null)?.focus({ preventScroll: true }))],
    ];
    // The keys that scroll, their direction and the least move they make.
    const KEY_MOVE: Record<string, [number, number]> = {
      "a scrolling key (PageDown)": [1, 100],
      "a scrolling key (ArrowDown)": [1, 20],
      "a scrolling key (Space)": [1, 100],
      "a scrolling key (Home)": [-1, 100],
    };
    const order = ["voice", "persona", "business"] as const;
    for (const [k, [what, act]] of INTENTS.entries()) {
      const open = await openTileId(page);
      // A key that scrolls DOWN needs room below: a long panel (business, else tools).
      const id = KEY_MOVE[what]?.[0] === 1 ? (open === "business" ? "tools" : "business") : order[k % 2 === 0 ? 0 : 1] === open ? order[2] : order[k % 2];
      await step(page, `fr 390 · intent: ${what} (open ${id})`, async () => {
        const t0 = await pageNow(page);
        await clickOpen(page, id);
        await readOpen(page, `open ${id}`);
        assert.ok((await listenersSince(page, t0)) > 0, "presence: the reveal's listeners are attached before the intent");
        if (what === "focus into a field") assert.ok(await page.evaluate(() => !!document.querySelector("[data-tile-panel] input, [data-tile-panel] textarea")), `the ${id} panel has a field`);
        // A key goes to the page, not to the tile button (Space would press it).
        if (what.startsWith("a scrolling key")) await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        const move = KEY_MOVE[what];
        const room = await scrollRoom(page);
        if (move) {
          // The room check: the key's direction must have room, else the "the page followed" read is meaningless.
          const r0 = move[0] > 0 ? room.down : room.up;
          assert.ok(r0 >= move[1], `${what}: only ${r0} px of room ${move[0] > 0 ? "down" : "up"} (need ${move[1]}) on ${id}`);
        }
        const yk = await page.evaluate(() => Math.round(scrollY));
        const ti = await pageNow(page);
        await act(page);
        assert.equal(await listenersSince(page, t0), 0, `the reveal's listeners are removed at ${what}`);
        if (move) await until(`${what}: the page to follow the key (≥ ${move[1]} px ${move[0] > 0 ? "down" : "up"})`, page.waitForFunction(([y00, d, m]) => (scrollY - y00) * d >= m, [yk, move[0], move[1]] as const, { timeout: 5000 }));
        await page.evaluate(() => {
          const pad = document.createElement("div");
          pad.style.cssText = "height:90px;overflow-anchor:none";
          const grid = document.querySelector("[data-tile]")?.parentElement;
          grid?.parentElement?.insertBefore(pad, grid);
        });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
        const after = (await writesSince(page, ti)).filter((x) => x.kind !== "scrollTop=" || what !== "a scrolling key (Tab)");
        await page.evaluate(() => document.querySelector("[data-tile]")?.parentElement?.previousElementSibling?.remove());
        assert.deepEqual(after, [], `0 page scroll writes after ${what} (a planted 90 px shift is not corrected): ${JSON.stringify(after)}`);
        ok(`fr 390: ${what}: the reveal stops at once (listeners removed) and never resumes (0 writes after it, even with a shift)`);
      });
      // Back to a known state (Home / Tab may have moved focus or scroll).
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    }
    // A panel change: closing the open tile ends the hold (its frame loop sees the panel gone).
    await step(page, "fr 390 · intent: a panel change (close)", async () => {
      const open = (await openTileId(page)) ?? "voice";
      const id = open === "voice" ? "persona" : "voice";
      const t0 = await pageNow(page);
      await clickOpen(page, id);
      await readOpen(page, `open ${id}`);
      await tile(page, id).evaluate((b) => (b as HTMLElement).click());
      await until("the reveal's listeners to go after the panel closed", page.waitForFunction((t) => (globalThis as unknown as { __listenersSince: (t: number) => number }).__listenersSince(t) === 0, t0, { timeout: 1000 }));
      ok("fr 390: a panel change (the open tile closed): the reveal's listeners are gone within a frame");
    });
    await context.close();
  }

  // ── 3. Normal motion: animated, settled in the band within 300 ms ───────
  //    PRESENCE first (fr 390): the OLD offset read re-planted in-page (the
  //    heading's offsetTop answers the rect including the fade-up slide, as
  //    before d7cdee56) → the settle verdict must be RED (the overshoot).
  const MOTION_RUNS: [Locale, Width, boolean][] = WEBKIT ? [] : [["fr", 390, true], ...LOCALES.flatMap((x) => WIDTHS.map((y): [Locale, Width, boolean] => [x, y, false]))];
  for (const [l, w, plantOld] of MOTION_RUNS) {
    const { context, page } = await session(l, w, ACCOUNTS["tile-open"][l === "he" ? 1 : 0], "no-preference");
    await myAgentReady(page, l, `${l} ${w} normal motion${plantOld ? " (old offset planted)" : ""}`);
    if (plantOld) {
      await page.evaluate(() => {
        const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop")!;
        Object.defineProperty(HTMLElement.prototype, "offsetTop", {
          ...d,
          get(this: HTMLElement) {
            const own = d.get!.call(this) as number;
            if (!this.hasAttribute("data-tile-heading")) return own;
            // The old read: heading rect − wrapper rect (the slide included),
            // minus the card's own offset (added by the chain walk).
            const card = this.closest("[data-tile-panel]") as HTMLElement | null;
            const room = card?.parentElement;
            if (!card || !room) return own;
            return this.getBoundingClientRect().top - room.getBoundingClientRect().top - (d.get!.call(card) as number);
          },
        });
      });
    }
    await setTrace(page, 700);
    const what = `${l} ${w} normal motion${plantOld ? " (old offset planted)" : ""}`;
    const judge = async () => {
      await clickOpen(page, "business");
      const r = await readOpen(page, "normal motion business");
      const sp = sensorProblem(r, "business");
      assert.equal(sp, null, sp ?? "");
      const fadeRunning = await page.evaluate(() => document.querySelector("[data-tile-panel]")?.getAnimations().filter((x) => x.playState === "running").length ?? -1);
      const v = settleVerdict(r);
      if (plantOld) {
        assert.ok(v.problem, `PRESENCE: the old offset read must make the settle verdict RED; it passed: ${v.line}`);
        ok(`presence: ${what}: the settle verdict is RED (${v.problem.split(" (")[0]})`);
      } else {
        // The heading is judged AFTER the panel's 600 ms fade-up: none running at the final read.
        assert.equal(fadeRunning, 0, `the panel's fade is still running at the final read (${fadeRunning})`);
        assert.equal(v.problem, null, v.problem ?? "");
        ok(`${what}: animated over ${v.distinct} positions, scroll settled at ${v.settledAt} ms (≤ ${SMOOTH_MS} + ${FRAME_SLACK_MS}), heading ${fmt(v.final - r.header)} px under the header after the fade (no animation running)`);
      }
    };
    // The re-planted old read is a presence control: fail-fast.
    if (plantOld) await named(page, `${what} · business (previous none)`, judge);
    else await step(page, `${what} · business (previous none)`, judge);
    await context.close();
  }

  // The ONE final verdict: every recorded failure, listed.
  failures.throwIfAny();
});

/**
 * A COLD load of ?tile=<id> (page.goto: a fresh navigation, the page still
 * mounting), then the heading of that tile's panel read every frame until it
 * and scrollY have not moved for 10 frames (timeout 8 s, naming it).
 */
async function coldLoad(page: Page, l: Locale, id: string): Promise<OpenRead> {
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
  // The settled reads only: a cold load is judged once it has settled.
  return { frames: frames.slice(-10), want: id, yBefore: frames[0]?.y ?? 0, ...(await geometry(page, id)) };
}

/** The room the page has to scroll: down (to its end) and up (to its top). */
const scrollRoom = (page: Page) => page.evaluate(() => ({ down: Math.round(document.documentElement.scrollHeight - innerHeight - scrollY), up: Math.round(scrollY) }));

/**
 * Opens `id` (a real click), waits 300 ms after the reveal, then a user wheel
 * of 240 px in the direction with room (up at the page's bottom), the pointer
 * over the page itself (its gutter, never a field: the element under it is
 * named). THE VERDICT: the reveal's listeners are gone right after the wheel;
 * the page's scroll writes after the wheel = 0, even with a planted 150 px
 * shift; the page followed the user (>= 100 px in the wheel's direction).
 */
async function wheelAfterReveal(page: Page, w: Width, id: string): Promise<{ problem: string | null; detail: string; dir: number; room: number; under: string; y0: number; y1: number }> {
  const t0 = await pageNow(page);
  await clickOpen(page, id);
  await readOpen(page, `${id} before the wheel`);
  await page.waitForFunction((t) => performance.now() - t >= 300, t0);
  const room = await scrollRoom(page);
  const dir = room.down >= 240 ? 1 : room.up >= 240 ? -1 : 0;
  if (dir === 0) return { problem: `no 240 px of room either way (down ${room.down}, up ${room.up})`, detail: "", dir, room: 0, under: "", y0: 0, y1: 0 };
  // The pointer over the page's gutter at mid-height: not a field, not a scroller.
  const x = 4;
  const y = Math.round((await page.evaluate(() => innerHeight)) / 2);
  const under = await page.evaluate(([px, py]) => {
    const el = document.elementFromPoint(px, py);
    if (!el) return "nothing";
    const scroller = el.closest("input, textarea, select, [contenteditable]") ?? [el, ...((): Element[] => { const a: Element[] = []; for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) a.push(n); return a; })()].find((n) => /(auto|scroll)/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight);
    return `${el.tagName.toLowerCase()}.${String(el.getAttribute("class") ?? "").split(/\s+/).slice(0, 2).join(".")}${scroller ? " INSIDE A FIELD / SCROLLER" : ""}`;
  }, [x, y] as const);
  if (under.includes("INSIDE")) return { problem: `the pointer is over a field / an inner scroller: ${under}`, detail: "", dir, room: 0, under, y0: 0, y1: 0 };
  const y0 = await page.evaluate(() => Math.round(scrollY));
  const seen = await page.evaluate(() => (globalThis as unknown as { __wheelSeen: number }).__wheelSeen);
  const tw = await pageNow(page);
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, 240 * dir);
  // The wheel EVENT reached the page (mouse.wheel resolves before it does).
  await until("the wheel event to reach the page", page.waitForFunction((n) => (globalThis as unknown as { __wheelSeen: number }).__wheelSeen > n, seen, { timeout: 5000 }));
  const listeners = await listenersSince(page, t0);
  let followed = true;
  try {
    await page.waitForFunction(([y00, d]) => (scrollY - y00) * d >= 100, [y0, dir] as const, { timeout: 5000 });
  } catch {
    followed = false;
  }
  await page.evaluate(() => {
    const pad = document.createElement("div");
    pad.style.cssText = "height:150px;overflow-anchor:none";
    const grid = document.querySelector("[data-tile]")?.parentElement;
    grid?.parentElement?.insertBefore(pad, grid);
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  const after = await writesSince(page, tw);
  await page.evaluate(() => document.querySelector("[data-tile]")?.parentElement?.previousElementSibling?.remove());
  const y1 = await page.evaluate(() => Math.round(scrollY));
  const detail = `(dir ${dir}, room down ${room.down} / up ${room.up}, under ${under}, scrollY ${y0} → ${y1}, listeners ${listeners}, writes after ${JSON.stringify(after)})`;
  let problem: string | null = null;
  if (after.length) problem = `${after.length} page scroll write(s) after the wheel`;
  else if (listeners !== 0) problem = `${listeners} reveal listener(s) still attached right after the wheel`;
  else if (!followed) problem = `the page did not follow the wheel (≥ 100 px ${dir > 0 ? "down" : "up"})`;
  return { problem, detail, dir, room: dir > 0 ? room.down : room.up, under, y0, y1 };
}

/**
 * The normal-motion verdict: the SCROLL settles (scrollY stops changing) by
 * 300 ms + 2 frames, it was animated (>= 2 positions before), and the heading
 * at the end of the 700 ms trace (after the 600 ms fade-up) is in the band.
 */
function settleVerdict(r: OpenRead): { problem: string | null; settledAt: number; distinct: number; final: number; line: string } {
  const final = lastTop(r);
  const finalY = r.frames[r.frames.length - 1].y;
  let settledAt = Number.POSITIVE_INFINITY;
  for (let k = 0; k < r.frames.length; k++) if (r.frames.slice(k).every((f) => f.y === finalY)) { settledAt = r.frames[k].t; break; }
  const distinct = new Set(r.frames.filter((f) => f.t < settledAt).map((f) => f.y)).size;
  const line = r.frames.map((f) => `${f.t}:${fmt(f.top)}/${f.y}`).join(" ");
  let problem: string | null = null;
  if (!(final >= r.header - 0.5 && final <= r.header + BAND)) problem = `the heading ends at ${final}px vs header ${r.header}px (${line})`;
  else if (settledAt > SMOOTH_MS + FRAME_SLACK_MS) problem = `the scroll settled at ${settledAt} ms > ${SMOOTH_MS} + ${FRAME_SLACK_MS} ms (${line})`;
  else if (distinct < 2) problem = `not animated (${distinct} positions before settling: ${line})`;
  return { problem, settledAt, distinct, final, line };
}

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

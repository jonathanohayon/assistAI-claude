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
//    Every failure names locale / width / iteration / previous tile and
//    takes a review capture. Expected time: ~6 min (4 × (60 clicks + 30 cold
//    loads ≈ 1.3 min) + presence + normal motion).
// 3. NORMAL MOTION (fr × 390 / 1280): the reveal is animated and settles in
//    the band within 300 ms (+ 2 frames of measurement slack).
import {
  ACCOUNTS,
  BASE,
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

const LOCALES: Locale[] = ["fr", "he"];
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

/** Runs one step; a failure is rethrown NAMED (`ctx`: locale / width / iteration / previous tile) after a review capture. */
async function named<T>(page: Page, ctx: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    await captureForReview(page, `fail-${ctx.replace(/[^a-z0-9]+/gi, "-")}`);
    throw new Error(`${ctx}: ${e instanceof Error ? e.message : String(e)}`);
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
      const dir = await page.evaluate(() => getComputedStyle(document.documentElement).direction);
      assert.equal(dir, l === "he" ? "rtl" : "ltr", `${l} ${w}: the page direction`);

      const landings = new Map<string, number[]>();
      let opens = 0;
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
            await named(page, ctx, async () => {
              await clickOpen(page, id);
              const r = await readOpen(page, ctx);
              const why = openProblem(r, id);
              assert.equal(why, null, `${why} ${JSON.stringify(r)}`);
              opens++;
              if (id === target) landings.set(target, [...(landings.get(target) ?? []), lastTop(r) - r.header]);
            });
          }
        }
        const ls = landings.get(target) ?? [];
        assert.ok(ls.length === OPENS && Math.max(...ls) - Math.min(...ls) <= 1, `${l} ${w}: ${target}'s ${OPENS} opens land at the same place: ${ls.join(", ")} px under the header`);
      }
      ok(`${l} ${w}: ${opens} opens (each tile ${OPENS}× from 5 different open tiles): heading in [0, ${BAND}] px under the header from the first frame, same place every time; ${[...landings].map(([t, ls]) => `${t} ${fmt(ls[0])}`).join(", ")}`);

      // Its own case: a click on the ALREADY-OPEN tile closes it (main's
      // toggle, config-form.tsx onClick, kept): no panel left, nothing revealed.
      await named(page, `${l} ${w} · click the already-open tile`, async () => {
        const open = await openTileId(page);
        assert.ok(open, "a tile is open before the toggle");
        await tile(page, open as string).click();
        await until(`the ${open} tile to close`, page.locator(`[data-tile="${open}"][aria-pressed="false"]`).waitFor());
        const left = await page.evaluate(() => document.querySelectorAll("[data-tile-panel]").length);
        assert.equal(left, 0, `no panel after closing ${open}`);
        ok(`${l} ${w}: a click on the already-open tile (${open}) closes it: aria-pressed false, no panel (main's toggle, kept)`);
      });

      // One tile traced frame by frame for ~500 ms after the click.
      await named(page, `${l} ${w} · persona 500 ms trace (previous voice)`, async () => {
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
      await named(page, `${l} ${w} · in-place open tools (previous persona)`, async () => {
        const still = await inPlaceOpen(page, "tools");
        assert.equal(inPlaceProblem(still, "tools"), null, `${inPlaceProblem(still, "tools")} ${JSON.stringify(still)}`);
        ok(`${l} ${w}: an open already in place (persona → tools, heading at ${fmt(lastTop(still) - still.header)} px) keeps scrollY ${still.yBefore} on all ${still.frames.length} frames`);
      });

      // COLD LOADS: a FRESH navigation to ?tile=<x> (e-mails, alerts and
      // onboarding links land there; main fails it 100 % at 1280, 918 px):
      // 5 per tile, the page still mounting; settled, the heading in the band
      // and the title fully visible.
      const cold = new Map<string, number[]>();
      for (const id of TILES) {
        for (let k = 0; k < OPENS; k++) {
          await named(page, `${l} ${w} · cold load ?tile=${id} ${k + 1}/${OPENS}`, async () => {
            const r = await coldLoad(page, l, id);
            assert.equal(openProblem(r, id), null, `${openProblem(r, id)} ${JSON.stringify({ ...r, frames: r.frames.slice(-3) })}`);
            cold.set(id, [...(cold.get(id) ?? []), lastTop(r) - r.header]);
          });
        }
      }
      ok(`${l} ${w}: ${TILES.length * OPENS} cold loads (?tile=, page.goto each, 5 per tile): heading in [0, ${BAND}] px, title visible, settled; ${[...cold].map(([t, ls]) => `${t} ${ls.map(fmt).join("/")}`).join(", ")}`);
      await context.close();
    }
  }

  // ── 3. Normal motion: animated, settled in the band within 300 ms ───────
  for (const w of WIDTHS) {
    const { context, page } = await session("fr", w, ACCOUNTS["tile-open"][0], "no-preference");
    await myAgentReady(page, "fr", `fr ${w} normal motion`);
    await setTrace(page, 700);
    const r = await named(page, `fr ${w} · normal motion business (previous none)`, async () => {
      await clickOpen(page, "business");
      return readOpen(page, "normal motion business");
    });
    const s = sensorProblem(r, "business");
    assert.equal(s, null, `fr ${w} normal motion: ${s}`);
    const final = lastTop(r);
    const settledAt = (() => {
      for (let k = 0; k < r.frames.length; k++) if (r.frames.slice(k).every((f) => Math.abs(f.top - final) <= 1)) return r.frames[k].t;
      return Number.POSITIVE_INFINITY;
    })();
    const distinct = new Set(r.frames.filter((f) => f.t < settledAt).map((f) => Math.round(f.top))).size;
    const line = r.frames.map((f) => `${f.t}:${fmt(f.top)}`).join(" ");
    assert.ok(final >= r.header - 0.5 && final <= r.header + BAND, `fr ${w} normal motion: settles at ${final}px vs header ${r.header}px (${line})`);
    assert.ok(settledAt <= SMOOTH_MS + FRAME_SLACK_MS, `fr ${w} normal motion: settled at ${settledAt} ms > ${SMOOTH_MS} + ${FRAME_SLACK_MS} ms (${line})`);
    assert.ok(distinct >= 2, `fr ${w} normal motion: the reveal is animated (${distinct} distinct positions before settling: ${line})`);
    ok(`fr ${w} normal motion: animated over ${distinct} positions, settled ${fmt(final - r.header)} px under the header at ${settledAt} ms (≤ ${SMOOTH_MS} + ${FRAME_SLACK_MS})`);
    await context.close();
  }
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

// A TILE OPENS WITH ITS HEADING UNDER THE HEADER (09/12 "off-heading open").
// On /{l}/dashboard/my-agent. The opened panel is identified by ITS OWN id
// (data-tile-panel="<tile id>", the same id as its tile's data-tile), never
// by "the first element matching a class" (suite 90 read the #live-test div
// that way); every read asserts the panel it measured is the open tile's.
// The sticky header is found by its computed style (position: sticky).
//
// 0. MAIN'S BEHAVIOUR FIRST (printed as a table, fr × 390 / 1280): today's
//    open re-created in-page on this build: the new writer disabled
//    (window.scrollTo is a no-op for these opens; the old writers used
//    scrollIntoView), and main's two writers planted:
//      - the deep-link writer: on a ?tile= open (history.pushState, as suite
//        90 opened), a frame later the tile GRID scrolled to its top;
//      - the panel writer: when the panel mounts, if its top is within 96 px
//        of the viewport bottom or below, the panel scrollIntoView (start,
//        its scroll-mt-24).
//    The timing is approximate (the grid's frame is taken at pushState, the
//    panel's at its mount). Per tile × 5 opens: the heading's top relative
//    to the header's bottom and whether its title is fully visible, for the
//    link (2 writers) and the click (the panel writer only). Reported, not
//    asserted: it is the baseline the VP ranks the defect on.
// 1. PRESENCE CONTROLS (fr 390): the open's sensor sees (a) the two-writer
//    open re-created → red, (b) a planted late jump → red, (c) a planted
//    1-frame twitch on an open already in place → red.
// 2. THE FIX, fr + he × 390 + 1280, reduced motion (the harness default):
//    every tile opened 5× from 5 different open tiles (real clicks); after
//    EVERY open the heading's top is in [header, header + 24] from the FIRST
//    frame after the click (instant), the same place every time, the title
//    fully visible; one 500 ms frame trace; a ?tile= link; an open whose
//    heading is already in place does NOT move the page (scrollY unchanged).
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

/** A real click on a tile (Playwright brings it into view first, as a user scrolls to it). */
async function clickOpen(page: Page, id: string): Promise<void> {
  await tile(page, id).click();
  await until(`the ${id} tile to be the open one`, page.locator(`[data-tile="${id}"][aria-pressed="true"]`).waitFor());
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

/** Main's open re-created in this page (see the header): the new writer off, the two old writers planted. */
async function plantMainOpen(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as unknown as { __mainLink: boolean };
    g.__mainLink = false;
    window.scrollTo = () => {};
    // The panel writer, at the panel's mount (main: config-form.tsx panel effect).
    new MutationObserver((records) => {
      for (const rec of records)
        for (const added of rec.addedNodes) {
          // The card mounts alone (a tile switch) or inside its room wrapper (the first open).
          const n = added instanceof HTMLElement ? (added.hasAttribute("data-tile-panel") ? added : added.querySelector<HTMLElement>("[data-tile-panel]")) : null;
          if (!n) continue;
          const room = n.parentElement;
          if (room) room.style.minHeight = "";
          if (n.getBoundingClientRect().top < window.innerHeight - 96) continue;
          n.scrollIntoView({ behavior: "auto", block: "start" });
        }
    }).observe(document.body, { childList: true, subtree: true });
    // The deep-link writer: a frame after a ?tile= open, the grid to its top.
    const push = history.pushState.bind(history);
    history.pushState = (...args: Parameters<History["pushState"]>) => {
      push(...args);
      if (!g.__mainLink) return;
      requestAnimationFrame(() => document.querySelector("[data-tile]")?.closest("section")?.scrollIntoView({ behavior: "auto", block: "start" }));
    };
  });
}

/** Main's ?tile= open of `id` (recorded from that moment). */
async function mainLinkOpen(page: Page, id: string): Promise<void> {
  await page.evaluate((t) => {
    const g = globalThis as unknown as { __mainLink: boolean; __tileRecord: (id: string) => void };
    g.__mainLink = true;
    g.__tileRecord(t);
    history.pushState(null, "", `?tile=${t}`);
    g.__mainLink = false;
  }, id);
  await until(`main's ?tile=${id} open`, page.locator(`[data-tile="${id}"][aria-pressed="true"]`).waitFor());
}

void runSuite(async () => {
  // ── 0. MAIN'S BEHAVIOUR (reported first) ────────────────────────────────
  for (const w of WIDTHS) {
    const { context, page } = await session("fr", w, ACCOUNTS["tile-open"][0]);
    await myAgentReady(page, "fr", `main fr ${w}`);
    await plantMainOpen(page);
    const rows: string[] = [];
    let offHeading = 0;
    let total = 0;
    for (const target of TILES) {
      const link: string[] = [];
      const click: string[] = [];
      const others = TILES.filter((t) => t !== target);
      for (let k = 0; k < OPENS; k++) {
        // the link (2 writers), from a different open tile each time
        await mainLinkOpen(page, others[k % others.length]);
        await readOpen(page, `main fr ${w} link ${others[k % others.length]}`);
        await mainLinkOpen(page, target);
        const r = await readOpen(page, `main fr ${w} link ${target}`);
        const s = sensorProblem(r, target);
        assert.equal(s, null, `main fr ${w} link ${target}: the sensor is not on the opened panel: ${s}`);
        link.push(`${fmt(lastTop(r) - r.header)}${titleVisible(r) ? "" : "✗"}`);
        // the click (the panel writer only)
        await clickOpen(page, others[(k + 1) % others.length]);
        await readOpen(page, `main fr ${w} click ${others[(k + 1) % others.length]}`);
        await clickOpen(page, target);
        const c = await readOpen(page, `main fr ${w} click ${target}`);
        assert.equal(sensorProblem(c, target), null, `main fr ${w} click ${target}: ${sensorProblem(c, target)}`);
        click.push(`${fmt(lastTop(c) - c.header)}${titleVisible(c) ? "" : "✗"}`);
        for (const x of [r, c]) {
          total++;
          const d = lastTop(x) - x.header;
          if (d < -0.5 || d > BAND || !titleVisible(x)) offHeading++;
        }
      }
      rows.push(`  ${target.padEnd(8)} | link: ${link.join(" ").padEnd(34)} | click: ${click.join(" ")}`);
    }
    console.log(
      `MAIN re-created, fr ${w} (heading top − header bottom, px; ✗ = title NOT fully visible; 5 opens each from a different open tile):\n` +
        `  tile     | link (?tile=, 2 writers)            | click (panel writer only)\n${rows.join("\n")}\n` +
        `  → ${offHeading}/${total} opens outside [0, ${BAND}] px or with the title not fully visible`,
    );
    ok(`main fr ${w}: baseline measured on the opened panel itself (by its id) for ${total} opens; table above`);
    await context.close();
  }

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
        const others = TILES.filter((t) => t !== target);
        for (let k = 0; k < OPENS; k++) {
          // From a DIFFERENT previously open tile each time (5 others, 5 opens).
          const from = others[k % others.length];
          for (const id of [from, target]) {
            await clickOpen(page, id);
            const r = await readOpen(page, `${l} ${w} open ${id}`);
            const why = openProblem(r, id);
            if (why) await capture(page, `tile-open-${l}-${w}-${id}-fail`);
            assert.equal(why, null, `${l} ${w}: open ${id}${id === target ? ` (from ${from})` : ""}: ${why} ${JSON.stringify(r)}`);
            opens++;
            if (id === target) landings.set(target, [...(landings.get(target) ?? []), lastTop(r) - r.header]);
          }
        }
        const ls = landings.get(target) ?? [];
        assert.ok(ls.length === OPENS && Math.max(...ls) - Math.min(...ls) <= 1, `${l} ${w}: ${target}'s ${OPENS} opens land at the same place: ${ls.join(", ")} px under the header`);
      }
      ok(`${l} ${w}: ${opens} opens (each tile ${OPENS}× from 5 different open tiles): heading in [0, ${BAND}] px under the header from the first frame, same place every time; ${[...landings].map(([t, ls]) => `${t} ${fmt(ls[0])}`).join(", ")}`);

      // One tile traced frame by frame for ~500 ms after the click.
      await clickOpen(page, "voice");
      await readOpen(page, `${l} ${w} voice before the trace`);
      await setTrace(page, 500);
      await clickOpen(page, "persona");
      const trace = await readOpen(page, `${l} ${w} persona trace`);
      await setTrace(page, 0);
      assert.equal(openProblem(trace, "persona"), null, `${l} ${w}: persona traced over 500 ms: ${openProblem(trace, "persona")} ${JSON.stringify(trace)}`);
      assert.ok(trace.frames.length >= 10, `${l} ${w}: the trace read ${trace.frames.length} frames in 500 ms`);
      ok(`${l} ${w}: persona traced over ${trace.frames.length} frames (~500 ms): top ${trace.frames[0].top} on every frame from the first (header ${trace.header})`);
      await capture(page, `tile-open-${l}-${w}-persona`);

      // An open whose heading is already in place: the page does not move.
      const still = await inPlaceOpen(page, "tools");
      assert.equal(inPlaceProblem(still, "tools"), null, `${l} ${w}: in-place open: ${inPlaceProblem(still, "tools")} ${JSON.stringify(still)}`);
      ok(`${l} ${w}: an open already in place (persona → tools, heading at ${fmt(lastTop(still) - still.header)} px) keeps scrollY ${still.yBefore} on all ${still.frames.length} frames`);

      // A ?tile= link (the setup checklist's deep link) lands in the band.
      await myAgentReady(page, l, `${l} ${w} ?tile=notifs`, "?tile=notifs");
      await page.evaluate(() => (globalThis as unknown as { __tileRecord: (id: string) => void }).__tileRecord("notifs"));
      const deep = await readOpen(page, `${l} ${w} ?tile=notifs`);
      assert.equal(openProblem(deep, "notifs"), null, `${l} ${w}: ?tile=notifs: ${openProblem(deep, "notifs")} ${JSON.stringify(deep)}`);
      ok(`${l} ${w}: a ?tile=notifs link opens with the heading ${fmt(lastTop(deep) - deep.header)} px under the header`);
      await context.close();
    }
  }

  // ── 3. Normal motion: animated, settled in the band within 300 ms ───────
  for (const w of WIDTHS) {
    const { context, page } = await session("fr", w, ACCOUNTS["tile-open"][0], "no-preference");
    await myAgentReady(page, "fr", `fr ${w} normal motion`);
    await setTrace(page, 700);
    await clickOpen(page, "business");
    const r = await readOpen(page, `fr ${w} normal motion business`);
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

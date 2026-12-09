// A TILE OPENS WITH ITS HEADING UNDER THE HEADER (the 09/12 off-heading open:
// the same open landed at one of two places, the heading off-screen; two
// scroll writers raced, config/tile-reveal.ts). On /{l}/dashboard/my-agent,
// fr + he × 390 + 1280: every tile is opened FIVE times, each time from a
// DIFFERENT previously open tile (real clicks), and after EVERY open (the
// in-between ones too) the opened panel's heading bar:
//   - top in [sticky header bottom, header bottom + 24 px];
//   - the same from the FIRST animation frame after the click (no later
//     jump: reduced motion, the reveal is instant), read until 2 frames agree;
//   - its title fully on screen.
// One tile per locale × width is traced frame by frame for ~500 ms: every
// frame's top is the settled top. A ?tile= link lands the same way.
// The sticky header is found by its computed style (position: sticky), not
// by the attribute the app reads, so a lost attribute shows here.
// PRESENCE CONTROLS (run first, before the long part): the open's sensor
//   (a) sees the 09/12 behaviour re-created in-page (the grid scrolled a frame
//       after the click, the old deep-link's second writer) → red;
//   (b) sees a planted late shift (200 px inserted above the grid two frames
//       after the click) → red (the heading moves after the first frame).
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
const BOUND = 24;

type OpenRead = {
  /** The heading's top on each frame, from the FIRST animation frame after the click. */
  tops: number[];
  header: number;
  titleTop: number;
  titleBottom: number;
  vh: number;
  open: string | null;
  frames: number;
};

/**
 * Installed in every document of the context: a click on a tile starts a
 * per-frame recorder of the opened panel heading's top, armed in the click's
 * CAPTURE phase so its first read is the first frame after the click (before
 * any later writer registered by the app). It stops when the last two of at
 * least 4 reads agree, or after `traceMs` when set.
 */
const RECORDER = `(() => {
  globalThis.__tileOpen = { tops: [], done: true, traceMs: 0 };
  const top = () => {
    const h = document.querySelector("[data-tile-heading]");
    return h ? Math.round(h.getBoundingClientRect().top * 10) / 10 : NaN;
  };
  document.addEventListener("click", (e) => {
    if (!(e.target && e.target.closest && e.target.closest("[data-tile]"))) return;
    const s = globalThis.__tileOpen;
    s.tops = []; s.done = false;
    const t0 = performance.now();
    const step = () => {
      s.tops.push(top());
      const n = s.tops.length, elapsed = performance.now() - t0;
      const stop = s.traceMs > 0 ? elapsed >= s.traceMs : n >= 4 && s.tops[n - 1] === s.tops[n - 2];
      if (stop || elapsed > 5000) { s.done = true; return; }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, true);
})();`;

/** The page's geometry around the open panel (the sticky header found by its computed style). */
const GEOMETRY = () => {
  const headerEl = [...document.querySelectorAll("header")].find((h) => getComputedStyle(h).position === "sticky");
  const title = document.querySelector("[data-tile-heading] h3")?.getBoundingClientRect();
  return {
    header: headerEl ? Math.round(headerEl.getBoundingClientRect().bottom * 10) / 10 : Number.NaN,
    titleTop: title ? title.top : Number.NaN,
    titleBottom: title ? title.bottom : Number.NaN,
    vh: window.innerHeight,
    open: document.querySelector('[data-tile][aria-pressed="true"]')?.getAttribute("data-tile") ?? null,
  };
};

/** The recorder's reads of the last click's open, once it stopped. */
async function readOpen(page: Page, what: string): Promise<OpenRead> {
  await until(`${what}: the open's frame recorder to stop`, page.waitForFunction(() => (globalThis as unknown as { __tileOpen?: { done: boolean } }).__tileOpen?.done === true, undefined, { timeout: 10_000 }));
  const tops = await page.evaluate(() => (globalThis as unknown as { __tileOpen: { tops: number[] } }).__tileOpen.tops.slice());
  const g = await page.evaluate(GEOMETRY);
  return { tops, ...g, frames: tops.length };
}

/** Without a click (a ?tile= link): the heading read per frame until 4 reads with the last two equal. */
async function readNow(page: Page): Promise<OpenRead> {
  const tops = await page.evaluate(async () => {
    const out: number[] = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 5000) {
      await new Promise((r) => requestAnimationFrame(r));
      const h = document.querySelector("[data-tile-heading]");
      out.push(h ? Math.round(h.getBoundingClientRect().top * 10) / 10 : Number.NaN);
      if (out.length >= 4 && out[out.length - 1] === out[out.length - 2]) break;
    }
    return out;
  });
  const g = await page.evaluate(GEOMETRY);
  return { tops, ...g, frames: tops.length };
}

/** The verdict on one open: null = right, else why it is wrong. */
function openProblem(r: OpenRead, want: string): string | null {
  const last = r.tops[r.tops.length - 1];
  if (r.open !== want) return `the open tile is ${r.open}, not ${want}`;
  if (!Number.isFinite(r.header)) return "no sticky header found";
  if (!r.tops.every(Number.isFinite)) return `no opened panel heading on some frame (${r.tops.join(" ")})`;
  if (r.tops.some((t) => Math.abs(t - last) > 1)) return `the heading moves after the first frame: ${r.tops.join(" → ")}`;
  if (last < r.header - 0.5) return `the heading's top ${last}px is above the header's bottom ${r.header}px (off-screen / under the header)`;
  if (last > r.header + BOUND) return `the heading's top ${last}px is more than ${BOUND}px below the header's bottom ${r.header}px`;
  if (r.titleTop < r.header - 0.5 || r.titleBottom > r.vh) return `the title is not fully on screen (${r.titleTop}..${r.titleBottom}, header ${r.header}, viewport ${r.vh})`;
  return null;
}

const tile = (page: Page, id: string) => page.locator(`[data-tile="${id}"]`);

/** Clicks a tile (a real click: Playwright brings it into view first, as a user would scroll to it). */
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

void runSuite(async () => {
  // ── Presence controls first (fr 390, ~1 min): the sensor sees both failures ──
  {
    const { context, page } = await session("fr", 390, ACCOUNTS["tile-open"][0]);
    await myAgentReady(page, "fr", "presence");

    // Control: today's open passes the sensor here (else the plants prove nothing).
    await clickOpen(page, "persona");
    const base = await readOpen(page, "presence base");
    assert.equal(openProblem(base, "persona"), null, `presence base: the persona open must pass before the plants: ${openProblem(base, "persona")} ${JSON.stringify(base)}`);

    // (a) The 09/12 race re-created: the grid scrolled to the top a frame after the click.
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
    ok(`presence (a): the 09/12 two-writer open re-created in-page is seen RED (${whyA})`);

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
    await context.close();
  }

  // ── The opens ──────────────────────────────────────────────────────────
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
            if (id === target) landings.set(target, [...(landings.get(target) ?? []), r.tops[r.tops.length - 1] - r.header]);
          }
        }
        const ls = landings.get(target) ?? [];
        assert.ok(ls.length === OPENS && Math.max(...ls) - Math.min(...ls) <= 1, `${l} ${w}: ${target}'s ${OPENS} opens land at the same place: ${ls.join(", ")} px under the header`);
      }
      ok(`${l} ${w}: ${opens} opens (each tile ${OPENS}× from 5 different open tiles): heading in [0, ${BOUND}] px under the header from the first frame, same place every time; ${[...landings].map(([t, ls]) => `${t} ${ls[0]}`).join(", ")}`);

      // One tile traced frame by frame for ~500 ms after the click.
      await clickOpen(page, "voice");
      await readOpen(page, `${l} ${w} voice before the trace`);
      await page.evaluate(() => ((globalThis as unknown as { __tileOpen: { traceMs: number } }).__tileOpen.traceMs = 500));
      await clickOpen(page, "persona");
      const trace = await readOpen(page, `${l} ${w} persona trace`);
      await page.evaluate(() => ((globalThis as unknown as { __tileOpen: { traceMs: number } }).__tileOpen.traceMs = 0));
      assert.equal(openProblem(trace, "persona"), null, `${l} ${w}: persona traced over 500 ms: ${openProblem(trace, "persona")} ${JSON.stringify(trace)}`);
      assert.ok(trace.frames >= 10, `${l} ${w}: the trace read ${trace.frames} frames in 500 ms`);
      ok(`${l} ${w}: persona traced over ${trace.frames} frames (~500 ms): top ${trace.tops[0]} on every frame from the first (header ${trace.header})`);
      await capture(page, `tile-open-${l}-${w}-persona`);

      // A ?tile= link (the setup checklist's deep link) lands the same way.
      await myAgentReady(page, l, `${l} ${w} ?tile=notifs`, "?tile=notifs");
      const deep = await readNow(page);
      assert.equal(openProblem(deep, "notifs"), null, `${l} ${w}: ?tile=notifs: ${openProblem(deep, "notifs")} ${JSON.stringify(deep)}`);
      ok(`${l} ${w}: a ?tile=notifs link opens with the heading ${Math.round(deep.tops[deep.tops.length - 1] - deep.header)} px under the header`);
      await context.close();
    }
  }

  // ── Full motion (fr 390): the reveal may animate; it SETTLES in the bound ──
  {
    const { context, page } = await session("fr", 390, ACCOUNTS["tile-open"][0], "no-preference");
    await myAgentReady(page, "fr", "fr 390 full motion");
    await clickOpen(page, "business");
    const tops = await page.evaluate(async () => {
      const out: number[] = [];
      const t0 = performance.now();
      while (performance.now() - t0 < 5000) {
        await new Promise((res) => requestAnimationFrame(res));
        out.push(Math.round((document.querySelector("[data-tile-heading]")?.getBoundingClientRect().top ?? Number.NaN) * 10) / 10);
        const n = out.length;
        if (n >= 5 && out.slice(-5).every((t) => t === out[n - 1])) break;
      }
      return out;
    });
    const g = await page.evaluate(GEOMETRY);
    const last = tops[tops.length - 1];
    assert.ok(Number.isFinite(g.header) && last >= g.header - 0.5 && last <= g.header + BOUND, `fr 390 full motion: business settles at ${last}px vs header ${g.header}px (frames: ${tops.join(" ")})`);
    ok(`fr 390 full motion: the business open settles ${Math.round(last - g.header)} px under the header after ${tops.length} frames (${new Set(tops).size > 1 ? "animated" : "not animated by this browser"})`);
    await context.close();
  }
});

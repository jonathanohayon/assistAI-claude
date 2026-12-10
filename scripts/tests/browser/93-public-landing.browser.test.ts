// The public pages under EMULATED reduced motion (every context of the
// harness runs with reducedMotion "reduce", helpers.ts newSession):
// (a) every public page SETTLES within SETTLE_MS: no running animation (CSS,
//     Web Animations, finite or infinite) and no script writing a style /
//     class for QUIET_MS in a row. Pages (4, the 5-min ceiling): the
//     reception landing /fr + /he, sign-in /fr/login, and ONE vox page, /fr
//     on http://vox.localhost:<port> (the standalone server's SITE_HOSTS).
//     NOT walked: vox /fr/fonctionnement, /fr/aide, /fr/connexion: they add
//     nothing, they share the one vox layout and the vox home's motion
//     components, and none mounts PlanCard or another looping one.
//     Presence: a planted infinite Web Animation and a planted
//     requestAnimationFrame style loop are each RED.
// (b) the landing, scrolled top to bottom (lazy photos, in-view sections),
//     makes NO non-local request: this suite's blocked-by-host list stays
//     empty, and the 3 industry photos load from the app's own origin.
//     Presence: a planted remote image is seen by the same sensor.
// (c) the nav wordmark « Tamara » is VISIBLE as a graphic object (a logotype:
//     WCAG 1.4.3 exempts it from the text ratio; VP floor >= 3:1) against the
//     surface behind it, on the hero (top: white on the hero's dark base) and
//     after scrolling (violet on the nav's white bar): fr × 390 + 1280 and
//     he × 390 (the RTL header at the width where the wordmark was reported;
//     at 1280 the he header is the fr one mirrored, over the same surfaces).
//     Pixels: the wordmark's box captured with its text made transparent =
//     the surface; its computed colour = the mark; the 5th percentile of the
//     per-pixel ratios must be >= 3. Presence: a planted white-on-white
//     wordmark is RED.
// Captures (only with --captures): the landing at 390 fr + he, hero and
// scrolled, after; and the hero "before (simulated)": its dark base removed.
import type { Page } from "playwright-core";

import { installSrgb } from "./focus-measure";
import { fmt, wordmarkContrast } from "./wordmark-measure";
import { BASE, assert, blocked, captureForReview, networkQuiet, newSession, ok, runSuite, until, waitUntil, type Locale, type Width } from "./helpers";

/** A page must settle within this (the measured pages settle in ~1–2 s). */
const SETTLE_MS = 6_000;
/** No animation and no style / class write for this long = settled. */
const QUIET_MS = 1_000;
/** The wordmark's floor: a graphic object (WCAG 1.4.11 non-text, 3:1). */
const MIN_GRAPHIC_RATIO = 3;

const t0 = Date.now();
const timing = (what: string) => console.log(`timing: ${what} ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// ── (a) The settle sensor ────────────────────────────────────────────────
type Settle = { settled: boolean; ms: number; moving: string[] };

/** Waits until the page stands still for QUIET_MS (see the header), at most `limitMs`. */
async function settleOf(page: Page, limitMs = SETTLE_MS): Promise<Settle> {
  return page.evaluate(
    ({ limit, quiet }) =>
      new Promise<Settle>((resolve) => {
        const start = performance.now();
        let quietFrom = start;
        const writes: string[] = [];
        const name = (e: Element) => `${e.tagName.toLowerCase()}.${String(e.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 5).join(".")}`;
        const mo = new MutationObserver((records) => {
          for (const r of records) writes.push(`${name(r.target as Element)} [${r.attributeName} written by script]`);
          quietFrom = performance.now();
        });
        mo.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["style", "class"] });
        const running = () => document.getAnimations().filter((a) => a.playState === "running");
        const tick = () => {
          const now = performance.now();
          const anims = running();
          if (anims.length) quietFrom = now;
          if (now - quietFrom >= quiet) {
            mo.disconnect();
            return resolve({ settled: true, ms: Math.round(now - start), moving: [] });
          }
          if (now - start > limit) {
            mo.disconnect();
            const moving = [
              ...anims.slice(0, 6).map((a) => {
                const tg = (a.effect as KeyframeEffect | null)?.target as Element | null;
                const it = a.effect?.getComputedTiming().iterations;
                return `${tg ? name(tg) : "?"} [${a.constructor.name}, iterations ${it}]`;
              }),
              ...[...new Set(writes.slice(-40))].slice(-6),
            ];
            return resolve({ settled: false, ms: Math.round(now - start), moving });
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    { limit: limitMs, quiet: QUIET_MS },
  );
}

async function load(page: Page, url: string, what: string): Promise<void> {
  await until(`${what}: the page`, page.goto(url, { waitUntil: "load" }));
  await networkQuiet(page, `${what} loaded`, 500, 20_000);
}


/** Scrolls until the nav shows its white bar (its own scrolled state). */
async function scrollPastHero(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, Math.round(window.innerHeight * 1.2)));
  await waitUntil("the nav's white bar after scrolling", () =>
    page.evaluate(() => {
      const bg = getComputedStyle(document.querySelector("header")!).backgroundColor;
      const a = bg.match(/[\d.]+/g)?.map(Number) ?? [];
      return bg !== "transparent" && (a.length < 4 || a[3] > 0.5);
    }),
  );
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/** The hero as on main before this fix (no dark base), for a "before" capture only. */
async function simulateBefore(page: Page): Promise<void> {
  await page.evaluate(() => (document.querySelector("main section") as HTMLElement | null)?.style.setProperty("background-color", "transparent", "important"));
}
async function clearBefore(page: Page): Promise<void> {
  await page.evaluate(() => (document.querySelector("main section") as HTMLElement | null)?.style.removeProperty("background-color"));
}

void runSuite(async () => {
  const vox = new URL(BASE());
  vox.hostname = "vox.localhost";
  const VOX = vox.origin;

  // ── (a) Settle under reduced motion ─────────────────────────────────────
  {
    const { context, page } = await newSession("fr", 390);
    // Presence: a planted infinite Web Animation, then a planted rAF style loop: each RED.
    await load(page, `${BASE()}/fr/login`, "presence page");
    const base = await settleOf(page);
    assert.ok(base.settled, `presence baseline: /fr/login settles before planting (${base.moving.join("; ")})`);
    await page.evaluate(() => {
      const d = document.body.appendChild(document.createElement("div"));
      d.id = "planted-waapi";
      d.animate([{ opacity: 1 }, { opacity: 0.5 }], { duration: 800, iterations: Infinity });
    });
    const waapi = await settleOf(page, 2_500);
    assert.equal(waapi.settled, false, "presence: a planted infinite Web Animation must keep the page from settling");
    ok(`presence: a planted infinite Web Animation → never settles (${waapi.moving[0]})`);
    await page.evaluate(() => document.getElementById("planted-waapi")?.remove());
    await page.evaluate(() => {
      const d = document.body.appendChild(document.createElement("div"));
      d.id = "planted-raf";
      const g = globalThis as unknown as { __plantedStop?: boolean };
      const step = (t: number) => {
        if (g.__plantedStop) return;
        d.style.transform = `translateX(${Math.round(t / 16) % 20}px)`;
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const raf = await settleOf(page, 2_500);
    assert.equal(raf.settled, false, "presence: a planted script-driven loop must keep the page from settling");
    ok(`presence: a planted requestAnimationFrame style loop → never settles (${raf.moving.join("; ")})`);
    await page.evaluate(() => ((globalThis as unknown as { __plantedStop?: boolean }).__plantedStop = true));
    timing("settle presence");

    const pages: [string, string][] = [
      ["reception landing /fr", `${BASE()}/fr`],
      ["reception landing /he", `${BASE()}/he`],
      ["reception sign-in /fr/login", `${BASE()}/fr/login`],
      ["vox /fr", `${VOX}/fr`],
    ];
    for (const [what, url] of pages) {
      await load(page, url, what);
      if (url.startsWith(VOX)) {
        const site = await page.evaluate(() => document.documentElement.getAttribute("data-site"));
        assert.equal(
          site,
          "vox",
          `${what}: ${url} did not serve the vox site (html[data-site] = ${site}). The app must list vox.localhost in SITE_HOSTS ("vox=vox.localhost"): the standalone runner sets it; a --base-url app must be started with it`,
        );
      }
      const s = await settleOf(page);
      assert.ok(s.settled, `${what}: never settled within ${SETTLE_MS / 1000}s under reduced motion; still moving: ${s.moving.join("; ") || "(none named)"}`);
      ok(`${what}: settled under reduced motion in ${(s.ms / 1000).toFixed(1)}s (no animation, no script style write for ${QUIET_MS} ms)`);
    }
    await context.close();
    timing("settle pages");
  }

  // ── (b) The landing makes no non-local request ──────────────────────────
  {
    const { context, page } = await newSession("fr", 1280);
    const before = blocked.length;
    await load(page, `${BASE()}/fr`, "landing fr 1280");
    // Scroll to the bottom step by step: lazy images and in-view sections load.
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += Math.round(window.innerHeight * 0.8)) {
        window.scrollTo(0, y);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
    });
    await networkQuiet(page, "landing scrolled to the bottom", 500, 20_000);
    const photos = page.locator('#industries img[src^="/images/industries/"]');
    await waitUntil("the 3 industry photos to load from the app's origin", () =>
      photos.evaluateAll((imgs) => imgs.length === 3 && imgs.every((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0)),
    );
    ok("the 3 industry photos load from the app's own origin (/images/industries/*.webp)");
    const remote = blocked.slice(before).map((b) => `${b.host} (${b.kind})`);
    assert.deepEqual(remote, [], `the landing requested non-local hosts: ${remote.join(", ")}`);
    ok("the landing, scrolled top to bottom, made 0 non-local requests (blocked: none)");
    // Presence: a planted remote image IS seen by the same sensor. Its host is
    // one of 00-request-block's probes, so the run's blocked-by-host list
    // names only the planted probe hosts.
    const mark = blocked.length;
    await page.evaluate(() => {
      const i = new Image();
      i.src = "https://probe-image.example.com/landing-presence.png";
    });
    await waitUntil("the block to record the planted landing image", () => blocked.slice(mark).some((b) => b.host === "probe-image.example.com"));
    ok("presence: a planted remote image on the landing is seen (probe-image.example.com)");
    await context.close();
    timing("no non-local request");
  }

  // ── (c) The wordmark's contrast ─────────────────────────────────────────
  {
    // Presence: a white wordmark on a planted white bar is RED.
    const { context, page } = await newSession("fr", 390);
    await installSrgb(context, page);
    const scratch = await context.newPage();
    await scratch.goto("about:blank");
    await load(page, `${BASE()}/fr`, "presence landing");
    await page.evaluate(() => {
      const h = document.querySelector("header") as HTMLElement;
      h.style.setProperty("background", "#ffffff", "important");
      h.style.setProperty("backdrop-filter", "none", "important");
      const w = [...h.querySelectorAll("span.font-display")].find((e) => e.textContent === "Tamara") as HTMLElement;
      w.style.setProperty("color", "#ffffff", "important");
    });
    const planted = await wordmarkContrast(page, scratch);
    assert.ok(planted.p05 < MIN_GRAPHIC_RATIO, `presence: a white wordmark on white must be RED, measured ${fmt(planted)}`);
    ok(`presence: a planted white-on-white wordmark is RED: ${fmt(planted)}`);
    await context.close();
  }
  const combos: [Locale, Width][] = [
    ["fr", 390],
    ["fr", 1280],
    ["he", 390],
  ];
  {
    for (const [l, w] of combos) {
      const { context, page } = await newSession(l, w);
      await installSrgb(context, page);
      const scratch = await context.newPage();
      await scratch.goto("about:blank");
      await load(page, `${BASE()}/${l}`, `landing ${l} ${w}`);
      for (const state of ["hero", "scrolled"] as const) {
        if (state === "scrolled") await scrollPastHero(page);
        const c = await wordmarkContrast(page, scratch);
        assert.ok(c.p05 >= MIN_GRAPHIC_RATIO, `${l} × ${w} ${state}: the wordmark is under ${MIN_GRAPHIC_RATIO}:1 against its surface: ${fmt(c)}`);
        ok(`${l} × ${w} ${state}: wordmark ${fmt(c)} >= ${MIN_GRAPHIC_RATIO}`);
        if (w === 390) {
          await captureForReview(page, `vp390-${l}-${state}-after`);
          if (state === "hero") {
            await simulateBefore(page);
            await captureForReview(page, `vp390-${l}-hero-before-simulated`);
            await clearBefore(page);
          }
        }
      }
      await context.close();
    }
  }
  timing("wordmark contrast");

  // ── (d) The defect condition: the hero's media never paints (he 390) ──
  // The hero's video and poster requests are ABORTED in-page (presence: both
  // were requested and aborted). The white wordmark must still be >= 3:1
  // against what is behind it (the #2a1d16 base carries it). PRESENCE
  // CONTROL (permanent): the same page with the dark base removed in-page
  // (the section's computed background then transparent = main's markup)
  // → < 3:1 → RED, its number printed.
  {
    const MEDIA = ["/videos/hero-bg-960.mp4", "/videos/hero-bg-poster.jpg"];
    const { context, page } = await newSession("he", 390);
    await installSrgb(context, page);
    const scratch = await context.newPage();
    await scratch.goto("about:blank");
    const aborted = new Set<string>();
    await page.route(
      (u) => MEDIA.includes(u.pathname),
      (route) => {
        aborted.add(new URL(route.request().url()).pathname);
        return route.abort("blockedbyclient");
      },
    );
    await load(page, `${BASE()}/he`, "landing he 390, hero media blocked");
    await waitUntil(`the hero's video and poster to be requested and aborted (${MEDIA.join(", ")})`, () => MEDIA.every((m) => aborted.has(m)));
    const painted = await page.evaluate(() => {
      const v = document.querySelector("main section video") as HTMLVideoElement | null;
      return { readyState: v?.readyState ?? -1 };
    });
    assert.ok(painted.readyState < 2, `the video must have no frame with its requests aborted (readyState ${painted.readyState})`);
    ok(`presence: the hero's video + poster were requested and aborted (${[...aborted].join(", ")}; video readyState ${painted.readyState})`);
    const withBase = await wordmarkContrast(page, scratch);
    assert.ok(withBase.p05 >= MIN_GRAPHIC_RATIO, `he 390, hero media blocked: the white wordmark is under ${MIN_GRAPHIC_RATIO}:1: ${fmt(withBase)}`);
    ok(`he 390, hero media blocked: the white wordmark on the hero's own base ${fmt(withBase)} >= ${MIN_GRAPHIC_RATIO}`);
    await captureForReview(page, "vp390-he-hero-media-blocked-after");

    const heroBg = await page.evaluate(() => {
      const s = document.querySelector("main section") as HTMLElement;
      s.style.setProperty("background-color", "transparent", "important");
      return getComputedStyle(s).backgroundColor;
    });
    assert.ok(/^(transparent|rgba\(0, 0, 0, 0\))$/.test(heroBg), `main's markup: the hero's background must be transparent once the base is removed (got ${heroBg})`);
    const mainMarkup = await wordmarkContrast(page, scratch);
    await captureForReview(page, "vp390-he-hero-media-blocked-before-simulated");
    assert.ok(mainMarkup.p05 < MIN_GRAPHIC_RATIO, `presence: main's markup (base removed, background ${heroBg}, media blocked) must be RED (< ${MIN_GRAPHIC_RATIO}:1), measured ${fmt(mainMarkup)}`);
    ok(`presence: main's markup (base removed, background ${heroBg}, media blocked) → RED ${fmt(mainMarkup)} < ${MIN_GRAPHIC_RATIO}`);
    await context.close();
  }
  timing("hero media blocked");
});

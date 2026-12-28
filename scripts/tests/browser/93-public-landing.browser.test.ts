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
//     surface behind it, on the hero (top: white over the video hero) and
//     after scrolling (violet on the nav's white bar): fr × 390 + 1280 and
//     he × 390. Pixels: the wordmark's box captured with its text made
//     transparent = the surface; its computed colour = the mark; the 5th
//     percentile of the per-pixel ratios must be >= 3. Presence (permanent):
//     the white wordmark forced in-page after the scroll (on the white bar)
//     is RED.
// (d) the header after a Tab-driven scroll to the live demo (fr + he 390):
//     per animation frame, the white wordmark over light content under a
//     transparent bar; its DURATION in ms is printed (a measurement).
//     Presence: that state planted for >= 200 ms is counted.
// (e) the publisher's legal mention (10/12): on the he x 390 landing already
//     loaded by (c), the footer's publisher line (messages he Footer.publisher)
//     is VISIBLE once scrolled into view (a box, inside the viewport, not
//     hidden, not transparent) next to the legal-notice link; the name is ONE
//     line at 390 and the page never overflows at 320; then ONE extra load,
//     /fr/legal, answers 200 and shows the fr sentence in its publisher
//     paragraph. Presence: the line planted display:none (a stylesheet rule,
//     2 frames) is RED on the same sensor.
// (f) the vox agent wizard's « i » notes (docs discoverability), signed in
//     as the vox account (ACCOUNTS.vox) on vox.localhost, fr × 390, ONE page
//     load (the wizard) after the sign-in: the sign-in lands on « Mes agents »,
//     whose nav shows « Documentation » → /fr/aide; on the wizard, the address
//     « i » opens on FOCUS by real Tab presses and on a CLICK (pinned: the
//     mouse leaving keeps it), Escape closes it and focus is back on the « i »,
//     a hover-opened note (role « i ») stays open while the pointer moves into
//     it and closes once it leaves both (≤ 200 ms + 2 frames), a focus-opened
//     one stays open on hover-out; Escape with TWO notes open (role by hover,
//     address by focus) closes both and keeps focus on the address « i », 50
//     in-page rounds, the role « i »'s focus() never called (presence: the old
//     unconditional focus() planted is RED),
//     a press outside closes it, the open note stays inside 390 (and the page
//     gains no horizontal scroll); VP 14/12: an OPEN note shows at least
//     min(160 px, its height) inside the viewport (its box clipped to it), not
//     over its « i » (Tab / tap: the WHOLE note when the page can scroll that
//     far), with the « i » at the BOTTOM EDGE opened by Tab, by a tap,
//     by a hover (a real pointer move: never scrolls, flips up) and at the END
//     of the page, at 390 × 844 and the same page resized to 1280 × 800
//     (presence: a planted max-height 0 is RED); the note's « Fermer » button (touch widths) is visible, 44 px,
//     and closes it with focus back on the « i ». Presence: a planted hover-only variant (a
//     non-focusable « i ») and a planted dead clone (a real button whose focus
//     and click open nothing) are each RED on the same sensor. Runs as a CUSTOMER:
//     the wizard is writable under prod's switches (CONNECTORS_WRITE=on +
//     CLIENT_AGENT=all, scripts/lib/prod-switches.mjs); an app started without
//     them fails (f) with a sentence.
//     A new agent starts on the demo (no address field); « Connecter mon agent » shows
//     the empty address field.
//     LIMIT: vox server actions run with mirrorProdPortlessOrigin (helpers.ts:
//     the Origin's port dropped, like prod's port-less origin), so this suite does
//     NOT prove the action-origin check; (f)'s negative case proves it is still
//     alive (a FOREIGN Origin on the same action → 500).
// (g) the vox HOME in direction C (14/12), on the vox /fr page (a) already
//     loaded (no extra load: the 300-s ceiling), under reduced motion: the
//     try card is there, has NO border and its radius IS --vx-radius-card;
//     the feature grid is ONE column at 390 (the meeting photo card keeping
//     the 300 px row height) and, the same page resized, 3 columns × 2 rows
//     at 1280 (five cards, 300 px tall, the photo card two columns + the gap
//     wide); no horizontal scroll; under reduce no animation exists and the
//     three conversation bubbles are shown (the static frame). Presence: a
//     border planted on the card and a one-column grid planted at 1280 (a
//     stylesheet rule, 2 frames) are each RED on the same sensor. VP 14/12:
//     the sections in order (grid → three steps → signal path → contract →
//     pricing), and every header nav link on the home lands: a hash on a
//     section id of the page (« Fonctionnement » → #fonctionnement), a path
//     on a vox route; presence: a planted dead anchor in the nav is RED.
//     VP 14/12: at 390 the try card's select spans the card and the sample's
//     words fit in it (a planted wide padding RED); the meeting card's title
//     is white and >= 4.5:1 against the darkest AND the lightest pixel of the
//     photo + scrim behind it, at 390 and 1280 (forced ultramarine RED); the
//     solid cards' titles >= 4.5:1 on their card (numbers forced blue RED).
//     Every <img> / <picture> / photo frame on the home holds a loaded image
//     once scrolled into view (a planted empty frame RED).
//     Task F (BE #660): the try card's sample chips, the test POST routed
//     IN-PAGE to a mock (no agent reached, no extra load): a chip click sends
//     its id as `question`, two bubbles show the mock answer AS TEXT (its
//     "<b>x</b>" literal), no time line; a mock 429 sample_rate_limited shows
//     the VP's sentence with the sign-up link. Presence: an answer planted as
//     HTML in the agent bubble is RED. VP 14/12 (one gesture): with the
//     sample there is NO submit button and the sample's idle line shows; the
//     chip click alone sends; in flight the three chips are aria-disabled and
//     a second click sends nothing; focus stays on the pressed chip through
//     the answer; Enter / Space on a chip send; the own URL: the button, no
//     chips, her idle line, the body exactly { url, language }. VP 14/12
//     (design): the instruction (tryAgent.sampleStatus) is ABOVE the chips
//     (DOM order + y) idle / in flight / answered / limited, not a live
//     region, the group named by aria-label only; the pressed chip's computed
//     fill = --vx-signal, text + edge = --vx-on-signal, ink on yellow >= 4.5,
//     the edge on the card >= 3, no lift; the limit (Retry-After 2): the link
//     is an <a href="/fr/inscription"> inside the sentence, the invitation
//     line not rendered, no chip pressed, the chips aria-disabled (a click
//     sends nothing) and enabled again after 2 s. Presence: a planted
//     invitation line (visible, then display:none by a stylesheet rule) is RED.
// --numbers-dry (opt-in, outside the ceiling; scripts/lib/numbers-dry.mjs): the
//     runner restarts the server with CONNECTOR_NUMBERS=dry and this suite runs
//     ONLY numbersDryPass (h's number list as a customer, + its captures). Since
//     14/12 prod's CONNECTOR_NUMBERS is "on": the default run already runs (h) 3's
//     list as a customer; the dry pass keeps the EMPTY / ERROR / REFUSED states
//     and the captures out of the ceiling.
// (h) the vox WIZARD on the kit (PR 3), at 1280, its writes routed in-page:
//     each label and its « i » on one line; every page-level panel has the kit
//     card's computed radius / shadow; step 3's number list (5 LTR rows, « Voir
//     d'autres numéros », the token unchanged, purchase_failed = its OWN
//     sentence, the number dropped) when numbers are open (prod's "on" since 14/12: the default run), else
//     the closed sentence + a NOT RUN line (a --base-url app without "on", or a rollback to "admin").
//     VP 14/12: the stepper's left / right edges equal (1 px) on steps 1, 2, 3
//     (presence: a planted narrower step 2 is RED); step 2 before a test
//     « Tester » is the primary, after a ROUTED pass (the test POST mocked
//     in-page, never an agent) « Continuer vers le numéro » is.
//     Presence: planted stylesheet rules (2 frames) are each RED. (h') captures
//     (+ step 2 after the routed pass). --numbers-dry adds the list's EMPTY /
//     ERROR states (no label, the sentence above the button, « Réessayer »
//     after a failure) fr + en, the 390 summary card with its cost line, and
//     a REFUSED account (browser-32, seeded trial number used) whose step 3
//     starts blocked with no propose request, fr + en × 390 + 1280 (captured).
// Captures (only with --captures; task C adds the wizard's sample-agent
// button and the editor's sample marker): the landing at 390 fr + he, hero and
// scrolled; the he 390 + 320 footer; the wizard at 390 fr with the address
// note open; the bottom-edge note at 390 after the keyboard scroll and the
// hover flip-up. The home (g'), task F's review set (VP 14/12), fr + en ×
// 390 + 1280, the test POST routed IN-PAGE to a mock (never an agent): the
// sample idle, a chip pressed with the two bubbles, the sample's limit
// sentence (sample_rate_limited); then the own URL card idle and answered.
// (h') the claims copy (VP 14/12), fr + en × 390: /aide's holding-line table,
// /fonctionnement's timing and settings tables; with --mic-off-base-url, the
// vox home with the mic card off (fr × 1280 + 390).
// (f''') PR 5's remaining pages on the kit, fr + en × 390 + 1280, whole pages:
// sign-in, sign-up, forgotten password, /fonctionnement, /tarifs, /aide, then
// signed in « Mes agents », calls, billing, settings (--captures only).
// (i') #669 the home try card's voice row, every state × fr + en × 390 + 1280,
// on the opt-in --voice-try-base-url app (VOICE_TRY=on); the microphone and
// the POST faked in-page, no room (--captures only).
import { readFileSync } from "node:fs";
import path from "node:path";

import type { Locator, Page } from "playwright-core";

import { VOX_ANCHORS } from "../../../components/vox/anchors";
import { VOX_PATHS } from "../../../components/vox/routes";
import { PUBLIC_AGENT_TEST_PATH } from "../../../components/vox/public-agent-test";
import { TRY_QUESTION_IDS } from "../../../components/vox/sample-agent";
import { SAMPLE_AGENT_URL, SAMPLE_QUESTIONS, sampleAnswer } from "../../../lib/sample-agent";
import { NUMBERS_DRY_BANNER, NUMBERS_DRY_ENV } from "../../lib/numbers-dry.mjs";

import { catalogueIdFor } from "../../../lib/voice/catalogue";
import { effectiveEngineVoiceName } from "../../../lib/voice/choice";
import { DEFAULT_VOICE } from "../../../lib/voice/contract";
import { voiceSlug } from "../../../lib/voice/voice-label";
import { installSrgb } from "./focus-measure";
import { WORDMARK_HOOK, fmt, isOpaqueWhite, wordmarkContrast, wordmarkOf } from "./wordmark-measure";
import { FitReport, fitPresence } from "./width-fit";
import { ACCOUNTS, BASE, ENGINE, SHIFT_TAB_KEY, TAB_KEY, accountEmail, assert, blocked, captureForReview, networkQuiet, newSession, ok, psql, runSuite, signIn, signInVox, until, waitUntil, type Locale, type Width } from "./helpers";
import { WEBKIT_ESCAPE_ROUNDS_FLOOR, knownFinding } from "./known-findings";

/** A page must settle within this (the measured pages settle in ~1–2 s). */
const SETTLE_MS = 6_000;
/** No animation and no style / class write for this long = settled. */
const QUIET_MS = 1_000;
/** The wordmark's floor: a graphic object (WCAG 1.4.11 non-text, 3:1). */
const MIN_GRAPHIC_RATIO = 3;

const t0 = Date.now();
const timing = (what: string) => console.log(`timing: ${what} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
/** The Linux-font width check's offenders on the 390 loads below (no extra load): ONE assert at the end of the suite. */
const fitReport = new FitReport();
let fitPresenceDone = false;

/** The approved publisher sentence of a locale, read from the messages (never typed here). */
const publisherOf = (l: Locale): string =>
  (JSON.parse(readFileSync(path.join(__dirname, "..", "..", "..", "messages", `${l}.json`), "utf8")) as { Footer: { publisher: string } }).Footer.publisher;

/** The try card's words of a locale, read from the vox messages (never typed here). */
const tryWords = (l: Locale): { start: string; status: string; sampleStatus: string; ask: string } =>
  (JSON.parse(readFileSync(path.join(__dirname, "..", "..", "..", "messages", "vox", `${l}.json`), "utf8")) as { Vox: { tryAgent: { start: string; status: string; sampleStatus: string; ask: string } } }).Vox.tryAgent;

/** The footer's publisher line: its text, and whether a person can see it (box in the viewport, not hidden, opaque). */
async function footerPublisher(page: Page): Promise<{ text: string; visible: boolean; legalLink: string | null }> {
  return page.evaluate(() => {
    const el = document.querySelector("footer [data-footer-publisher]") as HTMLElement | null;
    const link = document.querySelector("footer a[data-footer-legal]") as HTMLAnchorElement | null;
    if (!el) return { text: "", visible: false, legalLink: link?.getAttribute("href") ?? null };
    const r = el.getBoundingClientRect();
    let opaque = true;
    for (let n: HTMLElement | null = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.1) opaque = false;
    }
    const inView = r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    return { text: (el.textContent ?? "").trim(), visible: opaque && inView, legalLink: link?.getAttribute("href") ?? null };
  });
}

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

// ── (g) The vox home's shape: the try card and the feature grid ─────────
type HomeShape = {
  tryCard: boolean;
  tryBorder: number[];
  tryRadius: string;
  radiusToken: string;
  tryShadow: string;
  columns: number;
  cards: string[];
  rows: number;
  heights: number[];
  widths: number[];
  gap: number;
  overflowX: boolean;
  animations: number;
  bubbles: number[];
};
async function homeShape(page: Page): Promise<HomeShape> {
  return page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const card = document.querySelector<HTMLElement>("[data-vx-try]");
    const cs = card ? getComputedStyle(card) : null;
    const grid = document.querySelector<HTMLElement>(".vx-feat");
    const gcs = grid ? getComputedStyle(grid) : null;
    const cells = [...document.querySelectorAll<HTMLElement>(".vx-feat > [data-vx-card]")];
    const rects = cells.map((c) => c.getBoundingClientRect());
    return {
      tryCard: !!card,
      tryBorder: cs ? [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth].map(parseFloat) : [],
      tryRadius: cs?.borderTopLeftRadius ?? "",
      radiusToken: root.getPropertyValue("--vx-radius-card").trim(),
      tryShadow: cs?.boxShadow ?? "",
      columns: gcs ? gcs.gridTemplateColumns.split(" ").filter(Boolean).length : 0,
      cards: cells.map((c) => c.dataset.vxFeat ?? ""),
      rows: new Set(rects.map((r) => Math.round(r.top + scrollY))).size,
      heights: rects.map((r) => Math.round(r.height)),
      widths: rects.map((r) => Math.round(r.width)),
      gap: gcs ? parseFloat(gcs.columnGap) : 0,
      overflowX: document.documentElement.scrollWidth > innerWidth,
      animations: document.getAnimations().length,
      bubbles: [...document.querySelectorAll<HTMLElement>("[data-vx-bubble]")].map((b) => Number(getComputedStyle(b).opacity)),
    };
  });
}
/** Plants a stylesheet rule (presence controls), then waits two frames. */
async function plantRule(page: Page, id: string, rule: string): Promise<void> {
  await page.evaluate(
    ([i, r]) => {
      const st = document.head.appendChild(document.createElement("style"));
      st.id = i;
      st.textContent = r;
    },
    [id, rule] as const,
  );
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}
async function unplant(page: Page, id: string): Promise<void> {
  await page.evaluate((i) => document.getElementById(i)?.remove(), id);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/** WCAG 4.5:1: body-size text (the meeting card's title is text, not a graphic). */
const MIN_TEXT_RATIO = 4.5;
type TextOverPhoto = { text: string; vsDarkest: number; vsLightest: number; worst: number; pixels: number };
const fmtPhoto = (c: TextOverPhoto) => `vs darkest ${c.vsDarkest.toFixed(2)}:1, vs lightest ${c.vsLightest.toFixed(2)}:1, worst pixel ${c.worst.toFixed(2)}:1 (text ${c.text}; ${c.pixels} px)`;
/**
 * A text's computed colour against EVERY pixel behind it: its box scrolled to
 * the middle, captured with the text made transparent (= the photo + the
 * scrim), WCAG ratio against the darkest and the lightest pixel and the worst
 * one (no percentile: VP wants the extremes). Needs installSrgb first.
 */
async function textOverPhotoContrast(page: Page, scratch: Page, selector: string): Promise<TextOverPhoto> {
  const el = page.locator(selector).first();
  await el.evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  // the photo behind it must be there (a lazy image not yet loaded would measure the frame's ground)
  await waitUntil(`${selector}: the photo behind it loaded`, () =>
    el.evaluate((e) => {
      const img = e.closest("li, figure, section")?.querySelector("img");
      return !!img && img.complete && img.naturalWidth > 0;
    }),
  );
  const text = await el.evaluate((e) => (globalThis as unknown as { __srgb: (c: string) => string }).__srgb(getComputedStyle(e).color));
  const box = await el.boundingBox();
  assert.ok(box && box.width > 4 && box.height > 4, `${selector}: the text has a box`);
  await el.evaluate((e) => (e as HTMLElement).style.setProperty("color", "transparent", "important"));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const surface = await page.screenshot({ clip: box!, animations: "disabled", caret: "hide" });
  await el.evaluate((e) => (e as HTMLElement).style.removeProperty("color"));
  const r = await scratch.evaluate(
    async ({ png, color }) => {
      const img = new Image();
      await new Promise((res, rej) => ((img.onload = res), (img.onerror = rej), (img.src = `data:image/png;base64,${png}`)));
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const x = c.getContext("2d", { colorSpace: "srgb" })!;
      x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, img.width, img.height).data;
      const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const lum = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      const [tr, tg, tb] = color.match(/[\d.]+/g)!.map(Number);
      const lt = lum(tr, tg, tb);
      const ratio = (l: number) => (Math.max(l, lt) + 0.05) / (Math.min(l, lt) + 0.05);
      let dark = Infinity;
      let light = -Infinity;
      let worst = Infinity;
      for (let i = 0; i < d.length; i += 4) {
        const l = lum(d[i], d[i + 1], d[i + 2]);
        dark = Math.min(dark, l);
        light = Math.max(light, l);
        worst = Math.min(worst, ratio(l));
      }
      return { vsDarkest: ratio(dark), vsLightest: ratio(light), worst, pixels: d.length / 4 };
    },
    { png: surface.toString("base64"), color: text },
  );
  return { ...r, text };
}

/** The sample option's words against the room the select gives them (its content box), in the select's own font. */
/** The try card select's text must fit with this much to spare (font metrics differ across systems). */
const SELECT_FIT_HEADROOM = 32;

async function selectFit(page: Page): Promise<{ label: string; textW: number; roomW: number; selectW: number; cardInnerW: number }> {
  return page.evaluate(() => {
    const s = document.querySelector<HTMLSelectElement>(".vx-try__choice select")!;
    const card = s.closest<HTMLElement>("[data-vx-try]")!;
    const cs = getComputedStyle(s);
    const ccs = getComputedStyle(card);
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const label = s.options[s.selectedIndex]?.text ?? "";
    return {
      label,
      textW: Math.ceil(ctx.measureText(label).width),
      roomW: s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
      selectW: s.getBoundingClientRect().width,
      cardInnerW: card.clientWidth - parseFloat(ccs.paddingLeft) - parseFloat(ccs.paddingRight),
    };
  });
}

/**
 * Every photo on the page (each <img>, each <picture>, each photo frame: the
 * hero media, the meeting card, a .vx-shot__f) scrolled into view in turn,
 * then: does it hold a LOADED image (complete, naturalWidth > 0)? A frame
 * without an <img> is never loaded: an empty frame is RED.
 */
async function photoFrames(page: Page): Promise<{ what: string; loaded: boolean; src: string | null }[]> {
  return page.evaluate(async () => {
    const frames = [...document.querySelectorAll<HTMLElement>("body img, body picture, .vx-media, .vx-feat__card--photo, .vx-shot__f")];
    const out: { what: string; loaded: boolean; src: string | null }[] = [];
    for (const f of frames) {
      f.scrollIntoView({ block: "center", behavior: "instant" });
      const img = f instanceof HTMLImageElement ? f : f.querySelector("img");
      if (img && !(img.complete && img.naturalWidth > 0))
        await new Promise<void>((r) => {
          const t = setTimeout(r, 8_000);
          const done = () => (clearTimeout(t), r());
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
        });
      out.push({ what: `${f.tagName.toLowerCase()}.${[...f.classList].join(".")}`, loaded: !!img && img.complete && img.naturalWidth > 0, src: img ? img.currentSrc || img.src : null });
    }
    scrollTo(0, 0);
    return out;
  });
}

async function load(page: Page, url: string, what: string): Promise<void> {
  await until(`${what}: the page`, page.goto(url, { waitUntil: "load" }));
  await networkQuiet(page, `${what} loaded`, 500, 20_000);
}


// ── (e) The « i » sensor: opens on Tab focus AND on a click ──────────────
type TipState = {
  expanded: boolean;
  noteShown: boolean;
  noteBox: { x: number; right: number; top: number; bottom: number } | null;
  buttonBox: { top: number; bottom: number } | null;
};

/** The « i » `selector`'s state: aria-expanded and its controlled note shown (not hidden, a real box). */
async function tipState(page: Page, selector: string): Promise<TipState> {
  return page.evaluate((sel) => {
    const b = document.querySelector(sel);
    const id = b?.getAttribute("aria-controls");
    const n = id ? document.getElementById(id) : null;
    const r = n && !n.hidden ? n.getBoundingClientRect() : null;
    const shown = !!r && r.width > 0 && r.height > 0 && getComputedStyle(n!).visibility !== "hidden";
    const br = b ? b.getBoundingClientRect() : null;
    return {
      expanded: b?.getAttribute("aria-expanded") === "true",
      noteShown: shown,
      noteBox: shown ? { x: r!.x, right: r!.right, top: r!.top, bottom: r!.bottom } : null,
      buttonBox: br ? { top: br.top, bottom: br.bottom } : null,
    };
  }, selector);
}

/** A press on the wizard's step heading: outside every « i », a link-free spot (also the Tab start point). */
const NEUTRAL = "h2.vx-account__title";
async function pressNeutral(page: Page): Promise<void> {
  // A REAL press on a point of the heading that is not covered (an open note can sit over part of it in the app
  // shell's layout): scan the heading's box for a point whose topmost element is the heading itself.
  await page.locator(NEUTRAL).scrollIntoViewIfNeeded();
  const pt = await page.evaluate((sel) => {
    const h = document.querySelector(sel);
    if (!h) return null;
    const r = h.getBoundingClientRect();
    for (const fy of [0.5, 0.2, 0.8]) {
      for (let fx = 0.05; fx <= 0.95; fx += 0.05) {
        const x = r.left + r.width * fx;
        const y = r.top + r.height * fy;
        const top = document.elementFromPoint(x, y);
        if (top && h.contains(top)) return { x, y };
      }
    }
    return null;
  }, NEUTRAL);
  // The heading fully covered (an open note over it): any point of the page that is outside every « i » / note and
  // on nothing interactive (no link, button, field, label) is the same « press outside ».
  const at =
    pt ??
    (await page.evaluate(() => {
      const bad = 'a, button, input, select, textarea, label, summary, [role="button"], [tabindex]:not([tabindex="-1"]), [data-infotip]';
      for (let y = 0.15; y <= 0.95; y += 0.1) {
        for (let x = 0.02; x <= 0.98; x += 0.04) {
          const px = window.innerWidth * x;
          const py = window.innerHeight * y;
          const top = document.elementFromPoint(px, py);
          if (top && !top.closest(bad) && !top.closest("dialog, header, .vx-app__bar")) return { x: px, y: py };
        }
      }
      return null;
    }));
  if (!at) throw new Error(`pressNeutral: no uncovered, non-interactive point on screen`);
  await page.mouse.click(at.x, at.y);
}

/** Real Tab presses from the step heading until `selector` has focus (false: never reached). */
async function tabTo(page: Page, selector: string, max = 60): Promise<boolean> {
  await pressNeutral(page);
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(TAB_KEY);
    if (await page.evaluate((sel) => document.activeElement === document.querySelector(sel), selector)) return true;
  }
  return false;
}

// ── (f) The visible minimum (VP 14/12): an OPEN note shows ≥ MIN = min(160 px, its natural height) ──
type NoteView = { visible: number; natural: number; min: number; side: string | null; top: number; bottom: number; btnTop: number; btnBottom: number; scrollY: number; maxScroll: number; vh: number };

/** The open note of the « i » `selector`: its VISIBLE height (its box clipped to the viewport), MIN, its side. */
async function noteView(page: Page, selector: string): Promise<NoteView> {
  return page.evaluate((sel) => {
    const b = document.querySelector(sel)!;
    const n = document.getElementById(b.getAttribute("aria-controls") ?? "")!;
    const vh = window.innerHeight;
    const shown = !n.hidden && getComputedStyle(n).visibility !== "hidden" && getComputedStyle(n).display !== "none";
    const r = n.getBoundingClientRect();
    const br = b.getBoundingClientRect();
    return {
      visible: shown ? Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0)) : 0,
      // MIN from the CONTENT's height (scrollHeight): a capped / planted max-height never lowers it.
      min: Math.min(160, n.scrollHeight),
      natural: n.scrollHeight,
      side: n.dataset.side ?? null,
      top: r.top,
      bottom: r.bottom,
      btnTop: br.top,
      btnBottom: br.bottom,
      scrollY: window.scrollY,
      maxScroll: document.documentElement.scrollHeight - vh,
      vh,
    };
  }, selector);
}

function assertVisibleMin(v: NoteView, what: string): void {
  assert.ok(v.visible >= v.min, `${what}: the open note shows ${v.visible.toFixed(1)} px inside the viewport, MIN ${v.min} (${v.side}, note ${v.top.toFixed(1)} → ${v.bottom.toFixed(1)}, viewport ${v.vh})`);
  if (v.side === "below") assert.ok(v.top >= v.btnBottom, `${what}: below, not over the « i » (${v.top.toFixed(1)} ≥ ${v.btnBottom.toFixed(1)})`);
  else assert.ok(v.side === "above" && v.bottom <= v.btnTop, `${what}: above, not over the « i » (side ${v.side}, ${v.bottom.toFixed(1)} ≤ ${v.btnTop.toFixed(1)})`);
}

/** Scrolls (instantly, in-page) so the « i »'s bottom sits 2 px above the viewport's bottom edge (or as far as the page goes). */
async function iAtBottomEdge(page: Page, selector: string): Promise<{ btnBottom: number; vh: number }> {
  return page.evaluate((sel) => {
    const b = document.querySelector(sel)!;
    window.scrollBy({ top: b.getBoundingClientRect().bottom - (window.innerHeight - 2), behavior: "instant" });
    return { btnBottom: b.getBoundingClientRect().bottom, vh: window.innerHeight };
  }, selector);
}

/** The sensor: does the « i » open on a Tab focus, and (closed again) on a click? */
async function opensOnFocusAndClick(page: Page, selector: string): Promise<{ focus: boolean; click: boolean }> {
  const reached = await tabTo(page, selector);
  const focus = reached && (await tipState(page, selector)).noteShown;
  await page.keyboard.press("Escape");
  await pressNeutral(page);
  let click = false;
  try {
    await page.locator(selector).click({ timeout: 3_000 });
    click = (await tipState(page, selector)).noteShown;
  } catch {
    click = false;
  }
  await page.keyboard.press("Escape");
  await pressNeutral(page);
  return { focus, click };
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

// ── (d) The header after a Tab-driven scroll: white wordmark over light? ──
// Our captures caught a white wordmark over light content right after Tab
// scrolled the page. Recorded per animation frame (rAF): the wordmark's
// computed colour, the header's background alpha, and whether the surface
// under the wordmark (the first element under it outside the header, its
// first opaque background up the tree; the hero section with its video counts
// as dark) is light. "White over light" = a white wordmark, a header bar
// under 0.5 alpha, and a light surface under it; its DURATION in ms is the
// measured value (each frame counts until the next one).
type HeaderFrame = { t: number; y: number; white: boolean; bar: number; light: boolean };

async function startHeaderTrace(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as unknown as { __hdr?: { frames: HeaderFrame[]; on: boolean } };
    g.__hdr = { frames: [], on: true };
    const rgba = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const step = (t: number) => {
      const st = g.__hdr!;
      if (!st.on) return;
      const header = document.querySelector("header");
      const w = [...document.querySelectorAll("header span.font-display")].find((e) => e.textContent === "Tamara") as HTMLElement | undefined;
      if (header && w) {
        const c = rgba(getComputedStyle(w).color);
        const hb = rgba(getComputedStyle(header).backgroundColor);
        const bar = hb.length >= 4 ? hb[3] : hb.length === 3 ? 1 : 0;
        const r = w.getBoundingClientRect();
        let light = false;
        const under = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).find((e) => !header.contains(e));
        for (let n: Element | null = under ?? null; n; n = n.parentElement) {
          if (n.tagName === "SECTION" && n.querySelector("video")) break; // the video hero: dark
          const b = rgba(getComputedStyle(n).backgroundColor);
          if (b.length >= 3 && (b.length < 4 || b[3] > 0.5)) {
            light = 0.2126 * lin(b[0]) + 0.7152 * lin(b[1]) + 0.0722 * lin(b[2]) > 0.4;
            break;
          }
          if (n === document.documentElement) light = true; // no opaque surface: the light page
        }
        st.frames.push({ t, y: Math.round(scrollY), white: c[0] > 240 && c[1] > 240 && c[2] > 240, bar, light });
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

async function stopHeaderTrace(page: Page): Promise<{ frames: number; whiteOverLightMs: number; firstScrolledT: number | null }> {
  return page.evaluate(() => {
    const g = globalThis as unknown as { __hdr: { frames: HeaderFrame[]; on: boolean } };
    g.__hdr.on = false;
    const f = g.__hdr.frames;
    let ms = 0;
    for (let i = 0; i + 1 < f.length; i++) if (f[i].white && f[i].bar < 0.5 && f[i].light) ms += f[i + 1].t - f[i].t;
    const first = f.find((x) => x.y > 0);
    return { frames: f.length, whiteOverLightMs: Math.round(ms), firstScrolledT: first ? Math.round(first.t) : null };
  });
}

const traceAge = (page: Page) =>
  page.evaluate(() => {
    const f = (globalThis as unknown as { __hdr: { frames: HeaderFrame[] } }).__hdr.frames;
    return f.length > 1 ? f[f.length - 1].t - f[0].t : 0;
  });

/** Tab from the top until the live demo's call button has the focus; trace the header from the first press to 500 ms after. */
async function tabScrollTrace(page: Page, what: string) {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  await startHeaderTrace(page);
  let presses = 0;
  for (; presses < 80; presses++) {
    if (await page.evaluate(() => !!document.activeElement?.matches("button.h-28.w-28"))) break;
    await page.keyboard.press(TAB_KEY);
  }
  assert.ok(await page.evaluate(() => !!document.activeElement?.matches("button.h-28.w-28")), `${what}: Tab never reached the live demo's call button (${presses} presses)`);
  const reached = await traceAge(page);
  await waitUntil(`${what}: 500 ms of header frames after the focus reached the demo`, async () => (await traceAge(page)) >= reached + 500);
  const r = await stopHeaderTrace(page);
  assert.ok(r.firstScrolledT !== null, `${what}: the Tab walk never scrolled the page`);
  return { ...r, presses };
}


/** Keyboard focus on `target` (Shift+Tab, Tab; else Tab, Shift+Tab), so it matches :focus-visible; centred for the capture. */
async function focusByKeyboard(page: Page, target: Locator, what: string): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const isVisible = () => target.evaluate((e) => document.activeElement === e && e.matches(":focus-visible"));
  await target.focus();
  await page.keyboard.press(SHIFT_TAB_KEY);
  await page.keyboard.press(TAB_KEY);
  // The element BEFORE may be an « i » whose note opens on focus (Tab then enters the note): come back the other way.
  if (!(await isVisible())) {
    await page.keyboard.press("Escape");
    await target.focus();
    await page.keyboard.press(TAB_KEY);
    await page.keyboard.press(SHIFT_TAB_KEY);
  }
  const ok = await isVisible();
  assert.ok(ok, `${what}: keyboard focus (:focus-visible) for the capture`);
  await target.evaluate((e) => e.scrollIntoView({ block: "center" }));
}

// ── (h) The wizard on the kit (direction C, PR 3) ─────────────────────────
/** The vox copy of a locale, read from the messages (never typed here). */
type VoxWizardCopy = { number: { off: string; another: string; retry: string; offer: string; none: string; propose: Record<string, string>; claim: Record<string, string> } };
const voxWizardCopy = (l: Locale): VoxWizardCopy =>
  (JSON.parse(readFileSync(path.join(__dirname, "..", "..", "..", "messages", "vox", `${l}.json`), "utf8")) as { Vox: { account: { wizard: VoxWizardCopy } } }).Vox.account.wizard;
/** Reserved mock numbers (the fixtures guard's +33 1 99 00 range), built at run time: never a real line. */
const MOCK_OFFERS = [0, 1].map((p) => Array.from({ length: 5 }, (_, k) => `+3319900${String(100 + p * 10 + k).padStart(4, "0")}`));
const MOCK_TOKENS = ["mock-offer-A.c2ln_-~", "mock-offer-B.b3RoZXI="];
const MOCK_CONNECTOR_ID = "11111111-1111-4111-8111-111111111111";
type WizardRoutes = { proposals: string[]; claims: { e164: unknown; offerToken: unknown }[]; tests: number };
/**
 * Routes the wizard's writes IN-PAGE (no DB write, no provider): the create
 * (a mock agent + a mock secret), propose (five reserved numbers + token A,
 * then five others + token B), claim (502 purchase_failed, its body kept) and
 * the agent test (a routed PASS: never a real agent).
 */
async function routeWizard(page: Page, propose: "list" | "empty" | "error" = "list"): Promise<WizardRoutes> {
  const seen: WizardRoutes = { proposals: [], claims: [], tests: 0 };
  await page.route("**/api/dashboard/connectors**", async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (p === "/api/dashboard/connectors" && req.method() === "POST")
      return json(201, { connector: { id: MOCK_CONNECTOR_ID, name: "agent-mock", mode: "lead", numberLabel: null }, generatedSecret: "whsec_mock_browser_only", page: {} });
    if (p === "/api/dashboard/connectors/numbers/propose") {
      const i = seen.proposals.push(req.url()) - 1;
      // VP's capture list: the list's EMPTY state (no number offered) and its ERROR state (502 search_failed).
      if (propose === "error") return json(502, { error: "search_failed" });
      const list = propose === "empty" ? [] : (MOCK_OFFERS[i] ?? []);
      return json(200, { numbers: list.map((e164) => ({ e164 })), number: list[0] ? { e164: list[0] } : null, offerToken: list.length ? MOCK_TOKENS[i] : null });
    }
    // The step-2 test: a routed pass (the route's shape: ok, ms, mode, budgetMs, lastTestAt); the agent is never reached.
    if (p === `/api/dashboard/connectors/${MOCK_CONNECTOR_ID}/test` && req.method() === "POST") {
      seen.tests++;
      return json(200, { ok: true, ms: 420, mode: "lead", budgetMs: 4000, lastTestAt: new Date().toISOString() });
    }
    if (p === "/api/dashboard/connectors/numbers/claim") {
      const b = JSON.parse(req.postData() ?? "{}") as { e164?: unknown; offerToken?: unknown };
      seen.claims.push({ e164: b.e164, offerToken: b.offerToken });
      return json(502, { error: "purchase_failed" });
    }
    return route.continue();
  });
  return seen;
}
/** Step 1 filled → the create (routed) → the secret → step 2 → step 3. */
async function wizardTo(page: Page, step: "test" | "number", what: string): Promise<void> {
  await page.locator('input[id$="-name"]').fill("agent-mock");
  await page.locator('[data-agent-choice] input[value="own"]').check(); // a new agent starts on the demo
  await page.locator('input[type="url"][id$="-url"]').fill("https://agent.example.com/vox");
  await page.locator('[data-next="details"]').click();
  await waitUntil(`${what}: the routed create shows the secret`, () => page.locator("[data-created]").count().then((n) => n === 1));
  await page.locator('[data-next="details"]').click();
  await waitUntil(`${what}: step 2`, () => page.locator('.vx-wizard[data-step="test"]').count().then((n) => n === 1));
  if (step === "test") return;
  await page.locator('[data-next="test"]').click();
  await waitUntil(`${what}: step 3`, () => page.locator('.vx-wizard[data-step="number"]').count().then((n) => n === 1));
}
/**
 * Step 3's number list, the wizard already at step 3 with numbers OPEN and the writes routed (routeWizard):
 * five LTR rows (presence: a planted hidden row is RED), « Voir d'autres numéros » swaps them (the second
 * propose excludes the five shown), a pick + « Prendre ce numéro » sends token B unchanged, and the ROUTED
 * 502 purchase_failed shows its own sentence (never number_taken's) with the number dropped from the list.
 */
async function numberListChecks(page: Page, seen: WizardRoutes, copy: VoxWizardCopy, what: string): Promise<void> {
  await waitUntil(`${what}: five routed numbers`, () => numberRows(page).then((r) => r.values.length === 5));
  const first = await numberRows(page);
  assert.deepEqual(first.values, MOCK_OFFERS[0], "the five routed numbers, in the API's order");
  assert.ok(first.ltr, "every number LTR");
  await plantRule(page, "planted-row-gone", "[data-number-row]:nth-child(5) { display: none !important; }");
  assert.equal((await numberRows(page)).values.length, 4, "presence: a planted display:none on a row is RED on the row sensor");
  await unplant(page, "planted-row-gone");
  await page.locator("[data-another]").click();
  await waitUntil(`${what}: « Voir d'autres numéros » swaps the rows`, () => numberRows(page).then((r) => r.values[0] === MOCK_OFFERS[1][0]));
  assert.deepEqual((await numberRows(page)).values, MOCK_OFFERS[1], "the next offer's five rows");
  assert.equal(new URL(seen.proposals[1]).searchParams.get("exclude"), MOCK_OFFERS[0].join(","), "the second propose excludes the five shown");
  ok(`${what} step 3: five LTR rows; « Voir d'autres numéros » swaps them (the shown ones excluded); presence: a hidden row → RED`);
  const pick = MOCK_OFFERS[1][2];
  await page.locator(`[data-number-row="${pick}"] input[type="radio"]`).check();
  await page.locator("[data-claim]").click();
  await waitUntil(`${what}: the routed purchase_failed`, () => page.locator('[data-claim-error="purchase_failed"]').count().then((n) => n === 1));
  assert.deepEqual(seen.claims, [{ e164: pick, offerToken: MOCK_TOKENS[1] }], "the claim: the picked number + the offer token, unchanged");
  const said = (await page.locator('[data-claim-error="purchase_failed"]').innerText()).trim();
  assert.equal(said, copy.number.claim.purchase_failed, `purchase_failed shows its own sentence, got « ${said} »`);
  assert.notEqual(said, copy.number.claim.number_taken, "purchase_failed never shows number_taken's sentence");
  const left = await numberRows(page);
  assert.deepEqual(left.values, MOCK_OFFERS[1].filter((e) => e !== pick), "the failed number is gone from the list (as a taken one)");
  ok(`${what} step 3: the claim carries token B unchanged; purchase_failed → its own sentence (not number_taken's), the number dropped`);
}
/**
 * The opt-in --numbers-dry pass (scripts/lib/numbers-dry.mjs): the runner restarted the server with
 * CONNECTOR_NUMBERS=dry and set BROWSER_NUMBERS_DRY=1, so this suite runs ONLY this. REAL dry: the
 * server's decision to open numbers for a CUSTOMER session (the page renders the list path, not the
 * closed sentence). ROUTED in-page (routeWizard): the create, propose and claim (the 502 purchase_failed),
 * so the checks never depend on dry's internals and nothing is written.
 */
async function numbersDryPass(VOX: string): Promise<void> {
  console.log(NUMBERS_DRY_BANNER);
  const copyOf = voxWizardCopy;
  {
    const { context, page } = await newSession("fr", 1280);
    await signInVox(page, "fr", ACCOUNTS.vox[0], VOX);
    await networkQuiet(page, "numbers-dry: vox 1280 « Mes agents »", 500, 20_000);
    const seen = await routeWizard(page);
    await load(page, `${VOX}/fr/compte/agents/nouveau`, "numbers-dry: vox wizard 1280");
    await wizardTo(page, "number", "numbers-dry: vox wizard 1280");
    assert.equal(await page.locator('[data-numbers="off"]').count(), 0, "numbers-dry: the dry server opens numbers for a CUSTOMER session (no closed sentence)");
    // browser-24's seeded state: trialing, trial running, no claim row → ENTITLED (the list, no up-front block).
    assert.equal(await page.locator("[data-number-refusal-intro], [data-claim-error]:not([data-claim-error=''])").count(), 0, "numbers-dry: the entitled account is not blocked up front");
    ok("numbers-dry: ACCOUNTS.vox[0] (browser-24) is entitled (a running trial, no claim row): the list path");
    ok("numbers-dry: CONNECTOR_NUMBERS=dry opens numbers for the customer session (the list path, not the closed sentence)");
    await numberListChecks(page, seen, copyOf("fr"), "numbers-dry: vox wizard 1280");
    await context.close();
  }
  // VP 14/12: the EMPTY and ERROR states (no label, the sentence before the button, « Réessayer » after a failure), fr + en at 1280.
  for (const l of ["fr", "en"] as Locale[])
    for (const kind of ["empty", "error"] as const) {
      const { context, page } = await newSession(l, 1280);
      await signInVox(page, l, ACCOUNTS.vox[0], VOX);
      await networkQuiet(page, `numbers-dry: vox ${l} 1280 « Mes agents » (${kind})`, 500, 20_000);
      await routeWizard(page, kind);
      await load(page, `${VOX}/${l}/compte/agents/nouveau`, `numbers-dry: vox wizard ${l} 1280 (${kind})`);
      await wizardTo(page, "number", `numbers-dry: vox wizard ${l} 1280 (${kind})`);
      await emptyErrorChecks(page, kind, copyOf(l), `numbers-dry: vox wizard ${l} 1280`);
      await context.close();
    }
  // VP 14/12: a REFUSED account (browser-32, seeded with its trial number already used) starts step 3 BLOCKED:
  // the claim's own sentence above the stepper and on step 3, « Voir votre offre », no list, no take button,
  // and NO propose request. fr + en × 390 + 1280; captured with --captures.
  for (const l of ["fr", "en"] as Locale[])
    for (const w of [390, 1280] as Width[]) {
      const { context, page } = await newSession(l, w);
      await signInVox(page, l, ACCOUNTS["vox-number-refused"][0], VOX);
      await networkQuiet(page, `numbers-dry: vox ${l} ${w} « Mes agents » (refused)`, 500, 20_000);
      const seen = await routeWizard(page);
      await load(page, `${VOX}/${l}/compte/agents/nouveau`, `numbers-dry: vox wizard ${l} ${w} (refused)`);
      // Step 1: the early warning, once, above the stepper.
      const early = copyOf(l).number.claim.number_entitlement_trial_used;
      assert.equal((await page.locator('[data-number-refusal-intro="number_entitlement_trial_used"]').innerText()).trim(), early, `numbers-dry ${l} ${w} (refused): step 1's intro note`);
      await wizardTo(page, "number", `numbers-dry: vox wizard ${l} ${w} (refused)`);
      await blockedStepChecks(page, seen, copyOf(l), `numbers-dry: vox wizard ${l} ${w} (refused)`);
      if (process.env.BROWSER_CAPTURES_DIR) await captureForReview(page, `vp${w}-${l}-vox-wizard-numbers-blocked`, { fullPage: true });
      await context.close();
    }
  // With --captures: the list open, after « Voir d'autres », and the purchase_failed state; fr + en × 390 + 1280.
  if (process.env.BROWSER_CAPTURES_DIR) {
    for (const l of ["fr", "en"] as Locale[])
      for (const w of [390, 1280] as Width[]) {
        const { context, page } = await newSession(l, w);
        await signInVox(page, l, ACCOUNTS.vox[0], VOX);
        await networkQuiet(page, `numbers-dry: vox ${l} ${w} « Mes agents »`, 500, 20_000);
        await routeWizard(page);
        await load(page, `${VOX}/${l}/compte/agents/nouveau`, `numbers-dry: vox wizard ${l} ${w}`);
        await wizardTo(page, "number", `numbers-dry: vox wizard ${l} ${w}`);
        await waitUntil(`numbers-dry ${l} ${w}: five rows`, () => numberRows(page).then((r) => r.values.length === 5));
        await captureForReview(page, `vp${w}-${l}-vox-wizard-numbers-list`, { fullPage: true });
        // VP 14/12: the summary card with its cost line (its kind is the account's real state: reported, never assumed).
        if (w === 390) {
          await page.locator("[data-number-summary]").evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
          const cost = await page.locator("[data-number-cost]").allInnerTexts();
          console.log(`numbers-dry ${l} 390: the cost line under « Prendre ce numéro »: ${cost.length ? `« ${cost.join(" | ")} »` : "none (the account's state has no line)"}`);
          await captureForReview(page, `vp${w}-${l}-vox-wizard-numbers-cost`);
        }
        await page.locator("[data-another]").click();
        await waitUntil(`numbers-dry ${l} ${w}: the next five`, () => numberRows(page).then((r) => r.values[0] === MOCK_OFFERS[1][0]));
        await captureForReview(page, `vp${w}-${l}-vox-wizard-numbers-other`, { fullPage: true });
        await page.locator('[data-number-row] input[type="radio"]').nth(1).check();
        await page.locator("[data-claim]").click();
        await waitUntil(`numbers-dry ${l} ${w}: purchase_failed`, () => page.locator('[data-claim-error="purchase_failed"]').count().then((n) => n === 1));
        await captureForReview(page, `vp${w}-${l}-vox-wizard-numbers-purchase-failed`, { fullPage: true });
        await context.close();
        // The list's EMPTY and ERROR states (VP's capture list), each on its own session.
        for (const kind of ["empty", "error"] as const) {
          const s2 = await newSession(l, w);
          await signInVox(s2.page, l, ACCOUNTS.vox[0], VOX);
          await networkQuiet(s2.page, `numbers-dry: vox ${l} ${w} « Mes agents » (${kind})`, 500, 20_000);
          await routeWizard(s2.page, kind);
          await load(s2.page, `${VOX}/${l}/compte/agents/nouveau`, `numbers-dry: vox wizard ${l} ${w} (${kind})`);
          await wizardTo(s2.page, "number", `numbers-dry: vox wizard ${l} ${w} (${kind})`);
          await emptyErrorChecks(s2.page, kind, copyOf(l), `numbers-dry: vox wizard ${l} ${w}`);
          await captureForReview(s2.page, `vp${w}-${l}-vox-wizard-numbers-${kind}`, { fullPage: true });
          await s2.context.close();
        }
      }
    ok("numbers-dry captures: the list (one picked + the summary card), after « Voir d'autres numéros », purchase_failed, the empty and the error states × fr + en × 390 + 1280");
  }
}
/** A label and its « i »: the label's lines, and the label's / the « i »'s vertical middles. */
async function labelTipRow(page: Page, topic: string): Promise<{ lines: number; labelMid: number; tipMid: number; labelTop: number; tipTop: number } | null> {
  return page.evaluate((t) => {
    const btn = document.querySelector(`[data-infotip-button="${t}"]`);
    const text = btn?.closest(".vx-labeltip")?.querySelector(".vx-labeltip__text");
    if (!btn || !text) return null;
    const r = document.createRange();
    r.selectNodeContents(text);
    const lines = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top))).size;
    const lb = r.getBoundingClientRect();
    const bb = btn.getBoundingClientRect();
    return { lines, labelMid: (lb.top + lb.bottom) / 2, tipMid: (bb.top + bb.bottom) / 2, labelTop: lb.top, tipTop: bb.top };
  }, topic);
}
/** Every page-level panel of the wizard, visible ones only: its computed radius / shadow, and the kit card's (a probe .vx-panel outside the wizard). */
async function wizardPanels(page: Page): Promise<{ kit: { radius: string; shadow: string; token: string }; panels: { what: string; radius: string; shadow: string }[] }> {
  return page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("section"));
    probe.className = "vx-panel";
    const pc = getComputedStyle(probe);
    const kit = { radius: pc.borderRadius, shadow: pc.boxShadow, token: getComputedStyle(document.documentElement).getPropertyValue("--vx-radius-card").trim() };
    probe.remove();
    const panels = [...document.querySelectorAll<HTMLElement>(".vx-wizard .vx-panel")]
      .filter((e) => e.getClientRects().length > 0)
      .map((e) => {
        const cs = getComputedStyle(e);
        return { what: e.className, radius: cs.borderRadius, shadow: cs.boxShadow };
      });
    return { kit, panels };
  });
}
/** The number rows drawn and visible: their numbers (the radios' values) and whether each number is LTR. */
async function numberRows(page: Page): Promise<{ values: string[]; ltr: boolean }> {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLElement>("[data-number-row]")].filter((e) => e.getClientRects().length > 0);
    return {
      values: rows.map((r) => r.querySelector<HTMLInputElement>('input[type="radio"]')?.value ?? ""),
      ltr: rows.every((r) => getComputedStyle(r.querySelector(".vx-numbers__num")!).direction === "ltr"),
    };
  });
}

/** The stepper's left / right edges (px, the page's coordinates). */
async function stepperEdges(page: Page): Promise<{ left: number; right: number }> {
  return page.locator(".vx-wizard__steps").evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { left: r.left, right: r.right };
  });
}
/** Step 2's two buttons: is each the kit's primary? */
async function testStepPrimaries(page: Page): Promise<{ run: boolean; next: boolean }> {
  const primary = (sel: string) => page.locator(sel).evaluate((e) => e.classList.contains("vx-btn--primary"));
  return { run: await primary("[data-run-test]"), next: await primary('[data-next="test"]') };
}
/**
 * The number list's EMPTY or ERROR state (VP 14/12), the wizard at step 3 with the propose routed that way:
 * no row and no « Numéros proposés » label, the status sentence BEFORE the button (DOM order and y), and
 * the button's words: « Réessayer » after a failed search and when none is offered.
 */
async function emptyErrorChecks(page: Page, kind: "empty" | "error", copy: VoxWizardCopy, what: string): Promise<void> {
  const want = kind === "empty" ? "none" : "search_failed";
  await waitUntil(`${what}: the ${kind} state`, () => page.locator(`[data-propose="${want}"]`).count().then((n) => n === 1));
  assert.equal((await numberRows(page)).values.length, 0, `${what}: no row in the ${kind} state`);
  const label = await page.locator('[data-wizard-split="number"] [id$="-numbers-label"]').count();
  assert.equal(label, 0, `${what}: no « ${copy.number.offer} » label in the ${kind} state`);
  const order = await page.evaluate((w) => {
    const st = document.querySelector<HTMLElement>(`[data-propose="${w}"]`)!;
    const btn = document.querySelector<HTMLElement>("[data-another]")!;
    return { before: !!(st.compareDocumentPosition(btn) & Node.DOCUMENT_POSITION_FOLLOWING), stBottom: st.getBoundingClientRect().bottom, btnTop: btn.getBoundingClientRect().top, said: st.innerText.trim(), button: btn.innerText.trim() };
  }, want);
  assert.ok(order.before && order.stBottom <= order.btnTop + 1, `${what}: the sentence before the button (${JSON.stringify(order)})`);
  assert.equal(order.said, kind === "empty" ? copy.number.none : copy.number.propose.search_failed, `${what}: the ${kind} sentence`);
  assert.equal(order.button, copy.number.retry, `${what}: the ${kind} button's words`);
  ok(`${what} ${kind}: no row, no label; « ${order.said} » above « ${order.button} »`);
}

/** Step 3 BLOCKED from the page load (VP 14/12): the trial-used sentence (intro + step 3), the way on, no list / take button, no propose. */
async function blockedStepChecks(page: Page, seen: WizardRoutes, copy: VoxWizardCopy, what: string): Promise<void> {
  const code = "number_entitlement_trial_used";
  const said = copy.number.claim[code];
  await networkQuiet(page, `${what}: step 3`, 500, 20_000);
  assert.equal((await page.locator(`[data-claim-error="${code}"]`).innerText()).trim(), said, `${what}: step 3 says the claim's own sentence`);
  // VP 14/12: ONCE on step 3 (inside the card, no intro note), in INK (a plan fact), « Voir votre offre » right under it.
  assert.equal(await page.locator("[data-number-refusal-intro]").count(), 0, `${what}: no intro note on step 3`);
  const look = await page.evaluate((s) => {
    const shown = [...document.querySelectorAll<HTMLElement>("p")].filter((e) => e.getClientRects().length > 0 && e.innerText.trim() === s);
    const probe = (v: string) => {
      const p = document.body.appendChild(document.createElement("span"));
      p.style.color = `var(${v})`;
      const c = getComputedStyle(p).color;
      p.remove();
      return c;
    };
    const line = shown[0];
    const card = line?.closest(".vx-panel");
    const next = line?.nextElementSibling as HTMLElement | null;
    return { count: shown.length, inCard: !!card && !!line?.closest('[data-wizard-split="number"]'), color: line ? getComputedStyle(line).color : "", ink: probe("--vx-on-surface"), danger: probe("--vx-danger"), planNext: !!next?.matches("[data-see-plan]") };
  }, said);
  assert.equal(look.count, 1, `${what}: the sentence once on step 3 (${look.count})`);
  assert.ok(look.inCard, `${what}: inside step 3's card`);
  assert.equal(look.color, look.ink, `${what}: the sentence in the ink token (${look.color} vs ink ${look.ink})`);
  assert.notEqual(look.color, look.danger, `${what}: not the error token`);
  assert.ok(look.planNext, `${what}: « Voir votre offre » right under it`);
  // Presence: the error class planted on the line → the colour sensor sees the error token.
  await page.locator(`[data-claim-error="${code}"]`).evaluate((e) => e.classList.add("vx-editor__status--error"));
  const red = await page.locator(`[data-claim-error="${code}"]`).evaluate((e) => getComputedStyle(e).color);
  assert.equal(red, look.danger, `${what}: presence: a planted error class reads as the error token (${red})`);
  await page.locator(`[data-claim-error="${code}"]`).evaluate((e) => e.classList.remove("vx-editor__status--error"));
  assert.equal(await page.locator("[data-number-row], [data-another], [data-claim], [data-number-summary]").count(), 0, `${what}: no list, no « Voir d'autres », no « Prendre ce numéro »`);
  assert.equal(seen.proposals.length, 0, `${what}: NO propose request`);
  // Presence: the sensor sees a propose when one is sent (a fetch from the page, routed: the count moves).
  await page.evaluate(() => fetch("/api/dashboard/connectors/numbers/propose?country=IL&connectorId=presence-mock").then(() => null));
  assert.equal(seen.proposals.length, 1, `${what}: presence: a propose sent from the page is counted`);
  ok(`${what}: blocked from the load (« ${said} » once on step 3, inside the card, ink ${look.color}, « Voir votre offre » under it; a planted error class reads ${red}), no list / take button, 0 propose (the counter sees a planted one)`);
}

void runSuite(async () => {
  const vox = new URL(BASE());
  vox.hostname = "vox.localhost";
  const VOX = vox.origin;

  // The opt-in --numbers-dry pass runs ONLY the number list (never set by the default run).
  if (process.env[NUMBERS_DRY_ENV] === "1") {
    await numbersDryPass(VOX);
    return;
  }

  // ── Each site's own browser icon, as served: the links in the page and what their addresses answer ──
  {
    const { context, page } = await newSession("fr", 390);
    const icons = async (url: string) => {
      const res = await page.goto(url, { waitUntil: "load" });
      await page.waitForFunction(() => document.querySelector('link[rel="icon"]'));
      // Asked with the context's request, not a fetch in the page: Playwright aborts a page's own /favicon.ico requests.
      const get = (u: string) => context.request.get(u, { maxRedirects: 0 });
      const found = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel^="apple-touch-icon"]')].map((l) => ({ rel: l.rel, href: l.href })),
      );
      const links = await Promise.all(
        found.map(async ({ rel, href }) => {
          const r = await get(href);
          return `${rel} ${new URL(href).pathname} ${r.status()} ${r.headers()["content-type"]}`;
        }),
      );
      const ico = await get(new URL("/favicon.ico", url).href);
      const direct = { status: ico.status(), head: [...(await ico.body()).subarray(0, 6)].join() };
      return { status: res?.status(), links: links.sort(), direct };
    };
    const V = ["apple-touch-icon /vox/icon/apple-touch-icon.png 200 image/png", "icon /vox/icon/favicon.ico 200 image/x-icon", "icon /vox/icon/icon.svg 200 image/svg+xml"];
    for (const [path, status] of [["/fr", 200], ["/en", 200], ["/fr/connexion", 200], ["/fr/icon-mock-missing", 404], ["/en/icon-mock-missing", 404]] as const) {
      const got = await icons(`${VOX}${path}`);
      assert.deepEqual(got, { status, links: V, direct: { status: 200, head: "0,0,1,0,3,0" } }, `vox ${path}: the V, and only the V`);
    }
    for (const [path, status] of [["/fr", 200], ["/he", 200], ["/fr/login", 200], ["/fr/icon-mock-missing", 404]] as const) {
      const got = await icons(`${BASE()}${path}`);
      assert.deepEqual([got.status, got.links, got.direct.status], [status, ["icon /icon.svg 200 image/svg+xml"], 404], `reception ${path}: its own icon only, no /favicon.ico`);
    }
    ok("browser icons: vox (fr, en, sign-in, 404s) links and serves its V; reception (fr, he, sign-in, 404) keeps /icon.svg");
    await context.close();
    timing("browser icons");
  }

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
      if (!fitPresenceDone) {
        fitPresenceDone = true;
        assert.deepEqual(await fitPresence(page), [], "the width sensor's presence controls (RTL clip, decorative child, badge wrap)");
        ok("presence: width sensor: an RTL link cut by its box RED, a roomy one with a 700 px decorative child GREEN, a wrapping badge GREEN, a cut badge RED");
      }
      await fitReport.page(page, `fr 390 ${what}`);
    }
    // ── (g) the vox home, direction C: the page above IS vox /fr (the loop's last), 390, reduced motion ──
    {
      const at390 = await homeShape(page);
      assert.ok(at390.tryCard, "vox /fr: the try card is on the home (PUBLIC_AGENT_TEST=on, scripts/lib/prod-switches.mjs)");
      assert.deepEqual(at390.tryBorder, [0, 0, 0, 0], `vox /fr: the try card has no border (got ${at390.tryBorder.join(" / ")})`);
      assert.equal(at390.radiusToken, "24px", "the card radius token");
      assert.equal(at390.tryRadius, at390.radiusToken, `vox /fr: the try card's radius is --vx-radius-card (got ${at390.tryRadius})`);
      assert.notEqual(at390.tryShadow, "none", "vox /fr: the try card carries the card shadow");
      assert.deepEqual(at390.cards, ["numbers", "contract", "mic", "meeting", "languages"], "vox /fr: the five feature cards");
      assert.equal(at390.columns, 1, `390: the feature grid is one column (got ${at390.columns})`);
      const photo390 = at390.heights[at390.cards.indexOf("meeting")];
      assert.ok(photo390 >= 299, `390: the meeting photo card keeps the row height (${photo390} px)`);
      assert.equal(at390.overflowX, false, "390: no horizontal scroll");
      assert.equal(at390.animations, 0, "reduced motion: no animation on the vox home (the new loops do not start)");
      assert.deepEqual(at390.bubbles, [1, 1, 1], "reduced motion: the three bubbles are shown (the static frame)");
      ok(`vox /fr 390: try card borderless, radius ${at390.tryRadius} = --vx-radius-card; feature grid 1 column, photo card ${photo390} px; no animation, 3 bubbles shown`);
      // VP 14/12: the select spans the card and the sample's words fit at 390 (not cut)
      const fit = await selectFit(page);
      assert.equal(fit.label, "Exemple : machines à café", "390: the sample option is the default choice");
      assert.ok(Math.abs(fit.selectW - fit.cardInnerW) <= 1, `390: the select takes the card's full width (${fit.selectW} px vs ${fit.cardInnerW} px)`);
      // Headroom for font differences (15/12: Linux Chromium measured the old label 303 px in 296 px where
      // macOS measured 284 px; Linux fonts are closer to Android's): the words fit with SELECT_FIT_HEADROOM px to spare.
      assert.ok(fit.textW + SELECT_FIT_HEADROOM <= fit.roomW, `390: « ${fit.label} » fits in the select with ${SELECT_FIT_HEADROOM} px to spare (${fit.textW} px text, ${fit.roomW} px room)`);
      ok(`vox /fr 390: the select spans the card (${fit.selectW} px) and « ${fit.label} » fits with headroom (${fit.textW} + ${SELECT_FIT_HEADROOM} px in ${fit.roomW} px)`);
      await plantRule(page, "planted-select-pad", ".vx-try__choice select{padding-inline-start:120px !important}");
      const cut = await selectFit(page);
      await unplant(page, "planted-select-pad");
      assert.ok(cut.textW + SELECT_FIT_HEADROOM > cut.roomW, `presence: a planted wide padding must fail the fit check (${cut.textW} + ${SELECT_FIT_HEADROOM} px in ${cut.roomW} px)`);
      ok(`presence: a planted 120 px padding → the words cut → RED (${cut.textW} px in ${cut.roomW} px)`);
      // VP 14/12 (A): the meeting card's title, WHITE on the ink scrim, >= 4.5:1 against every pixel behind it
      await installSrgb(context, page);
      const scratch = await context.newPage();
      await scratch.goto("about:blank");
      const TITLE = '[data-vx-feat="meeting"] .vx-feat__t';
      const meeting390 = await textOverPhotoContrast(page, scratch, TITLE);
      assert.equal(meeting390.text, "rgba(255, 255, 255, 1)", `390: the meeting card's title is white (got ${meeting390.text})`);
      assert.ok(Math.min(meeting390.vsDarkest, meeting390.vsLightest, meeting390.worst) >= MIN_TEXT_RATIO, `390: the meeting card's title under ${MIN_TEXT_RATIO}:1: ${fmtPhoto(meeting390)}`);
      ok(`vox /fr 390: the meeting card's title ${fmtPhoto(meeting390)} >= ${MIN_TEXT_RATIO}`);
      await page.evaluate(() => scrollTo(0, 0));
      // presence: a border planted on the card → RED on the same sensor
      await plantRule(page, "planted-try-border", ".vx-try{border:2px solid currentColor !important}");
      const bordered = await homeShape(page);
      assert.ok(bordered.tryBorder.some((b) => b > 0), "presence: a planted border must be seen");
      await unplant(page, "planted-try-border");
      ok(`presence: a planted border on the try card → RED (${bordered.tryBorder.join(" / ")})`);
      // the same page resized to 1280: 3 columns × 2 rows, 300 px cards, the photo two columns wide
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const at1280 = await homeShape(page);
      assert.equal(at1280.columns, 3, `1280: three columns (got ${at1280.columns})`);
      assert.equal(at1280.rows, 2, `1280: two rows (got ${at1280.rows})`);
      assert.ok(at1280.heights.every((x) => x === 300), `1280: every card 300 px tall (${at1280.heights.join(", ")})`);
      assert.equal(at1280.gap, 20, "1280: a 20 px gap");
      const one = at1280.widths[at1280.cards.indexOf("numbers")];
      const two = at1280.widths[at1280.cards.indexOf("meeting")];
      assert.ok(Math.abs(two - (2 * one + at1280.gap)) <= 2, `1280: the photo card spans two columns (${two} px vs 2 × ${one} + ${at1280.gap})`);
      assert.equal(at1280.overflowX, false, "1280: no horizontal scroll");
      ok(`vox /fr 1280: feature grid 3 × 2, cards ${at1280.heights[0]} px, photo card ${two} px = two columns + the gap`);
      // the solid cards' titles against their card's ground (the global h3 is ultramarine: the ultramarine card hid its own)
      const solidTitles = () =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>(".vx-feat > [data-vx-card]:not(.vx-feat__card--photo)")].map((c) => {
            const srgb = (globalThis as unknown as { __srgb: (x: string) => string }).__srgb;
            const rgb = (x: string) => srgb(x).match(/[\d.]+/g)!.slice(0, 3).map(Number);
            const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
            const lum = ([r, g, b]: number[]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
            const a = lum(rgb(getComputedStyle(c.querySelector(".vx-feat__t")!).color));
            const b = lum(rgb(getComputedStyle(c).backgroundColor));
            return { card: c.dataset.vxFeat ?? "", ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
          }),
        );
      const solid = await solidTitles();
      assert.equal(solid.length, 4, "the four solid cards");
      assert.deepEqual(solid.filter((x) => x.ratio < MIN_TEXT_RATIO).map((x) => `${x.card} ${x.ratio.toFixed(2)}:1`), [], "every solid card's title >= 4.5:1 on its card");
      ok(`vox /fr 1280: the solid cards' titles on their grounds: ${solid.map((x) => `${x.card} ${x.ratio.toFixed(2)}:1`).join(", ")}`);
      await plantRule(page, "planted-numbers-blue", '[data-vx-feat="numbers"] .vx-feat__t{color:var(--vx-accent) !important}');
      const hidden = await solidTitles();
      await unplant(page, "planted-numbers-blue");
      assert.ok(hidden.find((x) => x.card === "numbers")!.ratio < MIN_TEXT_RATIO, "presence: an ultramarine title on the ultramarine card must be RED");
      ok(`presence: the numbers card's title forced ultramarine → RED (${hidden.find((x) => x.card === "numbers")!.ratio.toFixed(2)}:1)`);
      const meeting1280 = await textOverPhotoContrast(page, scratch, TITLE);
      assert.ok(Math.min(meeting1280.vsDarkest, meeting1280.vsLightest, meeting1280.worst) >= MIN_TEXT_RATIO, `1280: the meeting card's title under ${MIN_TEXT_RATIO}:1: ${fmtPhoto(meeting1280)}`);
      ok(`vox /fr 1280: the meeting card's title ${fmtPhoto(meeting1280)} >= ${MIN_TEXT_RATIO}`);
      // presence: the title forced back to ultramarine → RED on the same sensor
      await plantRule(page, "planted-title-blue", `${TITLE}{color:var(--vx-accent) !important}`);
      const blue = await textOverPhotoContrast(page, scratch, TITLE);
      await unplant(page, "planted-title-blue");
      assert.ok(blue.worst < MIN_TEXT_RATIO, `presence: the ultramarine title must be RED, measured ${fmtPhoto(blue)}`);
      ok(`presence: the meeting title forced ultramarine → RED (${fmtPhoto(blue)})`);
      await page.evaluate(() => scrollTo(0, 0));
      // presence: a one-column grid planted at 1280 → RED
      await plantRule(page, "planted-one-column", ".vx-feat{grid-template-columns:minmax(0,1fr) !important}");
      const flat = await homeShape(page);
      assert.notEqual(flat.columns, 3, "presence: a planted one-column grid must be seen");
      await unplant(page, "planted-one-column");
      ok(`presence: a planted one-column grid at 1280 → RED (${flat.columns} column)`);
      // VP 14/12: the order, and every header nav link lands (hash → a section of this page, path → a route)
      const ids = await page.evaluate(() => [...document.querySelectorAll("main section[id]")].map((e) => e.id));
      assert.deepEqual(ids, ["inclus", "fonctionnement", "technologie", "contrat", "tarifs"], `vox /fr: the sections in VP's order (got ${ids.join(", ")})`);
      const routes = Object.values(VOX_PATHS).map((p) => `/fr${p}`);
      const deadNav = () =>
        page.evaluate((routes) => {
          return [...document.querySelectorAll<HTMLAnchorElement>("header .vx-nav a[href]")]
            .map((a) => new URL(a.getAttribute("href") ?? "", location.href))
            .filter((u) => (u.hash ? !(u.pathname === location.pathname && document.getElementById(decodeURIComponent(u.hash.slice(1)))) : !routes.includes(u.pathname)))
            .map((u) => u.pathname + u.hash);
        }, routes);
      assert.deepEqual(await deadNav(), [], "vox /fr: every header nav link lands");
      const how = await page.evaluate(() => document.querySelector<HTMLAnchorElement>("header .vx-nav a[href$='#fonctionnement']")?.getAttribute("href") ?? null);
      assert.equal(how, "/fr#fonctionnement", "vox /fr: « Fonctionnement » lands on the three steps");
      await page.evaluate(() => {
        const a = document.createElement("a");
        a.href = "/fr#reunion";
        a.textContent = "planted";
        a.setAttribute("data-planted-nav", "");
        document.querySelector("header .vx-nav")?.append(a);
      });
      const planted = await deadNav();
      await page.evaluate(() => document.querySelector("[data-planted-nav]")?.remove());
      assert.deepEqual(planted, ["/fr#reunion"], "presence: a planted dead anchor in the nav must be seen");
      ok("vox /fr: sections in VP's order; every header nav link lands (« Fonctionnement » → #fonctionnement); presence: a planted dead anchor → RED");
      // VP 14/12 (C): every photo on the home holds a loaded image once scrolled into view (no empty frame ships)
      const frames = await photoFrames(page);
      assert.ok(frames.some((f) => /vx-shot__f/.test(f.what) && /walking/.test(f.src ?? "")), "the closing band's walking photo frame is checked");
      assert.ok(frames.length >= 6, `the photos and frames are found (${frames.length})`);
      assert.deepEqual(frames.filter((f) => !f.loaded).map((f) => f.what), [], "every photo frame on the home has a loaded image");
      ok(`vox /fr 1280: ${frames.length} photos / frames, each with a loaded image once scrolled into view (${[...new Set(frames.map((f) => f.src?.replace(/^.*\//, "") ?? ""))].join(", ")})`);
      // presence: a planted empty frame → RED
      await page.evaluate(() => {
        const f = document.createElement("div");
        f.className = "vx-shot__f";
        f.setAttribute("data-planted-frame", "");
        document.querySelector("main")?.append(f);
      });
      const empty = await photoFrames(page);
      await page.evaluate(() => document.querySelector("[data-planted-frame]")?.remove());
      assert.deepEqual(empty.filter((f) => !f.loaded).map((f) => f.what), ["div.vx-shot__f"], "presence: a planted empty frame must be seen");
      ok("presence: a planted empty photo frame → RED");
      // Task F: the sample's chips and bubbles, the test POST routed IN-PAGE to a mock (mock data only: no agent reached)
      {
        const card = page.locator("[data-vx-try]");
        await card.evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
        const MOCK_ANSWER = "Mock answer <b>x</b>";
        const bodies: Record<string, unknown>[] = [];
        await page.route(`**${PUBLIC_AGENT_TEST_PATH}`, async (route) => {
          const b = route.request().postDataJSON() as Record<string, unknown>;
          bodies.push(b);
          const q = (b.question as (typeof TRY_QUESTION_IDS)[number] | undefined) ?? "budget";
          await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, ms: 0, fitsVoice: true, sample: { question: SAMPLE_QUESTIONS.fr[q], answer: MOCK_ANSWER } }) });
        });
        const W = tryWords("fr");
        const chips = await card.evaluate((e) => [...e.querySelectorAll<HTMLButtonElement>("[data-vx-try-question]")].map((b) => ({ id: b.dataset.vxTryQuestion, text: b.textContent, type: b.type })));
        assert.deepEqual(chips, TRY_QUESTION_IDS.map((id) => ({ id, text: SAMPLE_QUESTIONS.fr[id], type: "button" })), "vox /fr: the three sample chips (hours / prices / booking), words from SAMPLE_QUESTIONS, real buttons");
        // VP 14/12 (one gesture): the sample state has no submit button, and its own idle line
        const sampleIdle = await card.evaluate((e) => ({ submit: e.querySelectorAll('button[type="submit"]').length, text: e.textContent ?? "" }));
        assert.equal(sampleIdle.submit, 0, "vox /fr: no « Tester l'agent » button with the sample");
        assert.ok(!sampleIdle.text.includes(W.start), "vox /fr: no « Tester l'agent » words with the sample");
        assert.ok(sampleIdle.text.includes(W.sampleStatus) && !sampleIdle.text.includes(W.status), "vox /fr: the sample's idle line");
        // VP 14/12: the instruction (tryAgent.sampleStatus) ABOVE the chips (DOM order + y), no visible group label (aria-label only)
        const instruction = () =>
          card.evaluate((e) => {
            const ins = e.querySelector<HTMLElement>("[data-vx-try-instruction]");
            const chip = e.querySelector<HTMLElement>("[data-vx-try-question]");
            const group = e.querySelector<HTMLElement>("[data-vx-try-ask]");
            return {
              text: ins?.textContent ?? null,
              before: !!ins && !!chip && !!(ins.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING),
              insBottom: ins ? ins.getBoundingClientRect().bottom : null,
              chipTop: chip ? chip.getBoundingClientRect().top : null,
              live: ins ? ins.closest("[role=status],[aria-live]") !== null : null,
              groupLabel: group?.getAttribute("aria-label") ?? null,
              labelNodes: [...e.querySelectorAll<HTMLElement>("*")].filter((x) => x.children.length === 0 && (x.textContent ?? "").trim() === group?.getAttribute("aria-label")).length,
            };
          });
        const insAt = async (what: string) => {
          const r = await instruction();
          assert.equal(r.text, W.sampleStatus, `vox /fr ${what}: the instruction's words`);
          assert.ok(r.before, `vox /fr ${what}: the instruction precedes the chips in the DOM`);
          assert.ok(r.insBottom !== null && r.chipTop !== null && r.insBottom <= r.chipTop, `vox /fr ${what}: the instruction above the chips (bottom ${r.insBottom} <= chip top ${r.chipTop})`);
          assert.equal(r.live, false, `vox /fr ${what}: the instruction is not a live region`);
          assert.equal(r.groupLabel, W.ask, `vox /fr ${what}: the group's aria-label`);
          assert.equal(r.labelNodes, 0, `vox /fr ${what}: no visible group label`);
          return r;
        };
        const idleIns = await insAt("idle");
        ok(`vox /fr: the instruction above the chips (bottom ${idleIns.insBottom?.toFixed(1)} <= chip top ${idleIns.chipTop?.toFixed(1)}), not a live region; the group's name is an aria-label only`);
        // the chip click alone sends; the request is held to see the in-flight card
        let release: () => void = () => undefined;
        const held = new Promise<void>((r) => (release = r));
        await page.route(`**${PUBLIC_AGENT_TEST_PATH}`, async (route) => {
          await held;
          await route.fallback();
        });
        await card.locator('[data-vx-try-question="milk"]').click();
        await waitUntil("vox /fr: the chip click sends at once", () => card.locator('[data-vx-state="live"]').count().then((n) => n === 1));
        const busy = await card.evaluate((e) => [...e.querySelectorAll<HTMLButtonElement>("[data-vx-try-question]")].map((b) => ({ aria: b.getAttribute("aria-disabled"), disabled: b.disabled })));
        assert.deepEqual(busy, TRY_QUESTION_IDS.map(() => ({ aria: "true", disabled: false })), "vox /fr: in flight, every chip aria-disabled (not disabled: focus stays)");
        await insAt("in flight");
        // a second click while in flight sends nothing (dispatched: the chip is aria-disabled)
        await card.locator('[data-vx-try-question="budget"]').evaluate((b: HTMLButtonElement) => b.click());
        release();
        await waitUntil("vox /fr: the sample's two bubbles", () => card.locator(".vx-try__convo .vx-bubble").count().then((n) => n === 2));
        await page.unroute(`**${PUBLIC_AGENT_TEST_PATH}`);
        assert.deepEqual(bodies, [{ url: SAMPLE_AGENT_URL, language: "fr", question: "milk" }], "vox /fr: the chip's id is sent as question, once (the in-flight click sent nothing)");
        const focused = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.vxTryQuestion ?? document.activeElement?.tagName ?? null);
        // VP 15/12 (5a): a press focuses the pressed chip in every engine (Safari never focuses a clicked
        // button), sending or not. The last press above is the in-flight « hours » (it sent nothing), so focus
        // is on it: keyboard order continues from the last chip the visitor pressed; never moved to the answer.
        assert.equal(focused, "budget", "vox /fr: focus is on the last pressed chip after the answer (not moved to the answer)");
        assert.equal(await card.locator('[data-vx-try-question][aria-disabled="true"]').count(), 0, "vox /fr: the chips are enabled again once answered");
        /** The card after a sample answer: the bubbles, whether the answer bubble holds an ELEMENT (HTML rendered), the pressed chip, a time figure. */
        const answeredCard = () =>
          card.evaluate((e) => {
            const bubbles = [...e.querySelectorAll<HTMLElement>(".vx-try__convo .vx-bubble")];
            const agent = e.querySelector<HTMLElement>(".vx-try__convo .vx-bubble--agent");
            return {
              who: bubbles.map((b) => (b.classList.contains("vx-bubble--you") ? "you" : b.classList.contains("vx-bubble--agent") ? "agent" : "?")),
              texts: bubbles.map((b) => b.textContent ?? ""),
              answerHtml: !!agent && [...agent.children].some((c) => !c.classList.contains("vx-sr")),
              pressed: [...e.querySelectorAll<HTMLElement>('[data-vx-try-question][aria-pressed="true"]')].map((b) => b.dataset.vxTryQuestion),
              figure: /\d+[,.]\d\s?s\b/.test(e.textContent ?? ""),
            };
          });
        const got = await answeredCard();
        assert.deepEqual(got.who, ["you", "agent"], "vox /fr: two bubbles, the question then the answer");
        assert.ok(got.texts[0].includes(SAMPLE_QUESTIONS.fr.milk), `vox /fr: the caller's bubble holds the question (got « ${got.texts[0]} »)`);
        assert.ok(got.texts[1].includes(MOCK_ANSWER), `vox /fr: the agent's bubble holds the mock answer as TEXT (got « ${got.texts[1]} »)`);
        assert.equal(got.answerHtml, false, "vox /fr: the answer is never rendered as HTML");
        assert.deepEqual(got.pressed, ["milk"], "vox /fr: the chosen chip is aria-pressed");
        assert.equal(got.figure, false, "vox /fr: no time line for the sample");
        ok(`vox /fr: chip « prices » → question "milk" sent; two bubbles, the answer as text (« ${MOCK_ANSWER} » literal); aria-pressed; no time`);
        await insAt("answered");
        // VP 14/12: the pressed chip = the kit's SELECTED state (yellow fill, ink text, ink edge); the others unchanged
        await page.mouse.move(0, 0);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const chipLook = await card.evaluate((e) => {
          const srgb = (globalThis as unknown as { __srgb: (x: string) => string }).__srgb;
          const rgb = (x: string) => srgb(x).match(/[\d.]+/g)!.slice(0, 3).map(Number);
          const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
          const lum = ([r, g, b]: number[]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
          const ratio = (a: number[], b: number[]) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
          const root = getComputedStyle(document.documentElement);
          const tok = (n: string) => rgb(root.getPropertyValue(n).trim());
          const look = (b: HTMLElement) => {
            const cs = getComputedStyle(b);
            const edge = cs.boxShadow.match(/rgba?\([^)]*\)/)?.[0] ?? "";
            return { id: b.dataset.vxTryQuestion, fill: rgb(cs.backgroundColor), text: rgb(cs.color), edge: edge ? rgb(edge) : [], transform: cs.transform };
          };
          const chips = [...e.querySelectorAll<HTMLElement>("[data-vx-try-question]")].map(look);
          const pressed = chips.find((c) => c.id === "milk")!;
          const cardBg = rgb(getComputedStyle(e).backgroundColor);
          return { chips, signal: tok("--vx-signal"), ink: tok("--vx-on-signal"), raised: tok("--vx-surface-raised"), cardBg, textRatio: ratio(pressed.text, pressed.fill), edgeRatio: ratio(pressed.edge, cardBg) };
        });
        const pressedLook = chipLook.chips.find((c) => c.id === "milk")!;
        assert.deepEqual(pressedLook.fill, chipLook.signal, "vox /fr: the pressed chip's fill = --vx-signal (yellow)");
        assert.deepEqual(pressedLook.text, chipLook.ink, "vox /fr: its text = --vx-on-signal (ink)");
        assert.deepEqual(pressedLook.edge, chipLook.ink, "vox /fr: its edge = --vx-on-signal (ink)");
        assert.ok(pressedLook.transform === "none", `vox /fr: no lift on the pressed chip (transform ${pressedLook.transform})`);
        assert.ok(chipLook.textRatio >= 4.5, `vox /fr: ink on yellow ${chipLook.textRatio.toFixed(2)}:1 >= 4.5`);
        assert.ok(chipLook.edgeRatio >= 3, `vox /fr: the ink edge on the card ${chipLook.edgeRatio.toFixed(2)}:1 >= 3`);
        for (const c of chipLook.chips.filter((x) => x.id !== "milk")) {
          assert.deepEqual(c.fill, chipLook.raised, `vox /fr: ${c.id} (not pressed) keeps the white fill`);
          assert.notDeepEqual(c.text, chipLook.ink, `vox /fr: ${c.id} (not pressed) keeps its accent text`);
        }
        ok(`vox /fr: the pressed chip = the selected state: fill rgb(${pressedLook.fill}), text + edge rgb(${pressedLook.text}); ink on yellow ${chipLook.textRatio.toFixed(2)}:1, edge on the card ${chipLook.edgeRatio.toFixed(2)}:1; the other two unchanged`);
        // presence: an answer planted as HTML in the agent bubble → RED on the same sensor
        await card.evaluate((e, a) => {
          const agent = e.querySelector<HTMLElement>(".vx-try__convo .vx-bubble--agent");
          if (agent) agent.innerHTML = a;
        }, MOCK_ANSWER);
        assert.equal((await answeredCard()).answerHtml, true, "presence: an answer rendered as HTML must be seen");
        ok("presence: an answer planted as HTML in the agent bubble → RED");
        // the sample's own 429: the VP's sentence and the sign-up link (Retry-After 2 s: the chips come back within the run)
        const limitBodies: Record<string, unknown>[] = [];
        await page.route(`**${PUBLIC_AGENT_TEST_PATH}`, (route) => {
          limitBodies.push(route.request().postDataJSON() as Record<string, unknown>);
          return route.fulfill({ status: 429, contentType: "application/json", headers: { "Retry-After": "2" }, body: JSON.stringify({ error: "sample_rate_limited" }) });
        });
        // the keyboard: Space on a real button sends
        await card.locator('[data-vx-try-question="espresso"]').focus();
        await page.keyboard.press("Space");
        const VP_429 = "Vous avez beaucoup testé l'agent de démo : réessayez dans quelques minutes, ou créez un compte pour l'entendre.";
        await waitUntil("vox /fr: the sample's 429 sentence", () => card.locator('[role="status"]').textContent().then((t) => (t ?? "").trim() === VP_429));
        const link = await card.locator('[role="status"] a').evaluate((a) => {
          const cs = getComputedStyle(a);
          const p = a.parentElement!;
          return {
            tag: a.tagName,
            href: a.getAttribute("href"),
            text: a.textContent,
            inStatus: p.getAttribute("role") === "status",
            before: (a.previousSibling?.textContent ?? "").trim().length > 0,
            after: (a.nextSibling?.textContent ?? "").trim().length > 0,
            underline: cs.textDecorationLine.includes("underline"),
          };
        });
        assert.deepEqual(link, { tag: "A", href: "/fr/inscription", text: "créez un compte", inStatus: true, before: true, after: true, underline: true }, "vox /fr: « créez un compte » IS an <a href=/fr/inscription> inside the sentence, underlined");
        assert.equal(await card.locator(".vx-try__convo").count(), 0, "vox /fr: the 429 shows no bubbles");
        await insAt("limited");
        // VP 14/12: the limit → the « Pour l'entendre » line not rendered, no chip pressed, the chips aria-disabled until Retry-After
        const hearCount = () => card.locator("[data-vx-try-hear]").count();
        const limitChips = () => card.evaluate((e) => [...e.querySelectorAll<HTMLElement>("[data-vx-try-question]")].map((b) => ({ pressed: b.getAttribute("aria-pressed"), aria: b.getAttribute("aria-disabled") })));
        assert.equal(await hearCount(), 0, "vox /fr: the invitation line is not rendered in the limit");
        assert.deepEqual(await limitChips(), TRY_QUESTION_IDS.map(() => ({ pressed: "false", aria: "true" })), "vox /fr: no chip pressed, every chip aria-disabled while Retry-After runs");
        await card.locator('[data-vx-try-question="milk"]').evaluate((b: HTMLButtonElement) => b.click());
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        assert.equal(limitBodies.length, 1, "vox /fr: a click while locked sends nothing");
        // presence: a planted copy of the invitation line → RED on the same sensor, visible AND hidden by a stylesheet display:none
        // (the sensor is DOM absence, not visibility: a hidden copy is still RED)
        await card.evaluate((e) => {
          const p = document.createElement("p");
          p.className = "vx-try__hear";
          p.setAttribute("data-vx-try-hear", "");
          p.setAttribute("data-planted-hear", "");
          p.textContent = "planted";
          e.append(p);
        });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        assert.equal(await hearCount(), 1, "presence: a planted visible invitation line must be seen");
        await plantRule(page, "planted-hear-hidden", "[data-planted-hear]{display:none !important}");
        assert.equal(await hearCount(), 1, "presence: a planted invitation line hidden by display:none is still seen (absence = not in the DOM)");
        await unplant(page, "planted-hear-hidden");
        await card.evaluate((e) => e.querySelector("[data-planted-hear]")?.remove());
        assert.equal(await hearCount(), 0);
        ok("presence: a planted invitation line (visible, then display:none) → RED");
        // Retry-After (2 s) passed: the chips are enabled again, still none pressed, the sentence stays
        await waitUntil("vox /fr: the chips re-enabled after Retry-After", () => card.locator('[data-vx-try-question][aria-disabled="true"]').count().then((n) => n === 0));
        assert.deepEqual(await limitChips(), TRY_QUESTION_IDS.map(() => ({ pressed: "false", aria: null })), "vox /fr: after Retry-After the chips are enabled, none pressed");
        await page.unroute(`**${PUBLIC_AGENT_TEST_PATH}`);
        ok("vox /fr: the limit: the link inside the sentence, no invitation line, no chip pressed, chips aria-disabled (a click sends nothing) until Retry-After (2 s), then enabled");
        ok("vox /fr: a mock 429 sample_rate_limited (Space on a chip) → the VP sentence + « créez un compte » → /fr/inscription");
        ok("vox /fr: one gesture: no submit button + the sample's idle line; the chip click sends at once; in flight the chips are aria-disabled and a second click sends nothing; focus stays on the pressed chip");
        // Enter on a chip sends too
        const enterBodies: Record<string, unknown>[] = [];
        await page.route(`**${PUBLIC_AGENT_TEST_PATH}`, async (route) => {
          enterBodies.push(route.request().postDataJSON() as Record<string, unknown>);
          await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, ms: 0, fitsVoice: true, sample: { question: SAMPLE_QUESTIONS.fr.budget, answer: "Mock answer." } }) });
        });
        await card.locator('[data-vx-try-question="budget"]').focus();
        await page.keyboard.press("Enter");
        await waitUntil("vox /fr: Enter on a chip sends", () => enterBodies.length === 1);
        await waitUntil("vox /fr: Enter's answer", () => card.locator(".vx-try__convo .vx-bubble").count().then((n) => n === 2));
        assert.deepEqual(enterBodies, [{ url: SAMPLE_AGENT_URL, language: "fr", question: "budget" }], "vox /fr: Enter on the hours chip sends hours");
        // the own URL: the button back, no chips, her idle line, the body exactly { url, language }
        await card.locator(".vx-try__choice select").selectOption("own");
        const ownIdle = await card.evaluate((e) => ({ submit: e.querySelectorAll('button[type="submit"]').length, chips: e.querySelectorAll("[data-vx-try-question]").length, text: e.textContent ?? "" }));
        assert.equal(ownIdle.submit, 1, "vox /fr own URL: the « Tester l'agent » button");
        assert.equal(ownIdle.chips, 0, "vox /fr own URL: no chips");
        assert.ok(ownIdle.text.includes(W.status) && !ownIdle.text.includes(W.sampleStatus), "vox /fr own URL: her idle line");
        await card.locator('input[type="url"]').fill("https://agent.example.test/v");
        const ownBodies: Record<string, unknown>[] = [];
        await page.unroute(`**${PUBLIC_AGENT_TEST_PATH}`);
        await page.route(`**${PUBLIC_AGENT_TEST_PATH}`, async (route) => {
          ownBodies.push(route.request().postDataJSON() as Record<string, unknown>);
          await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, ms: 840, fitsVoice: true }) });
        });
        await card.locator('button[type="submit"]').click();
        await waitUntil("vox /fr own URL: answered", () => card.locator(".vx-try__res--ok").count().then((n) => n === 1));
        await page.unroute(`**${PUBLIC_AGENT_TEST_PATH}`);
        assert.deepEqual(ownBodies, [{ url: "https://agent.example.test/v", language: "fr" }], "vox /fr own URL: the body is exactly { url, language }");
        assert.equal(await card.locator(".vx-try__convo").count(), 0, "vox /fr own URL: no bubbles");
        ok("vox /fr: Enter on a chip sends; own URL → the button, no chips, her idle line, the body exactly { url, language }");
      }
      await scratch.close();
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

  /** Set by (c)'s presence control: true only when the planted white-on-white wordmark reads RED here. */
  let contrastSensorRed = false;
  // Contrast counts only where the contrast sensor's PRESENCE control goes RED on this engine / OS (V6,
  // VP 15/12): on WebKit and on Linux Chromium (CI) the planted white-on-white wordmark measured 4.15:1, not
  // RED, so a pass there would prove nothing. The presence runs on EVERY engine; when it isn't RED, the
  // sections (c) and (d) record V6 (knownFinding: board item, expiry) and count no verdict.
  {
  // ── (c) The wordmark's contrast ─────────────────────────────────────────
  {
    // Presence: a white wordmark on a planted white bar is RED.
    const { context, page } = await newSession("fr", 390);
    await installSrgb(context, page);
    const scratch = await context.newPage();
    await scratch.goto("about:blank");
    await load(page, `${BASE()}/fr`, "presence landing");
    // The white variant forced in-page AFTER the scroll (on the nav's real white bar).
    await scrollPastHero(page);
    // Planted through a STYLESHEET on the Logo's hook (a re-render can't drop it), transitions off so the
    // computed colour is the end value at once (the old inline plant was read mid-transition off macOS:
    // 4.15:1 = the violet it replaced). The measurer's inline `color: transparent !important` (the surface
    // capture) still wins over this sheet: inline !important beats a sheet's !important.
    await page.addStyleTag({ content: `${WORDMARK_HOOK} { color: #ffffff !important; transition: none !important; }` });
    // Proven BEFORE measuring: the hook is the element the measurer reads, and it paints white.
    const paint = await waitUntil(`the planted wordmark to paint white (${ENGINE}/${process.platform})`, () =>
      page.evaluate((hook) => {
        const e = document.querySelector(hook);
        if (!e) return null;
        const cs = getComputedStyle(e);
        return { color: cs.color, fill: cs.getPropertyValue("-webkit-text-fill-color"), text: e.textContent };
      }, WORDMARK_HOOK).then((p) => (p && isOpaqueWhite(p.color) && isOpaqueWhite(p.fill) ? p : null)),
    );
    assert.ok(
      await wordmarkOf(page).evaluate((e, hook) => e === document.querySelector(hook), WORDMARK_HOOK),
      `presence (${ENGINE}/${process.platform}): the wordmark the sensor measures is not the planted ${WORDMARK_HOOK}`,
    );
    const planted = await wordmarkContrast(page, scratch);
    assert.ok(planted.hooked && isOpaqueWhite(planted.text), `presence (${ENGINE}/${process.platform}): the plant is not applied where measured: ${fmt(planted)} (before: ${JSON.stringify(paint)})`);
    contrastSensorRed = planted.p05 < MIN_GRAPHIC_RATIO;
    // V6 FIXED (#757): the plant is applied and verified before measuring, so a non-RED presence means a broken sensor.
    assert.ok(contrastSensorRed, `presence: the white wordmark forced on the scrolled white bar must be RED on ${ENGINE}/${process.platform}, measured ${fmt(planted)}`);
    ok(`presence: the white wordmark forced after the scroll (on the white bar) is RED: ${fmt(planted)}`);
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
        if (contrastSensorRed) {
          assert.ok(c.p05 >= MIN_GRAPHIC_RATIO, `${l} × ${w} ${state}: the wordmark is under ${MIN_GRAPHIC_RATIO}:1 against its surface: ${fmt(c)}`);
          ok(`${l} × ${w} ${state}: wordmark ${fmt(c)} >= ${MIN_GRAPHIC_RATIO}`);
        } else console.log(`V6 (not counted): ${l} × ${w} ${state}: wordmark measured ${fmt(c)}`);
        if (w === 390) await captureForReview(page, `vp390-${l}-${state}`);
      }
      // (e) The publisher line in the he 390 footer, on this same load (no extra page).
      if (l === "he" && w === 390) {
        await page.evaluate(() => document.querySelector("footer [data-footer-publisher]")?.scrollIntoView({ block: "center" }));
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const f = await footerPublisher(page);
        assert.equal(f.text, publisherOf("he"), `he x 390: the footer's publisher line reads the approved sentence, got "${f.text}"`);
        assert.ok(f.visible, "he x 390: the footer's publisher line is not visible once scrolled into view");
        assert.equal(f.legalLink, "/he/legal", `he x 390: the footer links the legal notice, got ${f.legalLink}`);
        ok("he x 390: the footer's publisher line is visible, the approved sentence, next to the legal-notice link (/he/legal)");
        await captureForReview(page, "vp390-he-footer");
        // The name (one <bdi dir="ltr">) stays on ONE line at 390 with no sideways overflow; at 320 it
        // may wrap (below 340 px) and the page still doesn't overflow. Same page, viewport resized.
        const fit = async () =>
          page.evaluate(() => {
            const b = document.querySelector("footer [data-publisher-name]") as HTMLElement | null;
            const lines = b ? b.getClientRects().length : -1;
            return { lines, width: b ? Math.round(b.getBoundingClientRect().width) : -1, overflow: document.documentElement.scrollWidth - innerWidth };
          });
        const at390 = await fit();
        assert.ok(at390.lines === 1 && at390.overflow <= 0, `he x 390: the name must sit on ONE line with no overflow, got ${JSON.stringify(at390)}`);
        ok(`he x 390: the publisher name is one unbroken line (${at390.width} px), page overflow ${at390.overflow} px`);
        await page.setViewportSize({ width: 320, height: 800 });
        // The resize moves the scroll position: bring the footer line back into view before measuring / capturing.
        await page.evaluate(() => document.querySelector("footer [data-footer-publisher]")?.scrollIntoView({ block: "center" }));
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const at320 = await fit();
        assert.ok(at320.overflow <= 0, `he x 320: the page must not overflow sideways, got ${JSON.stringify(at320)}`);
        ok(`he x 320: the name ${at320.lines === 1 ? "still fits on one line" : `wraps over ${at320.lines} lines`} (${at320.width} px), page overflow ${at320.overflow} px`);
        await captureForReview(page, "vp320-he-footer");
        await page.setViewportSize({ width: 390, height: 844 });
        // Presence: the same sensor on the line planted hidden is RED. Planted as a STYLESHEET rule with
        // display: none (13/12: a planted `visibility: hidden !important`, inline and as a stylesheet rule,
        // read as computed "visible" in 1 of 2 identical runs while the rule was in the document and the
        // line was the only one: consistent with a transition on `visibility`, which outranks !important;
        // not established). display is not transitionable, so the plant can't be overridden that way.
        await page.addStyleTag({ content: "footer [data-footer-publisher] { display: none !important; }" });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const hidden = await footerPublisher(page);
        // On failure, say WHY: how many lines exist, each one's computed visibility, whether the planted rule
        // is still in the document, and the document's identity (a reload / navigation would drop the plant).
        const why = hidden.visible
          ? await page.evaluate(() => ({
              href: location.href,
              navEntries: performance.getEntriesByType("navigation").length,
              lines: [...document.querySelectorAll("[data-footer-publisher]")].map((e) => ({ inFooter: !!e.closest("footer"), visibility: getComputedStyle(e).visibility, display: getComputedStyle(e).display, transition: getComputedStyle(e).transitionProperty, animations: e.getAnimations({ subtree: false }).length })),
              plantInDom: [...document.querySelectorAll("style")].some((s) => (s.textContent ?? "").includes("data-footer-publisher")),
            }))
          : null;
        assert.equal(hidden.visible, false, `presence: the publisher line planted hidden must read as not visible, got ${JSON.stringify(hidden)}; why: ${JSON.stringify(why)}`);
        ok("presence: the publisher line planted hidden reads as not visible");
      }
      await context.close();
    }
  }
  timing("wordmark contrast");

  }
  // ── (e) The legal notice answers on aitamara (ONE extra load) ───────────
  {
    const { context, page } = await newSession("fr", 390);
    const res = await page.goto(`${BASE()}/fr/legal`, { waitUntil: "load" });
    assert.equal(res?.status(), 200, `/fr/legal: HTTP ${res?.status()}`);
    const said = await page.evaluate(() => (document.querySelector("[data-legal-publisher]")?.textContent ?? "").trim());
    assert.equal(said, publisherOf("fr"), `/fr/legal: the publisher paragraph reads the approved sentence, got "${said}"`);
    ok("/fr/legal: 200, the publisher paragraph = the approved fr sentence");
    await context.close();
  }
  timing("legal notice");

  // ── (e2) Sign-up, TYPED: the code never ends up in the password ─────────
  // Real key presses on purpose: fill() REPLACES what a field holds, so it hid the bug (#1074: the code step's input
  // became the password's, the six digits already inside; a person types after them). Both sites; the server's answer
  // to the code is given in the page (no e-mail here), nothing is created.
  {
    const PASSWORD = "Mock-typed-9!";
    for (const [site, url] of [["reception", `${BASE()}/fr/verify-email`], ["vox", `${VOX}/fr/verification`]] as const) {
      const { context, page } = await newSession("fr", 390);
      const sent: { password?: string }[] = [];
      await page.route("**/api/auth/verify-code", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, setup: "mock-setup" }) }));
      await page.route("**/api/auth/set-password", (r) => {
        sent.push(r.request().postDataJSON() as { password?: string });
        return r.fulfill({ status: 503, contentType: "application/json", body: "{}" });
      });
      await load(page, `${url}?email=typed@example.com`, `${site} code page`);
      await page.locator('input[name="code"]').click();
      await page.keyboard.type("123456");
      await page.keyboard.press("Enter");
      const password = page.locator('input[name="password"]');
      await until(`${site}: the password step`, password.waitFor());
      await waitUntil(`${site}: the focus on the password`, () => password.evaluate((e) => e === document.activeElement));
      assert.equal(await password.inputValue(), "", `${site}: the password starts empty`);
      await page.keyboard.type(PASSWORD);
      await page.keyboard.press(TAB_KEY);
      await page.keyboard.type(PASSWORD);
      await page.keyboard.press("Enter");
      await waitUntil(`${site}: the password sent`, () => sent.length === 1);
      assert.equal(sent[0].password, PASSWORD, `${site}: exactly what was typed is sent`);
      ok(`${site}: sign-up typed with real keys: the password step starts empty and sends exactly the typed password`);
      await context.close();
    }
  }
  timing("typed sign-up");


  // (d) counts only where (c)'s contrast presence went RED on this engine / OS (V6, above).
  if (contrastSensorRed) {
  // ── (d) The header after a Tab-driven scroll to the live demo ───────────
  // The branch's header logic IS main's (components/marketing/Nav.tsx,
  // lib/marketing/nav-tone.ts, components/ui/Logo.tsx, Hero.tsx: no diff
  // with origin/main), so this one measurement is main's number. A
  // measurement (printed in ms), and its sensor's presence control: a white
  // wordmark over a transparent bar forced for >= 200 ms over light content
  // is counted.
  for (const l of ["fr", "he"] as Locale[]) {
    const { context, page } = await newSession(l, 390);
    await load(page, `${BASE()}/${l}`, `landing ${l} 390 (Tab trace)`);
    const r = await tabScrollTrace(page, `${l} 390`);
    ok(`${l} 390: Tab-driven scroll to the live demo (${r.presses} presses, ${r.frames} frames): white wordmark over light content for ${r.whiteOverLightMs} ms`);
    if (l === "fr") {
      // Presence: the same sensor, the bad state planted for >= 200 ms (the page is scrolled onto the light demo now).
      await startHeaderTrace(page);
      await page.evaluate(() => {
        const h = document.querySelector("header") as HTMLElement;
        h.style.setProperty("background", "transparent", "important");
        h.style.setProperty("backdrop-filter", "none", "important");
        const w = [...h.querySelectorAll("span.font-display")].find((e) => e.textContent === "Tamara") as HTMLElement;
        w.style.setProperty("color", "#ffffff", "important");
      });
      await waitUntil("200 ms of planted frames", async () => (await traceAge(page)) >= 250);
      const planted = await stopHeaderTrace(page);
      assert.ok(planted.whiteOverLightMs >= 150, `presence: a planted white wordmark over a transparent bar on light content must be counted (>= 150 ms), got ${planted.whiteOverLightMs} ms`);
      ok(`presence: a planted white-over-light header is counted (${planted.whiteOverLightMs} ms over ${planted.frames} frames)`);
    }
    await context.close();
  }
  }
  timing("header after a Tab-driven scroll");

  // ── (f) The vox wizard's « i » notes + « Documentation » ────────────────
  {
    const { context, page } = await newSession("fr", 390);
    // The real sign-in request (a server action), kept to replay it with a FOREIGN Origin below.
    let action: { url: string; headers: Record<string, string>; body: string } | null = null;
    page.on("request", (r) => {
      if (!action && r.method() === "POST" && new URL(r.url()).pathname === "/fr/connexion" && r.headers()["next-action"]) action = { url: r.url(), headers: r.headers(), body: r.postData() ?? "" };
    });
    await signInVox(page, "fr", ACCOUNTS.vox[0], VOX);
    await networkQuiet(page, "vox « Mes agents » after the sign-in", 500, 20_000);
    // NEGATIVE CASE (VP 13/12): the action-origin check is still ALIVE under the harness. The same
    // action, replayed straight to the server (not through the page, so mirrorProdPortlessOrigin
    // never touches it) with a FOREIGN Origin, is refused (500 « Invalid Server Actions request »).
    {
      const a = action as { url: string; headers: Record<string, string>; body: string } | null;
      assert.ok(a, "the vox sign-in sent a server action (Next-Action header) to replay");
      const res = await context.request.post(a.url, { headers: { ...a.headers, origin: "http://foreign.example.com" }, data: a.body, maxRedirects: 0, failOnStatusCode: false });
      assert.equal(res.status(), 500, `a FOREIGN Origin on the vox sign-in action must be refused (500), got ${res.status()}`);
      ok("negative: the vox sign-in action with a FOREIGN Origin is refused (500): the action-origin check is alive");
    }
    // The account's « Documentation » link, wherever the served UI puts it: the app shell (#725, served ON) holds it
    // in the 390 drawer, opened from « Menu »; the tab bar (shell OFF) shows it inline. Either way EXACTLY ONE
    // reachable link (the rail's copy is display:none at 390 and the closed <dialog>'s is not rendered).
    const shell = (await page.locator("[data-app-shell]").count()) > 0;
    if (shell) await page.locator(".vx-app__bar .vx-app__menu").click();
    const docs = shell ? page.locator("dialog[open] [data-docs] a") : page.locator("a[data-docs]");
    assert.equal(await docs.count(), 1, `vox account nav: one « Documentation » link${shell ? " in the open drawer" : ""} (at ${page.url()})`);
    assert.equal(await docs.getAttribute("href"), "/fr/aide", "« Documentation » → /fr/aide");
    assert.ok(await docs.isVisible(), "« Documentation » visible at 390");
    const reachable = await page.locator("[data-docs] a, a[data-docs]").evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null || (e as HTMLElement).getClientRects().length > 0).length);
    assert.equal(reachable, 1, `exactly one REACHABLE « Documentation » link at 390, got ${reachable}`);
    if (shell) {
      await page.keyboard.press("Escape");
      await waitUntil("the shell's drawer closed", () => page.evaluate(() => !document.querySelector("dialog[open]")));
    }
    ok(`vox 390: ${shell ? "the app shell's drawer" : "the account nav"} shows « Documentation » → /fr/aide (exactly one reachable)`);

    await load(page, `${VOX}/fr/compte/agents/nouveau`, "vox wizard 390");
    await fitReport.page(page, "fr 390 vox wizard (step 1)");
    // A new agent starts on the demo (Jonathan 23/12): no address field; « Connecter mon agent » shows it, empty.
    assert.equal(await page.locator("[data-agent-choice]").getAttribute("data-agent-choice"), "demo", "vox wizard: the demo is chosen in advance");
    assert.equal(await page.locator('input[type="url"]').count(), 0, "vox wizard: the demo → no address field");
    await page.locator('[data-agent-choice] input[value="own"]').check();
    assert.equal(await page.locator('input[type="url"]').inputValue(), "", "vox wizard: my own agent → an empty address field");
    await fitReport.page(page, "fr 390 vox wizard (step 1, my own agent)");
    ok("vox wizard 390: the demo chosen in advance; « Connecter mon agent » → an empty address field");
    const BTN = '[data-infotip-button="address"]';
    const kind = await page.evaluate(() => document.querySelector("[data-wizard]")?.getAttribute("data-wizard") ?? null);
    assert.equal(
      await page.locator(BTN).count(),
      1,
      `vox wizard: no address « i » (data-wizard=${kind}). The wizard must be writable for the vox customer: the app must run with prod's switches (CONNECTORS_WRITE=on + CLIENT_AGENT=all)`,
    );
    const help = page.locator("[data-wizard-help] a");
    assert.equal(await help.getAttribute("href"), "/fr/aide/demarrer", "« Besoin d'aide » → /fr/aide/demarrer");
    ok("vox wizard 390: « Besoin d'aide pour créer l'adresse ? » → /fr/aide/demarrer");

    // Focus by real Tab presses opens it; Escape closes it and focus is back on the « i ».
    // A log of what happens around the open and the Escape (focus moves, aria-expanded flips, the Escape
    // keydown), printed if the Escape check fails: where focus went and when (13/12: a 1-in-4 red).
    await page.evaluate((sel) => {
      const w = window as unknown as { __tipLog: string[]; __openAt: number | null };
      w.__tipLog = [];
      w.__openAt = null;
      const at = () => performance.now().toFixed(1);
      const desc = (e: EventTarget | null) => (e instanceof Element ? `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}${e.getAttribute("data-infotip-button") ? "[i:" + e.getAttribute("data-infotip-button") + "]" : ""}${e.className && typeof e.className === "string" ? "." + e.className.split(" ").slice(0, 2).join(".") : ""}` : String(e));
      document.addEventListener("focusin", (e) => w.__tipLog.push(`${at()} focusin ${desc(e.target)}`), true);
      document.addEventListener("focusout", (e) => w.__tipLog.push(`${at()} focusout ${desc(e.target)} → ${desc((e as FocusEvent).relatedTarget)}`), true);
      document.addEventListener("keydown", (e) => w.__tipLog.push(`${at()} keydown ${e.key} on ${desc(e.target)}`), true);
      const b = document.querySelector(sel)!;
      new MutationObserver(() => {
        const v = b.getAttribute("aria-expanded");
        if (v === "true" && w.__openAt === null) w.__openAt = performance.now();
        w.__tipLog.push(`${at()} aria-expanded=${v}`);
      }).observe(b, { attributes: true, attributeFilter: ["aria-expanded"] });
    }, BTN);
    assert.ok(await tabTo(page, BTN), "the address « i » is reached by Tab");
    const focused = await tipState(page, BTN);
    assert.ok(focused.expanded && focused.noteShown, `Tab focus opens the note (aria-expanded ${focused.expanded}, shown ${focused.noteShown})`);
    const vw = await page.evaluate(() => document.documentElement.clientWidth);
    assert.ok(focused.noteBox!.x >= 0 && focused.noteBox!.right <= vw, `the open note stays inside ${vw} px (${focused.noteBox!.x.toFixed(1)} → ${focused.noteBox!.right.toFixed(1)})`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `no horizontal scroll with the note open (+${overflow} px)`);
    ok(`vox wizard 390: Tab focus opens the address note, inside ${vw} px (${focused.noteBox!.x.toFixed(0)} → ${focused.noteBox!.right.toFixed(0)}), no horizontal scroll`);
    // VP 14/12: an open note shows at least MIN = min(160, its height) INSIDE the viewport (the Tab
    // focus scroll leaves room: scroll-margin-block-end + the placement's own scroll), not over the « i ».
    const tabbed = await noteView(page, BTN);
    assertVisibleMin(tabbed, "Tab focus from the step heading (390)");
    ok(`vox wizard 390: Tab-opened note ${tabbed.side}, visible ${tabbed.visible.toFixed(0)} ≥ MIN ${tabbed.min} px (note ${tabbed.top.toFixed(0)} → ${tabbed.bottom.toFixed(0)}, viewport ${tabbed.vh})`);
    await captureForReview(page, "vp390-fr-vox-wizard-infotip");
    await page.keyboard.press("Escape");
    const escaped = await tipState(page, BTN);
    const back = await page.evaluate((sel) => document.activeElement === document.querySelector(sel), BTN);
    const why =
      !escaped.expanded && !escaped.noteShown && back
        ? ""
        : await page.evaluate(() => {
            const w = window as unknown as { __tipLog: string[]; __openAt: number | null };
            const a = document.activeElement;
            return ` | active: ${a ? a.tagName.toLowerCase() + (a.className && typeof a.className === "string" ? "." + a.className.split(" ").slice(0, 2).join(".") : "") : "none"}; ms since the open: ${w.__openAt === null ? "never opened" : (performance.now() - w.__openAt).toFixed(1)}; log: ${w.__tipLog.join(" ; ")}`;
          });
    assert.ok(!escaped.expanded && !escaped.noteShown && back, `Escape closes it and focus returns to the « i » (expanded ${escaped.expanded}, focus back ${back})${why}`);
    ok("vox wizard 390: Escape closes the note, focus back on the « i »");

    // VP 14/12: a HOVER-opened note closes when the pointer leaves BOTH the « i » and its note; the
    // pointer moving from the « i » into the note keeps it open (the note is inside the root). The
    // role « i » (the address one stays clear of the mouse).
    const ROLE = '[data-infotip-button="role"]';
    const ROLE_NOTE = '[data-infotip-note="role"]';
    assert.equal(await page.locator(ROLE).count(), 1, "vox wizard: the role « i »");
    await pressNeutral(page);
    // The role « i » in the middle of the viewport first (the Tab open above may have scrolled the page:
    // VP 14/12), so the real pointer can reach it; the pointer rests elsewhere, so this opens nothing.
    await page.evaluate((sel) => document.querySelector(sel)!.scrollIntoView({ block: "center", behavior: "instant" }), ROLE);
    const roleBox = (await page.locator(ROLE).boundingBox())!;
    const roleCenter = { x: roleBox.x + roleBox.width / 2, y: roleBox.y + roleBox.height / 2 };
    await page.mouse.move(roleCenter.x, roleCenter.y, { steps: 3 });
    const hovered = await tipState(page, ROLE);
    assert.ok(hovered.noteShown, `hovering the role « i » opens its note (expanded ${hovered.expanded}, « i » at ${JSON.stringify(roleBox)}, viewport ${JSON.stringify(page.viewportSize())}, scrollY ${await page.evaluate(() => window.scrollY)}, note ${JSON.stringify(hovered.noteBox)})`);
    const roleNote = (await page.locator(ROLE_NOTE).boundingBox())!;
    // Into the note's body (below its « Fermer » corner), crossing the gap in a few steps.
    await page.mouse.move(roleNote.x + 12, roleNote.y + Math.min(roleNote.height - 4, 60), { steps: 4 });
    const inNote = await page.evaluate(() => performance.now());
    await waitUntil("300 ms with the pointer in the role note", () => page.evaluate((t) => performance.now() - t >= 300, inNote));
    assert.ok((await tipState(page, ROLE)).noteShown, "the pointer moved from the role « i » into its note: still open 300 ms later");
    // Out of both: it closes by itself, timed in-page from the root's pointerleave. The delay itself (InfoTip HOVER_OUT_MS,
    // 200 ms) is checked in scripts/tests/vox-infotip.test.ts. Here: seen closed, not at once (100 ms at least), and within
    // HOVER_CLOSE_LIMIT_MS: a busy machine closes it a little late (measured up to 286 ms), a note that stays open fails.
    await page.evaluate(() => {
      const w = window as unknown as { __roleLeftAt: number | null; __roleClosedAt: number | null };
      w.__roleLeftAt = null;
      w.__roleClosedAt = null;
      const b = document.querySelector('[data-infotip-button="role"]')!;
      b.closest("[data-infotip]")!.addEventListener("pointerleave", () => (w.__roleLeftAt ??= performance.now()));
      new MutationObserver(() => {
        if (b.getAttribute("aria-expanded") === "false") w.__roleClosedAt ??= performance.now();
      }).observe(b, { attributes: true, attributeFilter: ["aria-expanded"] });
    });
    await page.mouse.move(2, 2);
    const HOVER_CLOSE_LIMIT_MS = 1500;
    const hoverOut = await page.evaluate(async (limit) => {
      const w = window as unknown as { __roleLeftAt: number | null; __roleClosedAt: number | null };
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const t0 = performance.now();
      while (w.__roleLeftAt === null && performance.now() - t0 < 1000) await frame();
      if (w.__roleLeftAt === null) return { left: false, closed: false, ms: -1 };
      while (w.__roleClosedAt === null && performance.now() - w.__roleLeftAt < limit) await frame();
      const b = document.querySelector('[data-infotip-button="role"]')!;
      return { left: true, closed: b.getAttribute("aria-expanded") === "false", ms: w.__roleClosedAt === null ? -1 : w.__roleClosedAt - w.__roleLeftAt };
    }, HOVER_CLOSE_LIMIT_MS);
    assert.ok(hoverOut.left && hoverOut.closed && hoverOut.ms >= 100 && hoverOut.ms <= HOVER_CLOSE_LIMIT_MS, `the pointer leaving the role « i » AND its note closes it, not at once and within ${HOVER_CLOSE_LIMIT_MS} ms (${JSON.stringify(hoverOut)})`);
    ok(`vox wizard 390: hover note: « i » → note keeps it open; leaving both closes it (${hoverOut.ms.toFixed(0)} ms after the leave)`);

    // VP 14/12: NO hover-open when the page moves UNDER a resting pointer. The pointer rests 100 px above
    // the role « i »; the page scrolls 100 px, so the « i » lands under the still pointer (the browser fires
    // pointerenter with no move). Presence of the situation: that pointerenter is recorded and the « i » is
    // under the pointer. Then a REAL 1-px move opens it.
    {
      const at = (await page.locator(ROLE).boundingBox())!;
      const px = at.x + at.width / 2;
      const py = at.y + at.height / 2 - 100;
      await page.mouse.move(px, py, { steps: 2 });
      await page.evaluate(() => {
        const w = window as unknown as { __roleEnter: number };
        w.__roleEnter = 0;
        document.querySelector('[data-infotip-button="role"]')!.closest("[data-infotip]")!.addEventListener("pointerenter", () => w.__roleEnter++);
        window.scrollBy(0, 100);
      });
      const rested = await page.evaluate(
        async ({ x, y }) => {
          const frame = () => new Promise((r) => requestAnimationFrame(r));
          for (let i = 0; i < 3; i++) await frame();
          await new Promise((r) => setTimeout(r, 300));
          const b = document.querySelector('[data-infotip-button="role"]')!;
          const under = document.elementFromPoint(x, y);
          return {
            enters: (window as unknown as { __roleEnter: number }).__roleEnter,
            underPointer: !!under && !!b.closest("[data-infotip]")!.contains(under),
            open: b.getAttribute("aria-expanded") === "true",
          };
        },
        { x: px, y: py },
      );
      assert.ok(rested.underPointer, `the scroll put the role « i » under the resting pointer (${JSON.stringify(rested)})`);
      assert.ok(rested.enters > 0, `presence: the browser fired pointerenter on the role « i » with no move (${JSON.stringify(rested)})`);
      // V4 (fixed, info-tip-pointer.ts): WebKit also fires a pointermove at the previous move's spot as the page
      // moves under a resting pointer; that move is not a real one. Asserted on BOTH engines.
      assert.ok(!rested.open, `the page moved under a resting pointer: the role note stays CLOSED on ${ENGINE} (${JSON.stringify(rested)})`);
      await page.mouse.move(px + 1, py, { steps: 1 });
      assert.ok((await tipState(page, ROLE)).noteShown, "a real 1-px pointer move over the role « i » opens its note");
      ok(`vox wizard 390: the page moving under a resting pointer opens nothing (pointerenter ×${rested.enters}, note closed); a real move opens it`);
      // Leave the page as found: the pointer away, the scroll back (the next checks use the « i » positions read before).
      await page.mouse.move(2, 2);
      await page.evaluate(() => window.scrollBy(0, -100));
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    }

    // A FOCUS-opened note does NOT close on hover-out (keyboard users): the address note, opened by
    // focus, hovered then left by the pointer, is still open 300 ms later.
    const addrBox = (await page.locator(BTN).boundingBox())!;
    await page.evaluate((sel) => {
      const b = document.querySelector<HTMLElement>(sel)!;
      b.blur();
      b.focus();
    }, BTN);
    assert.ok((await tipState(page, BTN)).noteShown, "focus opens the address note");
    await page.mouse.move(addrBox.x + addrBox.width / 2, addrBox.y + addrBox.height / 2, { steps: 2 });
    await page.mouse.move(2, 2, { steps: 2 });
    const outAt = await page.evaluate(() => performance.now());
    await waitUntil("300 ms after the pointer left the focused address « i »", () => page.evaluate((t) => performance.now() - t >= 300, outAt));
    assert.ok((await tipState(page, BTN)).noteShown, "a focus-opened note stays open after the pointer hovers it and leaves (300 ms)");
    await page.keyboard.press("Escape");
    ok("vox wizard 390: a focus-opened note stays open on hover-out");

    // VP 14/12, DETERMINISTIC: Escape with TWO notes open (the role one by HOVER, the address one by
    // keyboard FOCUS) closes both and leaves focus on the address « i »; the role « i » is never focused
    // (before the fix every open tip called focus() on ANY Escape: focus jumped to the hovered « i » and
    // the address note reopened). One load, ROUNDS rounds in-page; focus() counted per « i ».
    // The role note's close is read from a log, not from its state after the Escape: the address note
    // closing UNCOVERS the role « i » under the resting pointer, and the browser's hover update can then
    // reopen the role note by HOVER (right: the pointer is on it), a few frames later or not (load).
    await page.evaluate((role) => {
      const w = window as unknown as { __focusCalls: Record<string, number>; __escAt: number | null; __roleClosedAfterEsc: boolean };
      w.__escAt = null;
      w.__roleClosedAfterEsc = false;
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") w.__escAt = performance.now();
      }, true);
      const r = document.querySelector(role)!;
      new MutationObserver(() => {
        if (w.__escAt !== null && r.getAttribute("aria-expanded") === "false") w.__roleClosedAfterEsc = true;
      }).observe(r, { attributes: true, attributeFilter: ["aria-expanded"] });
      w.__focusCalls = {};
      const orig = HTMLElement.prototype.focus;
      HTMLElement.prototype.focus = function (this: HTMLElement, ...a: [FocusOptions?]) {
        const k = this.getAttribute("data-infotip-button");
        if (k) w.__focusCalls[k] = (w.__focusCalls[k] ?? 0) + 1;
        return orig.apply(this, a);
      };
    }, ROLE);
    const ROUNDS = 50;
    const escapeRound = async (round: number): Promise<string | null> => {
      // The role note by hover: the pointer leaves, then rests on the role « i » (it stays there). Two steps
      // each: a REAL move off and onto the « i » even if the engine coalesces one event under load
      // (InfoTip opens on a move away from the previous pointermove, info-tip-pointer.ts).
      await page.mouse.move(2, 2, { steps: 2 });
      await page.mouse.move(roleCenter.x, roleCenter.y, { steps: 2 });
      const pre = await page.evaluate(
        async ({ addr, role }) => {
          const a = document.querySelector<HTMLElement>(addr)!;
          const r = document.querySelector<HTMLElement>(role)!;
          const w = window as unknown as { __escAt: number | null; __roleClosedAfterEsc: boolean };
          w.__escAt = null;
          w.__roleClosedAfterEsc = false;
          a.blur();
          a.focus();
          await new Promise((res) => requestAnimationFrame(res));
          return { roleOpen: r.getAttribute("aria-expanded") === "true", addrOpen: a.getAttribute("aria-expanded") === "true", addrFocused: document.activeElement === a };
        },
        { addr: BTN, role: ROLE },
      );
      if (!pre.roleOpen || !pre.addrOpen || !pre.addrFocused) return `round ${round}: setup failed (both notes must be open, focus on the address « i »): ${JSON.stringify(pre)}`;
      await page.keyboard.press("Escape");
      const post = await page.evaluate(
        async ({ addr, role }) => {
          await new Promise((res) => requestAnimationFrame(res));
          const w = window as unknown as { __focusCalls: Record<string, number>; __roleClosedAfterEsc: boolean };
          const a = document.querySelector<HTMLElement>(addr)!;
          const r = document.querySelector<HTMLElement>(role)!;
          const act = document.activeElement;
          return {
            addrOpen: a.getAttribute("aria-expanded") === "true",
            addrNoteHidden: !!document.getElementById(a.getAttribute("aria-controls")!)?.hidden,
            roleClosedByEscape: w.__roleClosedAfterEsc,
            roleOpenNow: r.getAttribute("aria-expanded") === "true",
            focusOnAddr: act === a,
            active: act ? `${act.tagName.toLowerCase()}${act.getAttribute("data-infotip-button") ? "[i:" + act.getAttribute("data-infotip-button") + "]" : ""}` : "none",
            roleFocusCalls: w.__focusCalls.role ?? 0,
          };
        },
        { addr: BTN, role: ROLE },
      );
      return !post.addrOpen && post.addrNoteHidden && post.roleClosedByEscape && post.focusOnAddr && post.roleFocusCalls === 0 ? null : `round ${round}: ${JSON.stringify(post)}`;
    };
    const t0 = Date.now();
    let green = 0;
    for (let i = 1; i <= ROUNDS; i++) {
      const fail = await escapeRound(i);
      // V5 (listed 15/12, harness): on WebKit the round's hover SETUP can't keep the role note open (rounds after
      // ~16). A setup failure there is recorded and ends the rounds; every round that DID set up is asserted.
      if (ENGINE === "webkit" && fail?.includes("setup failed")) {
        // ...but only after the floor: an early-round regression is still RED (VP 15/12).
        assert.ok(green >= WEBKIT_ESCAPE_ROUNDS_FLOOR, `WebKit: the Escape rounds' setup failed at round ${i}, below the floor of ${WEBKIT_ESCAPE_ROUNDS_FLOOR} set-up rounds (${green} green) | ${fail}`);
        console.log(knownFinding("V5", `the rounds stop at ${fail.slice(0, 160)} after ${green} green`));
        break;
      }
      assert.ok(fail === null, `Escape with a hover-open role note + a focus-open address note: both close, focus stays on the address « i », the role « i » is never focused | ${fail}`);
      green++;
    }
    assert.ok(green >= (ENGINE === "webkit" ? WEBKIT_ESCAPE_ROUNDS_FLOOR : ROUNDS), `the Escape rounds green: ${green} (floor ${ENGINE === "webkit" ? WEBKIT_ESCAPE_ROUNDS_FLOOR : ROUNDS})`);
    ok(`vox wizard 390: Escape with two notes open (hover + focus): ${green}/${ROUNDS} rounds green (both closed by the Escape, focus on the address « i », role focus() 0 calls) in ${Date.now() - t0} ms`);
    // Presence: the old behaviour re-planted (the role « i » grabs focus on Escape, a capture-phase
    // keydown listener, ahead of the tips' own) must make the same check RED.
    await page.evaluate((role) => {
      const w = window as unknown as { __plant: (e: KeyboardEvent) => void };
      w.__plant = (e) => {
        if (e.key === "Escape") document.querySelector<HTMLElement>(role)!.focus();
      };
      document.addEventListener("keydown", w.__plant, true);
    }, ROLE);
    const planted = await escapeRound(0);
    await page.evaluate(() => {
      const w = window as unknown as { __plant: (e: KeyboardEvent) => void };
      document.removeEventListener("keydown", w.__plant, true);
    });
    assert.ok(planted !== null, "presence: the role « i » focused on Escape (the old behaviour, planted) must FAIL the round check");
    ok(`presence: the old unconditional focus() planted → RED (${planted})`);

    // A click opens and pins it (the mouse leaving keeps it); a press outside closes it.
    await pressNeutral(page);
    await page.locator(BTN).click();
    // The mouse leaves (to the viewport's bottom-left corner: the step heading can sit UNDER the open note in the
    // app shell's layout, and a hover there would never leave the tip); then waits past the hover-out delay
    // (InfoTip HOVER_OUT_MS = 200), measured in-page.
    {
      const vp = page.viewportSize() ?? { width: 390, height: 844 };
      await page.mouse.move(2, vp.height - 2, { steps: 2 });
      const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("[data-infotip]") !== null, [2, vp.height - 2]);
      assert.equal(under, false, "the leave point is outside every « i » and note");
    }
    const left = await page.evaluate(() => performance.now());
    await waitUntil("300 ms after the mouse left the « i »", () => page.evaluate((t) => performance.now() - t >= 300, left));
    const clicked = await tipState(page, BTN);
    assert.ok(clicked.expanded && clicked.noteShown, "a click opens the note and the mouse leaving keeps it (pinned)");
    await pressNeutral(page);
    const outside = await tipState(page, BTN);
    assert.ok(!outside.expanded && !outside.noteShown, "a press outside closes it");
    ok("vox wizard 390: a click opens + pins the note; a press outside closes it");

    // Touch widths (390 < 640 px): the note's « Fermer » button is visible, a 44 px target, and closes it
    // with focus back on the « i ».
    await page.locator(BTN).click();
    const CLOSE = '[data-infotip-close="address"]';
    const close = await page.evaluate((sel) => {
      const c = document.querySelector<HTMLElement>(sel);
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { tag: c.tagName, type: c.getAttribute("type"), text: c.textContent, display: getComputedStyle(c).display, w: r.width, h: r.height, inView: r.top >= 0 && r.bottom <= window.innerHeight };
    }, CLOSE);
    assert.ok(close, "the open note carries a close button");
    assert.ok(close.tag === "BUTTON" && close.type === "button" && close.text === "Fermer", `the close button is a real <button type="button">Fermer (got ${JSON.stringify(close)})`);
    assert.ok(close.display !== "none" && close.inView, `« Fermer » is visible at 390 (display ${close.display}, in view ${close.inView})`);
    assert.ok(close.w >= 44 && close.h >= 44, `« Fermer » is a 44 × 44 px target at least (${close.w.toFixed(1)} × ${close.h.toFixed(1)})`);
    await page.locator(CLOSE).click();
    const closed = await tipState(page, BTN);
    const focusBack = await page.evaluate((sel) => document.activeElement === document.querySelector(sel), BTN);
    assert.ok(!closed.expanded && !closed.noteShown && focusBack, `« Fermer » closes the note and focus returns to the « i » (expanded ${closed.expanded}, focus back ${focusBack})`);
    ok(`vox wizard 390: « Fermer » visible (${close.w.toFixed(0)} × ${close.h.toFixed(0)} px), closes the note, focus back on the « i »`);

    // VP 15/12 (V3, ranked first): on an iPhone a « Fermer » that re-opens is a note you CANNOT close. WebKit with a
    // TOUCH screen: tap the « i », tap « Fermer » → the note stays closed. Safari never focuses the tapped
    // « Fermer », so the focus return came from <body> and the « i » re-opened (fixed: info-tip-focus-return.ts).
    // Presence: a focus arriving from outside (exactly what the old close path did) DOES open it → the sensor
    // sees a re-open. WebKit only (the iPhone case; the default Chromium run's ceiling is untouched).
    if (ENGINE === "webkit") {
      const touch = await newSession("fr", 390, { hasTouch: true });
      try {
        const tp = touch.page;
        await signInVox(tp, "fr", ACCOUNTS.vox[0], VOX);
        await load(tp, `${VOX}/fr/compte/agents/nouveau`, "vox wizard 390 (touch)");
        await tp.locator('[data-agent-choice] input[value="own"]').check(); // the address and its « i » belong to one's own agent
        await tp.locator(BTN).tap();
        const tapped = await tipState(tp, BTN);
        assert.ok(tapped.expanded && tapped.noteShown, `touch: a tap on the « i » opens the note (expanded ${tapped.expanded}, shown ${tapped.noteShown})`);
        await tp.locator(CLOSE).tap();
        // Two frames: a re-open from the focus return would have landed by then.
        await tp.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
        const shut = await tipState(tp, BTN);
        assert.ok(!shut.expanded && !shut.noteShown, `touch: « Fermer » closes the note and it STAYS closed (expanded ${shut.expanded}, shown ${shut.noteShown})`);
        if (process.env.BROWSER_CAPTURES_DIR) await captureForReview(tp, "vp390-fr-vox-wizard-note-closed-after-fermer-touch");
        await tp.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await tp.locator(BTN).focus();
        const reopened = await tipState(tp, BTN);
        assert.ok(reopened.expanded, "presence: a focus arriving from outside (the old close path's return) opens the note: the sensor sees a re-open");
        ok("vox wizard 390 (WebKit, touch): a tap opens the note, « Fermer » closes it and it stays closed; presence: an outside focus re-opens it");
      } finally {
        await touch.context.close();
      }
    }

    // VP 14/12: the « i » at the viewport's BOTTOM EDGE, opened by Tab, by a tap, by a hover (a real
    // pointer move), and at the END of the page; 390 × 844, then the SAME page resized to 1280 × 800 (no
    // load). Each: the note's visible height (its box clipped to the viewport) ≥ MIN = min(160, its
    // height), and which way it went. Presence: a planted `max-height: 0 !important` is RED.
    {
      const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const reset = async () => {
        await page.keyboard.press("Escape");
        await page.mouse.move(1, 1);
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await frames();
        const t = await tipState(page, BTN);
        assert.ok(!t.expanded && !t.noteShown, "reset: the address note is closed before the next case");
      };
      const scrollY = () => page.evaluate(() => window.scrollY);
      // Tab: the « i » just under the fold, focus on the control before it (no scroll), ONE real Tab.
      const byTab = async () => {
        const prev = await page.evaluate((sel) => {
          const b = document.querySelector<HTMLElement>(sel)!;
          window.scrollBy({ top: b.getBoundingClientRect().top - window.innerHeight + 4, behavior: "instant" });
          const all = [...document.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])')].filter((e) => e.getClientRects().length > 0);
          const p = all[all.indexOf(b) - 1];
          p?.focus({ preventScroll: true });
          return { tag: p ? p.tagName.toLowerCase() : "none", below: b.getBoundingClientRect().top - window.innerHeight };
        }, BTN);
        const before = await scrollY();
        await page.keyboard.press(TAB_KEY);
        await frames();
        assert.ok(await page.evaluate((sel) => document.activeElement === document.querySelector(sel), BTN), `one Tab from the control before it (${prev.tag}) focuses the address « i »`);
        return { before, how: `Tab from ${prev.tag} (the « i » ${prev.below.toFixed(0)} px under the fold)` };
      };
      // Tap: the « i » at the bottom edge, a click with no pointer move (a tap's click, via "click").
      const byTap = async () => {
        const e = await iAtBottomEdge(page, BTN);
        const before = await scrollY();
        await page.evaluate((sel) => document.querySelector<HTMLElement>(sel)!.click(), BTN);
        await frames();
        return { before, how: `tap (« i » bottom ${e.btnBottom.toFixed(0)} / ${e.vh})` };
      };
      // Hover: the « i » at the bottom edge, a REAL pointer move onto it (never scrolls).
      const byHover = async () => {
        const e = await iAtBottomEdge(page, BTN);
        const before = await scrollY();
        const r = (await page.locator(BTN).boundingBox())!;
        await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2, { steps: 4 });
        await frames();
        return { before, how: `hover (« i » bottom ${e.btnBottom.toFixed(0)} / ${e.vh})` };
      };
      // End of the page: the wizard's own page ends far below the address « i » (at its natural end the
      // « i » is off-screen above), so a FIXTURE ends the document 2 px under the « i » (body clipped,
      // html the scroller), then scrolled to the bottom first, then a tap (a scrolling source with
      // nothing left to scroll: the placement tries, then flips up). The fixture is removed after.
      const atEnd = async () => {
        const e = await page.evaluate((sel) => {
          const b = document.querySelector(sel)!;
          const h = b.getBoundingClientRect().bottom - document.body.getBoundingClientRect().top + 2;
          const st = document.createElement("style");
          st.id = "end-of-page-fixture";
          st.textContent = `html { overflow: auto !important; } body { max-height: ${h.toFixed(1)}px !important; overflow: hidden !important; }`;
          document.head.appendChild(st);
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
          return { btnBottom: b.getBoundingClientRect().bottom, vh: window.innerHeight, left: document.documentElement.scrollHeight - window.innerHeight - window.scrollY };
        }, BTN);
        assert.ok(e.left <= 1, `end of page: scrolled to the bottom (${e.left.toFixed(1)} px left)`);
        const before = await scrollY();
        await page.evaluate((sel) => document.querySelector<HTMLElement>(sel)!.click(), BTN);
        await frames();
        return { before, how: `end of page, tap (« i » bottom ${e.btnBottom.toFixed(0)} / ${e.vh})` };
      };
      const cases = { Tab: byTab, tap: byTap, hover: byHover, "end of page": atEnd } as const;
      const said: string[] = [];
      for (const w of [390, 1280] as const) {
        if (w === 1280) await page.setViewportSize({ width: 1280, height: 800 });
        for (const [name, open] of Object.entries(cases)) {
          await reset();
          const o = await open();
          const v = await noteView(page, BTN);
          assertVisibleMin(v, `${w}, ${o.how}`);
          const scrolled = v.scrollY - o.before;
          if (name === "hover") assert.equal(scrolled, 0, `${w}, hover: the page never scrolls (${scrolled} px)`);
          // VP's second decision: a Tab / tap open scrolls for the WHOLE note when the page has the room
          // (it did not stop at the page's end): its rect entirely inside the viewport.
          const roomLeft = v.scrollY < v.maxScroll - 1;
          if ((name === "Tab" || name === "tap") && roomLeft)
            assert.ok(v.top >= 0 && v.bottom <= v.vh && v.visible >= v.natural - 0.5, `${w}, ${o.how}: the WHOLE note shows (visible ${v.visible.toFixed(1)} of ${v.natural}, rect ${v.top.toFixed(1)} → ${v.bottom.toFixed(1)}, viewport ${v.vh})`);
          said.push(`${w} ${name}: ${v.side}${scrolled ? ` after a ${scrolled.toFixed(0)} px scroll` : ""}, visible ${v.visible.toFixed(0)} of natural ${v.natural} (MIN ${v.min})${roomLeft ? "" : ", page end"}`);
          await page.evaluate(() => document.getElementById("end-of-page-fixture")?.remove());
          if (w === 390 && name === "Tab") await captureForReview(page, "vp390-fr-vox-infotip-bottom-edge-tab");
          if (w === 390 && name === "hover") await captureForReview(page, "vp390-fr-vox-infotip-hover-flip-up");
        }
        if (w === 390) {
          // PRESENCE: a planted max-height 0 on the note (a stylesheet rule) → the same check is RED.
          await reset();
          await page.evaluate(() => {
            const st = document.createElement("style");
            st.id = "planted-infotip-max-height-0";
            st.textContent = '[data-infotip-note="address"] { max-height: 0 !important; }';
            document.head.appendChild(st);
          });
          await byTap();
          const planted = await noteView(page, BTN);
          assert.throws(() => assertVisibleMin(planted, "planted"), "presence: a planted max-height 0 must FAIL the visible-height check");
          said.push(`presence (max-height 0 planted) → RED, visible ${planted.visible.toFixed(0)} < ${planted.min}`);
          await page.evaluate(() => document.getElementById("planted-infotip-max-height-0")?.remove());
        }
      }
      await reset();
      await page.setViewportSize({ width: 390, height: 844 });
      ok(`vox wizard: an open note shows ≥ min(160, its height) at the bottom edge; ${said.join("; ")}`);
    }

    // The sensor, then its presence controls: a hover-only « i » and a dead clone are RED.
    const real = await opensOnFocusAndClick(page, BTN);
    assert.ok(real.focus && real.click, `sensor on the real « i »: focus ${real.focus}, click ${real.click}`);
    await page.evaluate((sel) => {
      const b = document.querySelector(sel)!;
      // Planted OUTSIDE the real InfoTip's root, so its own hover / focus handlers never see them.
      const host = b.closest("[data-infotip]")!.parentElement!;
      // (1) hover-only: a non-focusable span that opens on mouseenter only.
      const span = document.createElement("span");
      span.setAttribute("data-infotip-button", "planted-hover-only");
      span.setAttribute("aria-expanded", "false");
      span.textContent = "i";
      span.addEventListener("mouseenter", () => span.setAttribute("aria-expanded", "true"));
      host.appendChild(span);
      // (2) a dead clone: a real button, no handler (focus and click open nothing).
      const clone = b.cloneNode(true) as HTMLElement;
      clone.setAttribute("data-infotip-button", "planted-dead-clone");
      host.appendChild(clone);
    }, BTN);
    const hoverOnly = await opensOnFocusAndClick(page, '[data-infotip-button="planted-hover-only"]');
    assert.ok(!(hoverOnly.focus && hoverOnly.click), "presence: a planted hover-only « i » must FAIL the focus + click sensor");
    ok(`presence: a planted hover-only « i » → RED (focus ${hoverOnly.focus}, click ${hoverOnly.click})`);
    const dead = await opensOnFocusAndClick(page, '[data-infotip-button="planted-dead-clone"]');
    assert.ok(!(dead.focus && dead.click), "presence: a planted dead clone (focus does not open) must FAIL the sensor");
    ok(`presence: a planted « i » whose focus and click open nothing → RED (focus ${dead.focus}, click ${dead.click})`);
    await context.close();
  }
  timing("vox wizard « i »");

  // ── (h) The wizard on the kit (direction C, PR 3), at 1280 ─────────────────
  // ACCOUNTS.vox[0] (no agent: the wizard is open). The create, propose and claim are routed IN-PAGE
  // (routeWizard: a mock agent, reserved mock numbers, a 502 purchase_failed): no DB write, no provider.
  //   1. step 1: each label and its « i » (address, role) on ONE line: the label's text is one line and the
  //      « i »'s middle is within 2 px of the label's (the « i » is a 28 px target, taller than the text,
  //      so the middles are compared, not the tops). Presence: a planted rule dropping the « i » under its
  //      label (display:block, a stylesheet rule, 2 frames) is RED on the same sensor.
  //   2. every visible page-level panel (step 1's panel; step 3's list panel + summary card) has the kit
  //      card's computed radius and shadow (a probe .vx-panel outside the wizard) and that radius is
  //      --vx-radius-card; step 1's two contract code blocks are there. Presence: a planted display:none on
  //      the step's panel drops the count; a planted radius 0 on it is RED.
  //   3. step 3: when the server opened numbers for this session, five rows (LTR), « Voir d'autres
  //      numéros » swaps them (the second propose excludes the five shown), a pick + « Prendre ce numéro »
  //      sends the routed token B unchanged, and the routed purchase_failed shows ITS OWN sentence
  //      (copy.number.claim.purchase_failed, never number_taken's) with the claimed number gone from the list. Presence: a planted display:none on one row is RED
  //      on the row sensor. Under prod's switches (CONNECTOR_NUMBERS=on since 14/12) numbers are OPEN for
  //      this CUSTOMER, so the list checks RUN here; propose / claim stay routed in-page (routeWizard: the
  //      route counts each one and fulfils it, so the server's provider path is never reached: no search,
  //      no purchase, no call). If the server closed numbers (a --base-url app without "on", or a rollback
  //      to "admin"), the closed sentence is asserted instead and the list checks are reported as NOT RUN
  //      (a loud line, never a silent pass).
  {
    const { context, page } = await newSession("fr", 1280);
    const copy = voxWizardCopy("fr");
    await signInVox(page, "fr", ACCOUNTS.vox[0], VOX);
    await networkQuiet(page, "vox 1280 « Mes agents »", 500, 20_000);
    const seen = await routeWizard(page);
    await load(page, `${VOX}/fr/compte/agents/nouveau`, "vox wizard 1280");
    await page.locator('[data-agent-choice] input[value="own"]').check(); // the address and its « i » belong to one's own agent
    // 1. label + « i » on one line.
    for (const topic of ["address", "role"]) {
      const row = await labelTipRow(page, topic);
      assert.ok(row, `vox wizard 1280: the ${topic} label and its « i » in one .vx-labeltip row`);
      assert.equal(row.lines, 1, `vox wizard 1280: the ${topic} label on ONE line (${JSON.stringify(row)})`);
      assert.ok(Math.abs(row.labelMid - row.tipMid) <= 2, `vox wizard 1280: the ${topic} « i » on its label's line (middles ${row.labelMid.toFixed(1)} / ${row.tipMid.toFixed(1)})`);
      ok(`vox wizard 1280: ${topic} label + « i » on one line (middles ${row.labelMid.toFixed(1)} / ${row.tipMid.toFixed(1)}, tops ${row.labelTop.toFixed(1)} / ${row.tipTop.toFixed(1)})`);
    }
    await plantRule(page, "planted-tip-drop", ".vx-labeltip { display: block !important; } .vx-labeltip .vx-infotip { display: block !important; margin: 0 !important; }");
    const dropped = await labelTipRow(page, "address");
    assert.ok(dropped && Math.abs(dropped.labelMid - dropped.tipMid) > 2, `presence: a planted « i » under its label must be RED (${JSON.stringify(dropped)})`);
    ok(`presence: a planted « i » dropped under its label → RED (middles ${dropped.labelMid.toFixed(1)} / ${dropped.tipMid.toFixed(1)})`);
    await unplant(page, "planted-tip-drop");
    // 2. panels = the kit card.
    const kitOk = (p: { radius: string; shadow: string }, kit: { radius: string; shadow: string }) => p.radius === kit.radius && p.shadow === kit.shadow;
    const step1 = await wizardPanels(page);
    assert.equal(step1.kit.radius, step1.kit.token, `the kit card's radius is --vx-radius-card (${step1.kit.radius} vs ${step1.kit.token})`);
    assert.equal(step1.panels.length, 1, `vox wizard 1280 step 1: the step's panel (${JSON.stringify(step1.panels)})`);
    for (const p of step1.panels) assert.ok(kitOk(p, step1.kit), `vox wizard 1280: ${p.what} has the kit card's radius / shadow (${p.radius} / ${p.shadow} vs ${step1.kit.radius} / ${step1.kit.shadow})`);
    assert.equal(await page.locator("[data-wizard-contract] pre.vx-code").count(), 2, "vox wizard 1280 step 1: the two contract code blocks beside the form");
    ok(`vox wizard 1280 step 1: the panel has radius ${step1.kit.radius} + the kit card's shadow; the two contract code blocks are there`);
    // The two contract samples WRAP in the narrow aside: no line runs past the block's edge (VP's eye on
    // the captures: a scrolling two-line sample read as cut off). Presence: the kit's own rule back
    // (white-space: pre) by a planted stylesheet → the overflow is seen.
    const codeOverflow = () =>
      page.locator("[data-wizard-contract] pre.vx-code").evaluateAll((els) => els.map((e) => e.scrollWidth - e.clientWidth));
    const over = await codeOverflow();
    assert.ok(over.every((d) => d <= 1), `vox wizard 1280 step 1: the contract samples wrap (overflow px ${JSON.stringify(over)})`);
    const plant = await page.addStyleTag({ content: ".vx-wizard__aside .vx-code { white-space: pre !important; overflow-wrap: normal !important; }" });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
    const planted = await codeOverflow();
    assert.ok(planted.some((d) => d > 1), `presence: unwrapped samples overflow (${JSON.stringify(planted)}): the sensor sees a cut line`);
    await plant.evaluate((el) => (el as Element).remove());
    ok(`vox wizard 1280 step 1: the contract samples wrap (overflow ${JSON.stringify(over)}; planted unwrapped → ${JSON.stringify(planted)})`);
    await plantRule(page, "planted-panel-gone", ".vx-wizard .vx-panel { display: none !important; }");
    assert.equal((await wizardPanels(page)).panels.length, 0, "presence: a planted display:none on the panel drops the panel count");
    await unplant(page, "planted-panel-gone");
    await plantRule(page, "planted-panel-square", ".vx-wizard .vx-panel { border-radius: 0 !important; }");
    const squared = await wizardPanels(page);
    assert.ok(squared.panels.some((p) => !kitOk(p, squared.kit)), "presence: a planted square panel must be RED");
    await unplant(page, "planted-panel-square");
    ok("presence: a hidden panel drops the count; a planted square panel → RED");
    // 4. ONE stepper width on every step (VP 14/12: the markers never move sideways) and step 2's hierarchy.
    const edges1 = await stepperEdges(page);
    await wizardTo(page, "test", "vox wizard 1280");
    const edges2 = await stepperEdges(page);
    const same = (a: { left: number; right: number }, b: { left: number; right: number }) => Math.abs(a.left - b.left) <= 1 && Math.abs(a.right - b.right) <= 1;
    assert.ok(same(edges1, edges2), `vox wizard 1280: the stepper's edges on step 2 = step 1's (${JSON.stringify(edges1)} / ${JSON.stringify(edges2)})`);
    // Presence: a planted narrower step-2 wizard (the old rule's effect) moves the edges → RED.
    // 40rem: narrower than the wizard in every layout (the app shell's content column already makes it 56rem wide).
    await plantRule(page, "planted-step2-narrow", '.vx-editor.vx-wizard[data-step="test"] { max-width: 40rem !important; }');
    const narrowed = await stepperEdges(page);
    assert.ok(!same(edges1, narrowed), `presence: a planted narrower step 2 must move the stepper (${JSON.stringify(edges1)} / ${JSON.stringify(narrowed)})`);
    await unplant(page, "planted-step2-narrow");
    ok(`vox wizard 1280 step 2: stepper edges ${edges2.left.toFixed(1)}–${edges2.right.toFixed(1)} = step 1's; presence: a planted narrower step 2 → ${narrowed.left.toFixed(1)}–${narrowed.right.toFixed(1)} RED`);
    const before = await testStepPrimaries(page);
    assert.deepEqual(before, { run: true, next: false }, "vox wizard 1280 step 2 before a test: « Tester » primary, « Continuer vers le numéro » not");
    await page.locator("[data-run-test]").click();
    await waitUntil("vox wizard 1280: the routed test passes", () => page.locator('[data-test="ok"]').count().then((n) => n === 1));
    assert.equal(seen.tests, 1, "the test POST was routed (never a real agent)");
    const after = await testStepPrimaries(page);
    assert.deepEqual(after, { run: false, next: true }, "vox wizard 1280 step 2 after a routed pass: « Continuer vers le numéro » primary, « Tester » not");
    ok("vox wizard 1280 step 2: « Tester » primary before a test; after a routed pass « Continuer vers le numéro » primary");
    // 3. the number step.
    await page.locator('[data-next="test"]').click();
    await waitUntil("vox wizard 1280: step 3", () => page.locator('.vx-wizard[data-step="number"]').count().then((n) => n === 1));
    const edges3 = await stepperEdges(page);
    assert.ok(same(edges1, edges3), `vox wizard 1280: the stepper's edges on step 3 = step 1's (${JSON.stringify(edges1)} / ${JSON.stringify(edges3)})`);
    ok(`vox wizard 1280 step 3: stepper edges ${edges3.left.toFixed(1)}–${edges3.right.toFixed(1)} = steps 1 and 2's`);
    const step3 = await wizardPanels(page);
    for (const p of step3.panels) assert.ok(kitOk(p, step3.kit), `vox wizard 1280 step 3: ${p.what} has the kit card's radius / shadow`);
    if ((await page.locator('[data-numbers="off"]').count()) === 1) {
      const line = (await page.locator('[data-numbers="off"]').innerText()).trim();
      assert.equal(line, copy.number.off, "numbers closed: the closed sentence");
      assert.equal(await page.locator("[data-number-row], [data-another], [data-claim]").count(), 0, "numbers closed: no list, no control");
      assert.equal(seen.proposals.length, 0, "numbers closed: no propose request");
      ok("vox wizard 1280 step 3: numbers closed for this session → the closed sentence, no list, no request");
      console.log("NOT RUN: (h) 3 the number list (5 rows, « Voir d'autres », token, purchase_failed): numbers are closed for this CUSTOMER session (this server's CONNECTOR_NUMBERS is not prod's \"on\": a --base-url app, or a rollback to \"admin\"); they run in the opt-in pass `npm run test:browser -- --numbers-dry` (CONNECTOR_NUMBERS=dry, outside the ceiling)");
    } else {
      await numberListChecks(page, seen, copy, "vox wizard 1280");
    }
    await context.close();
  }
  timing("vox wizard on the kit (1280)");

  // ── (h') the wizard's captures: ONLY with --captures (never in a ceiling run) ─────
  // fr + en × 390 + 1280: step 1 (top, then the contract code blocks), step 2, step 3 (the list, or the closed
  // sentence), and, when the list is there, the purchase_failed state. The writes routed as in (h).
  if (process.env.BROWSER_CAPTURES_DIR) {
    for (const l of ["fr", "en"] as Locale[])
      for (const w of [390, 1280] as Width[]) {
        const { context, page } = await newSession(l, w);
        await signInVox(page, l, ACCOUNTS.vox[0], VOX);
        await networkQuiet(page, `vox ${l} ${w} « Mes agents »`, 500, 20_000);
        await routeWizard(page);
        await load(page, `${VOX}/${l}/compte/agents/nouveau`, `vox wizard ${l} ${w}`);
        await captureForReview(page, `vp${w}-${l}-vox-wizard-step1`, { fullPage: true });
        await page.evaluate(() => document.querySelector("[data-wizard-contract]")?.scrollIntoView({ block: "center", behavior: "instant" }));
        await captureForReview(page, `vp${w}-${l}-vox-wizard-step1-contract`);
        await wizardTo(page, "test", `vox wizard ${l} ${w}`);
        await captureForReview(page, `vp${w}-${l}-vox-wizard-step2`, { fullPage: true });
        // VP 14/12: step 2 after a (routed) successful test: « Continuer vers le numéro » now the primary.
        await page.locator("[data-run-test]").click();
        await waitUntil(`vox wizard ${l} ${w}: the routed test passes`, () => page.locator('[data-test="ok"]').count().then((n) => n === 1));
        await captureForReview(page, `vp${w}-${l}-vox-wizard-step2-tested`, { fullPage: true });
        await page.locator('[data-next="test"]').click();
        await waitUntil(`vox wizard ${l} ${w}: step 3`, () => page.locator('.vx-wizard[data-step="number"]').count().then((n) => n === 1));
        await networkQuiet(page, `vox wizard ${l} ${w} step 3`, 500, 20_000);
        await captureForReview(page, `vp${w}-${l}-vox-wizard-step3`, { fullPage: true });
        if ((await page.locator("[data-number-row]").count()) > 0) {
          await page.locator("[data-number-row] input[type=\"radio\"]").nth(1).check();
          await page.locator("[data-claim]").click();
          await waitUntil(`vox wizard ${l} ${w}: purchase_failed`, () => page.locator('[data-claim-error="purchase_failed"]').count().then((n) => n === 1));
          await captureForReview(page, `vp${w}-${l}-vox-wizard-step3-purchase-failed`, { fullPage: true });
        } else console.log(`captures ${l} ${w}: numbers closed for this session: the step-3 capture shows the closed sentence; no list / purchase_failed capture`);
        await context.close();
      }
    ok("captures: the wizard on the kit × fr + en × 390 + 1280 (step 1 + its contract code blocks, step 2, step 3; the purchase_failed state when the list is open)");
    timing("vox wizard captures");
  }

  // ── (f') VP's review captures of task A: ONLY with --captures (never in a ceiling run) ─────
  // fr + en × 390 + 1280: the wizard with the address note OPEN (ACCOUNTS.vox[0], no agent: the
  // wizard is open), the agent editor (ACCOUNTS.vox[1], the seed's ONE mock agent: a second session,
  // since a trial account holding an agent gets the limit page instead of the wizard), /aide/demarrer.
  // Captures only: no assertion beyond "the page loaded".
  if (process.env.BROWSER_CAPTURES_DIR) {
    for (const l of ["fr", "en"] as Locale[])
      for (const w of [390, 1280] as Width[]) {
        const { context, page } = await newSession(l, w);
        await signInVox(page, l, ACCOUNTS.vox[0], VOX);
        await networkQuiet(page, `vox ${l} ${w} « Mes agents »`, 500, 20_000);
        await load(page, `${VOX}/${l}/compte/agents/nouveau`, `vox wizard ${l} ${w}`);
        await captureForReview(page, `vp${w}-${l}-vox-wizard-demo-choice`);
        await page.locator('[data-agent-choice] input[value="own"]').check();
        await page.locator('[data-infotip-button="address"]').click();
        await captureForReview(page, `vp${w}-${l}-vox-wizard-address-note`);
        // VP: the focus ring over the NEW pill shadows. Keyboard focus (Shift+Tab, Tab) so :focus-visible holds.
        await page.keyboard.press("Escape");
        await focusByKeyboard(page, page.locator(".vx-btn--primary[data-next=\"details\"]"), `vox wizard ${l} ${w}: the primary pill`);
        await captureForReview(page, `vp${w}-${l}-vox-focus-primary-pill`);
        await load(page, `${VOX}/${l}/aide/demarrer`, `vox /aide/demarrer ${l} ${w}`);
        await captureForReview(page, `vp${w}-${l}-vox-demarrer`, { fullPage: true }); // the whole page: both paths + « Le test échoue ? »
        await context.close();
        // The editor: the second vox account's seeded agent (its card's own link, never the wizard's).
        // For the task C marker, its address is pointed at the SAMPLE agent at run time (from the constant,
        // as a psql variable: no product URL typed in the fixtures), and put back after the captures.
        const setSeededAgentUrl = (url: string) =>
          psql("update connectors set url = :'url' where user_id = (select id from users where email = :'email');", { url, email: accountEmail(ACCOUNTS.vox[1]) });
        setSeededAgentUrl(SAMPLE_AGENT_URL);
        const ed = await newSession(l, w);
        await signInVox(ed.page, l, ACCOUNTS.vox[1], VOX);
        await networkQuiet(ed.page, `vox ${l} ${w} « Mes agents » (the seeded agent)`, 500, 20_000);
        const firstAgent = await ed.page.evaluate(() => {
          const a = [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/compte/agents/"]')].find((e) => /\/compte\/agents\/[^/?#]+$/.test(e.getAttribute("href") ?? "") && !/\/nouveau$/.test(e.getAttribute("href") ?? ""));
          return a?.getAttribute("href") ?? null;
        });
        assert.ok(firstAgent, `captures ${l} ${w}: the seeded vox account lists its mock agent (fixtures/seed.sql browser-29)`);
        await load(ed.page, `${VOX}${firstAgent}`, `vox editor ${l} ${w}`);
        await captureForReview(ed.page, `vp${w}-${l}-vox-editor`);
        // Task C: the editor's « Agent de démo » marker (the agent now points at the sample).
        await ed.page.evaluate(() => document.querySelector("[data-sample-agent-marker]")?.scrollIntoView({ block: "center", behavior: "instant" }));
        assert.equal(await ed.page.locator("[data-sample-agent-marker]").count(), 1, `captures ${l} ${w}: the editor's sample-agent marker (browser-29's agent pointed at SAMPLE_AGENT_URL)`);
        await captureForReview(ed.page, `vp${w}-${l}-vox-editor-sample-marker`);
        await focusByKeyboard(ed.page, ed.page.getByRole("button", { name: /^(Générer un secret|Generate a secret)$/ }).first(), `vox editor ${l} ${w}: « Générer un secret »`);
        await captureForReview(ed.page, `vp${w}-${l}-vox-focus-secondary-pill`);
        // B (Jonathan 15/12): an agent with the customer's OWN address still offers « Utiliser l'agent de démo »
        // under the field, always visible (it fills the field only; nothing saved until Save).
        setSeededAgentUrl("https://agent.example.com/vox");
        await load(ed.page, `${VOX}${firstAgent}`, `vox editor ${l} ${w} (own address)`);
        await ed.page.evaluate(() => document.querySelector("[data-sample-agent-offer]")?.scrollIntoView({ block: "center", behavior: "instant" }));
        assert.equal(await ed.page.locator("[data-sample-agent-offer] [data-sample-agent-use]").count(), 1, `captures ${l} ${w}: the editor with its own address offers the sample agent`);
        await captureForReview(ed.page, `vp${w}-${l}-vox-editor-own-address-sample-action`);
        await ed.context.close();
      }
    ok("captures: task A's review set (wizard note open, editor, /aide/demarrer) + the focus ring on the primary and secondary pills × fr + en × 390 + 1280");
    timing("task A review captures");
  }

  /**
   * #794 (lend-voice stopgap): in the agent role « voice » the voice module hides the cards, the pace and the
   * engine row. A block that DRIVES those controls puts the account's live agents in « lead » for its run: the
   * roles are read first (exactly, per connector), « lead » is set and asserted, and restore() writes each one back
   * (nullif, never a CASE) and checks the rows are byte-for-byte what was read. The shared seed is not changed.
   */
  const agentRolesLead = (email: string, what: string): { restore: () => void } => {
    const NULL_ROLE = "<<NULL>>";
    const read = () => psql("select id::text || E'\\t' || coalesce(mode, :'n') from connectors where user_id = (select id from users where email = :'email') and deleted_at is null order by id;", { email, n: NULL_ROLE });
    const before = read();
    const rows = before.split("\n").filter(Boolean).map((line) => line.split("\t") as [string, string]);
    assert.ok(rows.length > 0, `${what}: the account has an agent to put in « lead »`);
    const restore = () => {
      for (const [id, mode] of rows) psql("update connectors set mode = nullif(:'m', :'n') where id = :'id';", { id, m: mode, n: NULL_ROLE });
      assert.equal(read(), before, `${what}: the agents' roles restored exactly`);
    };
    try {
      psql("update connectors set mode = 'lead' where user_id = (select id from users where email = :'email') and deleted_at is null;", { email });
      assert.deepEqual(read().split("\n").filter(Boolean).map((line) => line.split("\t")[1]), rows.map(() => "lead"), `${what}: the agent is in « lead » (the voice controls show)`);
    } catch (e) {
      restore();
      throw e;
    }
    return { restore };
  };

  // ── issue #670, ONLY with --captures: the « Moteur vocal » selects, FR × 390 + 1280. Read-only: page
  // loads and a disclosure click, no write.
  //   vox-engine-select-tenant  the CONTROL: browser-29 (ACCOUNTS.vox[1], a customer) on its own vox
  //           agent page: the voice module's engine row (data-voice-row="engine", its select[data-voice-engine]),
  //           price-free (no price, no line); « Comme le compte » first, then the owner's options; no supplier word
  //           in « Voix et style » outside that select and the engine status lines (the bundle guard's two places).
  //   reception-engine-select-admin  the RECEPTION select (prices on admin places only): the seeded
  //           admin (browser-23, ACCOUNTS.admin) on
  //           /admin/users/<browser-29's id>/my-agent?tile=voice, « Réglages développeur » → the
  //           « Moteur vocal » select (the described admin fields, each option « name — its cost » + the line).
  // Each select is shown as a list (size = its option count): a DOM attribute only, no change event.
  // #794 (lend-voice stopgap): the seed puts browser-29's agent in the « voice » role, where the module hides the
  // engine row; this block's PURPOSE is that row, so its agent is in « lead » for the block (asserted), the role
  // read before and put back in the finally (checked).
  if (process.env.BROWSER_CAPTURES_DIR) {
    const shot = async (root: Locator, select: Locator, name: string): Promise<void> => {
      await select.evaluate((el) => {
        const sel = el as HTMLSelectElement;
        sel.size = sel.options.length;
      });
      await root.scrollIntoViewIfNeeded();
      await root.screenshot({ path: path.join(process.env.BROWSER_CAPTURES_DIR!, `${process.env.BROWSER_SUITE ?? "public-landing"}-${name}.png`) });
    };
    /** A vox customer on its OWN agent page, the vox engine select open (the price-free control). */
    const voxEngineSelect = async (account: number, w: Width, name: string): Promise<void> => {
      const t = await newSession("fr", w);
      try {
        await signInVox(t.page, "fr", account, VOX);
        await networkQuiet(t.page, `vox fr ${w} « Mes agents » (#670 ${name})`, 500, 20_000);
        const href = await t.page.evaluate(() => {
          const a = [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/compte/agents/"]')].find((e) => /\/compte\/agents\/[^/?#]+$/.test(e.getAttribute("href") ?? "") && !/\/nouveau$/.test(e.getAttribute("href") ?? ""));
          return a?.getAttribute("href") ?? null;
        });
        if (!href) throw new Error("no agent listed");
        await load(t.page, `${VOX}${href}`, `vox agent page fr ${w} (#670 ${name})`);
        const root = t.page.locator('[data-voice-style] [data-voice-row="engine"]').first();
        await root.waitFor({ timeout: 15_000 });
        const select = root.locator("select[data-voice-engine]");
        const auto = (JSON.parse(readFileSync(path.join(__dirname, "..", "..", "..", "messages", "vox", "fr.json"), "utf8")) as { Vox: { account: { engineSelect: { auto: string } } } }).Vox.account.engineSelect.auto;
        const facts = await t.page.evaluate(() => {
          const block = document.querySelector<HTMLElement>("[data-voice-style]")!;
          const sel = block.querySelector<HTMLSelectElement>('[data-voice-row="engine"] select[data-voice-engine]')!;
          const options = [...sel.options].map((o) => ({ value: o.value, text: o.text.trim() }));
          // The block's text with the select and the engine status lines cut out (the only places a supplier name renders).
          const copy = block.cloneNode(true) as HTMLElement;
          copy.querySelectorAll("select[data-voice-engine], [data-voice-engine-status]").forEach((n) => n.remove());
          return { options, outside: (copy.textContent ?? "").replace(/\s+/g, " "), row: (sel.closest('[data-voice-row="engine"]')?.textContent ?? "").replace(/\s+/g, " ") };
        });
        assert.ok(facts.options.length >= 2, `${name}: the owner's options (${JSON.stringify(facts.options)})`);
        assert.deepEqual(facts.options[0], { value: "auto", text: auto }, `${name}: « ${auto} » first (the default)`);
        assert.ok(facts.outside.length > 0, `${name}: sensor: the block's text was read`);
        assert.doesNotMatch(facts.outside, /\b(?:OpenAI|Gemini|Grok|xAI)\b/i, `${name}: a supplier word outside the select`);
        assert.doesNotMatch(facts.row + " " + facts.options.map((o) => o.text).join(" | "), /\$|US\s*\/\s*min|\/ ?min\b/, `${name}: price-free (no price on the row or its options)`);
        console.log(`#670 ${name}: ${facts.options.map((o) => o.text).join(" | ")}`);
        await shot(root, select, name);
      } catch (e) {
        // A broken FACT is red, never a « capture missing » line.
        if (e instanceof Error && e.name === "AssertionError") throw e;
        console.log(`capture missing: ${name}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      } finally {
        await t.context.close();
      }
    };
    let tenantId = "";
    try {
      tenantId = psql("select id from users where email = :'email';", { email: accountEmail(ACCOUNTS.vox[1]) }).trim();
    } catch (e) {
      console.log(`capture missing: reception-engine-select-admin: browser-29's id: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
    const roles = agentRolesLead(accountEmail(ACCOUNTS.vox[1]), "#670");
    try {
    for (const w of [390, 1280] as Width[]) {
      await voxEngineSelect(ACCOUNTS.vox[1], w, `vp${w}-fr-vox-engine-select-tenant`);
      // The reception select: browser-23 on the admin view of browser-29's account.
      if (!tenantId) continue;
      const a = await newSession("fr", w);
      try {
        await signIn(a.page, "fr", ACCOUNTS.admin[0]);
        await a.page.goto(`${BASE()}/admin/users/${tenantId}/my-agent?tile=voice`);
        await a.page.locator('[data-tile-panel="voice"]').waitFor({ timeout: 15_000 });
        await networkQuiet(a.page, `admin fr ${w} browser-29 ?tile=voice (#670)`, 500, 20_000);
        const dev = a.page.getByRole("button", { name: "Réglages développeur", exact: true }).first();
        if ((await dev.getAttribute("aria-expanded")) !== "true") await dev.click();
        const select = a.page.locator("select").filter({ has: a.page.locator('option[value="openai-default"]') }).first();
        await select.waitFor({ timeout: 15_000 });
        await networkQuiet(a.page, `admin fr ${w} the catalogue costs (#670)`, 500, 20_000);
        await shot(select.locator("../.."), select, `vp${w}-fr-reception-engine-select-admin`);
      } catch (e) {
        console.log(`capture missing: vp${w}-fr-reception-engine-select-admin: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      } finally {
        await a.context.close();
      }
    }
    } finally {
      roles.restore();
    }
    timing("#670 engine select captures (tenant / admin)");
  }

  // ── (f'') the agent page on the kit (PR 4): ONLY with --captures (never in a ceiling run) ─────
  // fr + en × 390 + 1280: the whole agent page (the seeded mock agent of ACCOUNTS.vox[1]), the « fixe » tag
  // close-up (the holding line's row in view), and the read-only note when this session shows one.
  // Captures only: no assertion beyond "the page loaded" and the tag being there.
  if (process.env.BROWSER_CAPTURES_DIR) {
    for (const l of ["fr", "en"] as Locale[])
      for (const w of [390, 1280] as Width[]) {
        const { context, page } = await newSession(l, w);
        await signInVox(page, l, ACCOUNTS.vox[1], VOX);
        await networkQuiet(page, `vox ${l} ${w} « Mes agents » (the seeded agent)`, 500, 20_000);
        const href = await page.evaluate(() => {
          const a = [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/compte/agents/"]')].find((e) => /\/compte\/agents\/[^/?#]+$/.test(e.getAttribute("href") ?? "") && !/\/nouveau$/.test(e.getAttribute("href") ?? ""));
          return a?.getAttribute("href") ?? null;
        });
        assert.ok(href, `captures ${l} ${w}: the seeded vox account lists its mock agent`);
        await load(page, `${VOX}${href}`, `vox agent page ${l} ${w}`);
        await page.mouse.move(0, 0);
        await captureForReview(page, `vp${w}-${l}-vox-agent-page`, { fullPage: true });
        assert.equal(await page.locator("[data-fixed-tag]").count(), 0, `captures ${l} ${w}: no « fixe » row on the agent page`);
        if ((await page.locator("[data-readonly]").count()) > 0) {
          await page.evaluate(() => document.querySelector("[data-readonly]")?.scrollIntoView({ block: "center", behavior: "instant" }));
          await captureForReview(page, `vp${w}-${l}-vox-agent-readonly-note`);
        } else console.log(`captures ${l} ${w}: this session can write: no read-only note on the agent page to capture`);
        // PR 4b (VP 14/12): the ultramarine header in each state, the mic (idle), the calls card with and
        // without a number, the voice list with names. The state is the SERVER's (it renders the page), so each
        // one is set on browser-29's seeded agent through psql and the page reloaded; the number is a
        // phone_numbers row in the reserved +33 1 99 00 range; the secret is generated by the app's own
        // « Générer un secret » click (never typed). Everything is put back in the finally (the seed's own
        // state: enabled, no number, no secret, never tested), as (f') puts its address back.
        const email = accountEmail(ACCOUNTS.vox[1]);
        const agentSql = (set: string, vars: Record<string, string> = {}) =>
          psql(`update connectors set ${set} where user_id = (select id from users where email = :'email') and deleted_at is null;`, { email, ...vars });
        const reloadAgent = async (what: string) => {
          await load(page, `${VOX}${href}`, `vox agent page ${l} ${w} (${what})`);
          await page.mouse.move(0, 0);
        };
        const head = async (state: string) => {
          assert.equal(await page.locator("[data-agent-head]").count(), 1, `captures ${l} ${w}: the header (${state})`);
          await page.evaluate(() => window.scrollTo(0, 0));
          await captureForReview(page, `vp${w}-${l}-vox-agent-head-${state}`);
        };
        const near = async (sel: string, name: string) => {
          await page.evaluate((q) => document.querySelector(q)?.scrollIntoView({ block: "center", behavior: "instant" }), sel);
          await captureForReview(page, `vp${w}-${l}-${name}`);
        };
        try {
          // setup_incomplete, as seeded (no number, no secret); the calls card without a number; the voice list.
          await reloadAgent("as seeded");
          await head("setup");
          await near("[data-agent-calls]", "vox-agent-calls-no-number");
          if ((await page.locator("[data-voice-style] [data-voice-cards]").count()) > 0) await near("[data-voice-style] [data-voice-cards]", "vox-agent-voices");
          else console.log(`captures ${l} ${w}: no « Voix et style » list on this agent: the voice names are not captured here`);
          // off.
          agentSql("enabled = false");
          await reloadAgent("off");
          await head("off");
          agentSql("enabled = true");
          // A number (reserved range) and a secret (the app's own click): the agent can serve.
          psql(
            "insert into phone_numbers (user_id, phone_number, country_code) select id, :'num', 'FR' from users where email = :'email' on conflict (phone_number) do nothing;",
            { email, num: "+33199000929" },
          );
          agentSql("phone_number_id = (select id from phone_numbers where phone_number = :'num')", { num: "+33199000929" });
          await reloadAgent("with a number");
          await page.getByRole("button", { name: /^(Générer un secret|Generate a secret)$/ }).first().click();
          await networkQuiet(page, `vox agent page ${l} ${w}: the secret generated`, 500, 20_000);
          // online, no signal yet (never tested, no call): a still dot + « Pas encore testé » + « Lancer le test »; the calls card with a number; the mic (idle).
          agentSql("last_test_at = null, last_test_ok = null");
          await reloadAgent("online, no signal yet");
          await head("online-untested");
          // MEASURED (Albert 14/12; captures runs only, not the default / ceiling run): the header number
          // never wraps or overflows: its box is ONE line (height <= 1.5 × its line-height) and nothing is
          // clipped (scrollWidth <= clientWidth). Presence: white-space:normal + a narrow column planted by a
          // stylesheet rule (2 frames) → the same sensor sees two lines.
          const numberBox = () =>
            page.locator(".vx-agent-head__number").first().evaluate((el) => {
              const cs = getComputedStyle(el);
              const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
              return { h: el.getBoundingClientRect().height, lh, sw: el.scrollWidth, cw: el.clientWidth };
            });
          const nb = await numberBox();
          assert.ok(nb.h <= nb.lh * 1.5 && nb.sw <= nb.cw + 1, `vox agent ${l} ${w}: the header number is one line, not clipped (${JSON.stringify(nb)})`);
          const plantNum = await page.addStyleTag({ content: ".vx-agent-head__number { white-space: normal !important; max-width: 6ch !important; }" });
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
          const planted = await numberBox();
          assert.ok(planted.h > planted.lh * 1.5, `presence: a wrapped number is seen (${JSON.stringify(planted)})`);
          await plantNum.evaluate((el) => (el as Element).remove());
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
          ok(`vox agent ${l} ${w}: the header number on one line (h ${nb.h.toFixed(1)} / lh ${nb.lh.toFixed(1)}, sw ${nb.sw} ≤ cw ${nb.cw}); planted wrap → h ${planted.h.toFixed(1)}`);
          await near("[data-agent-calls]", "vox-agent-calls-number");
          if ((await page.locator("[data-agent-mic]").count()) > 0) await near("[data-agent-mic]", "vox-agent-head-mic-idle");
          else console.log(`captures ${l} ${w}: no mic in the header (VOX_MIC_TEST is not on for this app)`);
          // Mic LIVE: not captured. No browser-reachable mock transport exists (mic-transport-mock is unit-only),
          // and a production hook only for a capture is not added; a live session would be a real one.
          // online + a success (a passed test): the pulsing dot, « Dernier test réussi » with its check.
          agentSql("last_test_at = now(), last_test_ok = true");
          await reloadAgent("online, a passed test");
          await head("online");
          // VP 14/12: the mic's « i » OPEN (the relay line + the record line), on ultramarine.
          if ((await page.locator('[data-infotip-button="mic"]').count()) > 0) {
            await page.locator('[data-infotip-button="mic"]').click();
            await page.locator('[data-infotip-note="mic"]').waitFor({ state: "visible", timeout: 5_000 });
            await captureForReview(page, `vp${w}-${l}-vox-agent-head-mic-tip-open`);
            await page.keyboard.press("Escape");
          } else console.log(`captures ${l} ${w}: no mic « i » (VOX_MIC_TEST is not on for this app)`);
          await near("[data-agent-test]", "vox-agent-last-test-passed");
          // unreachable (the last test failed).
          agentSql("last_test_at = now(), last_test_ok = false");
          await reloadAgent("unreachable");
          await head("unreachable");
        } finally {
          agentSql("enabled = true, phone_number_id = null, secret = null, last_test_at = null, last_test_ok = null");
          psql("delete from phone_numbers where phone_number = :'num' and user_id = (select id from users where email = :'email');", { email, num: "+33199000929" });
        }
        await context.close();
      }
    ok("captures: the agent page on the kit × fr + en × 390 + 1280 (whole page, the « fixe » tag close-up, the read-only note when shown; PR 4b: the header off / setup / online-untested / online / unreachable, the mic idle, the calls card with and without a number, the voice list, the passed last test)");
    timing("vox agent page captures");
  }

  // ── (f'''') #666: the vox stored voice survives a save that does not touch it (--captures only, writes) ──
  // VP 14/12: fr × 390 + 1280 on ACCOUNTS.vox[1]'s seeded agent (it follows the ACCOUNT's voice:
  // connectors.voice_config NULL). The account's stored voice is set to a NON-default one
  // (coral = « Dana ») → « Voix et style » shows THAT voice selected → a save that does not touch
  // the voice (one speed stop) → the agent's first own voice names the SAME stored voice (never the
  // default) → a reload still shows it. Then an OLD / UNKNOWN stored value: the page opens, and a save
  // never writes the default. The page gets the voice by SLUG from SERVER-built props (render.tsx:
  // toBrowserView / voxVoiceChoiceView); no client module maps a stored name. Put back in the finally.
  // #794 (lend-voice stopgap): the seed's « voice » role hides the cards and the pace this block drives; its PURPOSE
  // is those controls, so the agent is in « lead » for the block (asserted), its role put back in the finally (checked).
  if (process.env.BROWSER_CAPTURES_DIR) {
    const email = accountEmail(ACCOUNTS.vox[1]);
    const roles = agentRolesLead(email, "#666 vox");
    // EXACTLY what is there now, read before any change (no assumed seed state): the account's
    // voice column and every live connector's voice_config, NULL kept as NULL (a sentinel).
    const NULL_MARK = "<<NULL>>";
    const accountVoiceBefore = psql("select coalesce(voice, :'n') from agent_configs where user_id = (select id from users where email = :'email');", { email, n: NULL_MARK });
    const providerBefore = psql("select coalesce(realtime_provider, :'n') from agent_configs where user_id = (select id from users where email = :'email');", { email, n: NULL_MARK });
    const connectorsBefore = psql("select id::text || E'\\t' || coalesce(voice_config::text, :'n') from connectors where user_id = (select id from users where email = :'email') and deleted_at is null order by id;", { email, n: NULL_MARK })
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("\t") as [string, string]);
    // The agent's FULL stored voice (voice_config), NULL kept as NULL.
    const agentVoice = () => psql("select coalesce(voice_config::text, :'n') from connectors where user_id = (select id from users where email = :'email') and deleted_at is null;", { email, n: NULL_MARK });
    const reset = (voice: string) => {
      psql("update agent_configs set voice = :'v' where user_id = (select id from users where email = :'email');", { email, v: voice });
      psql("update connectors set voice_config = null where user_id = (select id from users where email = :'email') and deleted_at is null;", { email });
    };
    try {
      for (const w of [390, 1280] as Width[]) {
        reset("coral");
        const { context, page } = await newSession("fr", w);
        await signInVox(page, "fr", ACCOUNTS.vox[1], VOX);
        await networkQuiet(page, `#666 vox ${w} « Mes agents »`, 500, 20_000);
        const href = await page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/compte/agents/"]')].map((a) => a.getAttribute("href") ?? "").find((h) => /\/compte\/agents\/[^/?#]+$/.test(h) && !/\/nouveau$/.test(h)) ?? null);
        assert.ok(href, `#666 vox ${w}: the seeded agent`);
        // « Voix et style » is the voice module (components/voice-module-adapters/VoxVoiceSection.tsx): the voice is a
        // card [role=radio][data-voice-id=<slug>] with aria-checked; the agent editor's ONE save bar saves it.
        const block = page.locator("[data-voice-style]");
        const picked = (slug: string) => block.locator(`[role="radio"][data-voice-id="${slug}"][aria-checked="true"]`);
        const saveBtn = () => page.locator("[data-save-bar] [data-save-all]");
        /**
         * A save that does not touch the voice: one style stop, when the engine shows one (« Rythme de parole »'s
         * slider one notch by the keyboard, else one fine-scale stop in « Plus de réglages »); then the bar's
         * « Enregistrer » ONLY when it is enabled (no change → disabled: asserted, and nothing saved). true = saved.
         */
        const saveWithoutVoice = async (what: string): Promise<boolean> => {
          const pace = block.locator('[data-vm-pace] input[type="range"]');
          if ((await pace.count()) > 0) {
            const v0 = Number(await pace.first().inputValue());
            await pace.first().focus();
            await page.keyboard.press(v0 < 4 ? "ArrowRight" : "ArrowLeft");
            assert.notEqual(Number(await pace.first().inputValue()), v0, `${what}: the speed moved one notch`);
          } else if ((await block.locator('[data-vm-scale] [role="radio"][aria-checked="false"]').count()) > 0) {
            const more = block.locator('[data-vm-disclosure="more"] button[aria-expanded]').first();
            if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
            await block.locator('[data-vm-scale] [role="radio"][aria-checked="false"]').first().click();
          }
          // The save bar re-renders AFTER the edit: wait (bounded) for it to enable instead of reading it at once
          // (16/12: a 1280 run read it before React's update → a false « nothing to save »). Still disabled after the
          // wait = truly nothing to save (the gemini / xai « no tenant control » path).
          const btn = await saveBtn().elementHandle({ timeout: 2000 });
          const enabled = btn
            ? await page.waitForFunction((el) => !(el as HTMLButtonElement).disabled, btn, { timeout: 2000 }).then(() => true, () => false)
            : false;
          if (!enabled) {
            assert.ok(await saveBtn().isDisabled(), `${what}: nothing to save → the button stays disabled`);
            return false;
          }
          await saveBtn().click();
          await until(`${what}: saved`, block.locator('[data-voice-status="saved"]').waitFor());
          return true;
        };
        await load(page, `${VOX}${href}`, `#666 vox ${w} agent page`);
        assert.equal(await block.count(), 1, `#666 vox ${w}: « Voix et style » is on the page`);
        await until(`#666 vox ${w}: the stored voice « dana » selected`, picked("dana").waitFor({ state: "attached" }));
        await block.locator("[data-voice-cards]").scrollIntoViewIfNeeded();
        await captureForReview(page, `vp${w}-fr-666-vox-picker`);
        // A save that does not touch the voice: one speed stop (the agent's FIRST own voice = the account's + the edit,
        // exactly as main stores it: scripts/voice-save-differential.mjs « vox openai | own voice NULL | a style edit only »).
        const before = agentVoice();
        assert.ok(await saveWithoutVoice(`#666 vox ${w}`), `#666 vox ${w}: OpenAI shows a speed stop to save`);
        const own = agentVoice();
        assert.equal((JSON.parse(own) as { voiceId: string }).voiceId, "coral", `#666 vox ${w}: the agent's first own voice names the stored voice, never the default (${own})`);
        await load(page, `${VOX}${href}`, `#666 vox ${w} reload`);
        await until(`#666 vox ${w}: after the reload, still « dana »`, picked("dana").waitFor({ state: "attached" }));
        ok(`#666 vox fr ${w}: « dana » selected → a save without the voice → reload still « dana »; before ${before} → after ${own}`);
        // The same on a GEMINI and an xAI account (VP): the stored « coral » is SPOKEN there as that engine's voice;
        // the picker selects THAT slug (never the OpenAI block's), a save without the voice keeps « coral ».
        for (const engine of ["gemini", "xai"] as const) {
          psql("update agent_configs set realtime_provider = :'p' where user_id = (select id from users where email = :'email');", { email, p: engine });
          reset("coral");
          const want = voiceSlug(catalogueIdFor(engine, effectiveEngineVoiceName({ ...DEFAULT_VOICE, voiceId: "coral" }, engine))!);
          assert.notEqual(want, "dana", `#666 vox ${engine}: the spoken voice is not the OpenAI block's`);
          await load(page, `${VOX}${href}`, `#666 vox ${engine} ${w}`);
          await until(`#666 vox ${engine} ${w}: « ${want} » selected`, picked(want).waitFor({ state: "attached" }));
          const eBefore = agentVoice();
          if (await saveWithoutVoice(`#666 vox ${engine} ${w}`)) {
            const eAfter = agentVoice();
            assert.equal((JSON.parse(eAfter) as { voiceId: string }).voiceId, "coral", `#666 vox ${engine} ${w}: the stored voice names « coral », never the default (${eAfter})`);
            await load(page, `${VOX}${href}`, `#666 vox ${engine} ${w} reload`);
            await until(`#666 vox ${engine} ${w}: after the reload, still « ${want} »`, picked(want).waitFor({ state: "attached" }));
            ok(`#666 vox ${engine} fr ${w}: « ${want} » selected → a save without the voice → reload still « ${want} »; before ${eBefore} → after ${eAfter}`);
          } else {
            assert.equal(agentVoice(), eBefore, `#666 vox ${engine} ${w}: nothing saved, nothing written`);
            ok(`#666 vox ${engine} fr ${w}: « ${want} » selected; no tenant control on this engine: the save stays disabled, nothing written (before = after = ${eBefore})`);
          }
        }
        psql("update agent_configs set realtime_provider = nullif(:'p', :'n') where user_id = (select id from users where email = :'email');", { email, p: providerBefore, n: NULL_MARK });
        // An OLD / UNKNOWN stored value: the page opens; a save never writes the default.
        reset("retired-mock-voice");
        await load(page, `${VOX}${href}`, `#666 vox ${w} unknown voice`);
        assert.equal(await block.count(), 1, `#666 vox ${w}: the page opens with an unknown stored voice`);
        const oddBefore = agentVoice();
        const oddSaved = await saveWithoutVoice(`#666 vox ${w} unknown voice`);
        const odd = agentVoice();
        if (oddSaved) assert.equal((JSON.parse(odd) as { voiceId: string }).voiceId, "retired-mock-voice", `#666 vox ${w}: an unknown stored voice is never rewritten to the default (${odd})`);
        else assert.equal(odd, oddBefore, `#666 vox ${w}: the save stays disabled, nothing written`);
        ok(`#666 vox fr ${w}: an unknown stored voice opens; ${oddSaved ? "saved" : "the save stays disabled"}; before ${oddBefore} → after ${odd}`);
        await context.close();
      }
    } finally {
      // The role first: a failed check below must not leave the agent in « lead ».
      roles.restore();
      psql("update agent_configs set voice = nullif(:'v', :'n'), realtime_provider = nullif(:'p', :'n') where user_id = (select id from users where email = :'email');", { email, v: accountVoiceBefore, p: providerBefore, n: NULL_MARK });
      for (const [id, config] of connectorsBefore) psql("update connectors set voice_config = nullif(:'c', :'n')::jsonb where id = :'id';", { id, c: config, n: NULL_MARK });
      // The restore itself is checked: the rows are byte-for-byte what was read.
      const after = psql("select id::text || E'\\t' || coalesce(voice_config::text, :'n') from connectors where user_id = (select id from users where email = :'email') and deleted_at is null order by id;", { email, n: NULL_MARK });
      assert.equal(after, connectorsBefore.map((r) => r.join("\t")).join("\n"), "#666 vox: the connectors' voice_config restored exactly");
      assert.equal(psql("select coalesce(voice, :'n') from agent_configs where user_id = (select id from users where email = :'email');", { email, n: NULL_MARK }), accountVoiceBefore, "#666 vox: the account's voice restored exactly");
      assert.equal(psql("select coalesce(realtime_provider, :'n') from agent_configs where user_id = (select id from users where email = :'email');", { email, n: NULL_MARK }), providerBefore, "#666 vox: the account's engine restored exactly");
    }
    timing("#666 vox slug proof");
  }

  // ── (f''') the remaining pages on the kit (PR 5): ONLY with --captures (never in a ceiling run) ─────
  // fr + en × 390 + 1280, whole pages: the auth card (sign-in, sign-up, forgotten password),
  // /fonctionnement (the neutral « fixe » tag, the side note, the two role cards), /tarifs (the
  // rounded price block), /aide (the role cards); then ACCOUNTS.vox[1] signed in: « Mes agents »,
  // the calls log, billing, settings. VP 14/12, MEASURED here (captures runs only): at 390 the auth
  // card, the price block and the two role cards sit inside the 16 px gutter (left edge 16 ± 1; a
  // planted edge-to-edge bleed is seen); every calls period pill is ≥ 44 px tall at 390 + 1280 (a
  // planted `min-height: 0; padding: 0` is seen below 44). Captured: the pills row (one selected,
  // whether it wraps logged), the gutters at 390, the home pricing teaser fr × 390 + 1280.
  if (process.env.BROWSER_CAPTURES_DIR) {
    const twoFrames = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
    // 390 only: the card's left edge = the 16 px gutter, with a presence control (a planted bleed).
    const GUTTER_CARDS: Partial<Record<string, readonly string[]>> = { login: [".vx-auth__panel"], pricing: [".vx-price"], how: [".vx-mode--lead", ".vx-mode--voice"] };
    const gutterCheck = async (page: Page, l: Locale, p: string, sel: string) => {
      const box = page.locator(sel).first();
      await box.evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
      const left = await box.evaluate((e) => e.getBoundingClientRect().left);
      assert.ok(Math.abs(left - 16) <= 1, `vox ${p} ${l} 390: ${sel} sits inside the 16 px gutter (left ${left.toFixed(1)})`);
      const plant = await page.addStyleTag({ content: `${sel} { margin-inline: -16px !important; }` });
      await twoFrames(page);
      const planted = await box.evaluate((e) => e.getBoundingClientRect().left);
      assert.ok(Math.abs(planted - 16) > 1, `presence: a bleeding ${sel} is seen (left ${planted.toFixed(1)})`);
      await plant.evaluate((e) => (e as Element).remove());
      await twoFrames(page);
      await captureForReview(page, `vp390-${l}-vox-pr5-${p}-gutter${GUTTER_CARDS[p]!.length > 1 ? `-${sel.replace(/^\./, "")}` : ""}`);
      ok(`vox ${p} ${l} 390: ${sel} left edge ${left.toFixed(1)} (gutter 16 ± 1); planted bleed → ${planted.toFixed(1)}`);
    };
    // Every period pill ≥ 44 px tall, with a presence control (a planted `min-height: 0; padding: 0`).
    const pillHeights = (page: Page) => page.locator(".vx-calls__period a").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    const PUBLIC_PR5 = ["login", "signup", "forgot", "how", "pricing", "help"] as const;
    const ACCOUNT_PR5 = ["agents", "calls", "billing", "settings"] as const;
    for (const l of ["fr", "en"] as Locale[])
      for (const w of [390, 1280] as Width[]) {
        const { context, page } = await newSession(l, w);
        for (const p of PUBLIC_PR5) {
          await load(page, `${VOX}/${l}${VOX_PATHS[p]}`, `vox ${p} ${l} ${w}`);
          await page.mouse.move(0, 0);
          if (p === "login" || p === "signup" || p === "forgot") assert.equal(await page.locator(".vx-panel.vx-auth__panel").count(), 1, `captures ${l} ${w} ${p}: the auth card is the kit card`);
          if (p === "how") assert.ok((await page.locator("[data-fixed-tag]").count()) >= 1, `captures ${l} ${w}: /fonctionnement's « fixe » tag`);
          await captureForReview(page, `vp${w}-${l}-vox-pr5-${p}`, { fullPage: true });
          if (w === 390) for (const sel of GUTTER_CARDS[p] ?? []) await gutterCheck(page, l, p, sel);
        }
        // The home pricing teaser (VP 14/12): fr × 390 + 1280.
        if (l === "fr") {
          await load(page, `${VOX}/${l}`, `vox home ${l} ${w} (pricing teaser)`);
          await page.evaluate((id) => document.getElementById(id)?.scrollIntoView({ block: "start", behavior: "instant" }), VOX_ANCHORS.pricing);
          await page.mouse.move(0, 0);
          await twoFrames(page);
          await captureForReview(page, `vp${w}-${l}-vox-pr5-home-pricing`);
        }
        await signInVox(page, l, ACCOUNTS.vox[1], VOX);
        await networkQuiet(page, `vox ${l} ${w} « Mes agents » (PR 5 captures)`, 500, 20_000);
        for (const p of ACCOUNT_PR5) {
          await load(page, `${VOX}/${l}${VOX_PATHS[p]}`, `vox ${p} ${l} ${w}`);
          await page.mouse.move(0, 0);
          await captureForReview(page, `vp${w}-${l}-vox-pr5-${p}`, { fullPage: true });
          if (p !== "calls") continue;
          // The period pills: one selected (aria-current), the others not; 44 px each; the row's wrap logged.
          const pills = page.locator(".vx-calls__period a");
          assert.equal(await pills.count(), 3, `captures ${l} ${w}: three period pills`);
          assert.equal(await page.locator('.vx-calls__period a[aria-current="page"]').count(), 1, `captures ${l} ${w}: one selected pill`);
          const heights = await pillHeights(page);
          assert.ok(heights.every((x) => x >= 44), `vox calls ${l} ${w}: every period pill ≥ 44 px (${heights.map((x) => x.toFixed(1)).join(", ")})`);
          const plant = await page.addStyleTag({ content: ".vx-calls__period a { min-height: 0 !important; padding: 0 !important; }" });
          await twoFrames(page);
          const planted = await pillHeights(page);
          assert.ok(planted.some((x) => x < 44), `presence: a squashed pill is seen below 44 px (${planted.map((x) => x.toFixed(1)).join(", ")})`);
          await plant.evaluate((e) => (e as Element).remove());
          await twoFrames(page);
          const rows = new Set(await pills.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)))).size;
          console.log(`captures ${l} ${w}: the period pills ${rows > 1 ? `WRAP onto ${rows} rows` : "fit on one row (no wrap with the real labels)"}`);
          await page.locator(".vx-calls__period").evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
          await page.mouse.move(0, 0);
          await captureForReview(page, `vp${w}-${l}-vox-pr5-calls-period${rows > 1 ? "-wrapped" : ""}`);
          ok(`vox calls ${l} ${w}: pills ${heights.map((x) => x.toFixed(1)).join(" / ")} px (≥ 44), planted → ${Math.min(...planted).toFixed(1)}; ${rows} row(s)`);
        }
        await context.close();
      }
    ok("captures: PR 5's remaining pages on the kit × fr + en × 390 + 1280 (sign-in, sign-up, forgotten password, /fonctionnement, /tarifs, /aide; « Mes agents », calls + its period pills, billing, settings), the 390 gutters measured, the home pricing teaser fr");
    timing("vox PR 5 pages captures");
  }

  // ── (g') task F's review set (VP 14/12): ONLY with --captures (never in a ceiling run) ─────
  if (process.env.BROWSER_CAPTURES_DIR) {
    for (const l of ["fr", "en"] as Locale[])
      for (const w of [390, 1280] as Width[]) {
        const { context, page } = await newSession(l, w);
        await load(page, `${VOX}/${l}`, `vox home ${l} ${w}`);
        const W = tryWords(l);
        // The test POST is routed IN-PAGE to a mock (mock data only: nothing reaches any agent;
        // the non-local request block stays as it is).
        const card = page.locator("[data-vx-try]");
        const shoot = async (name: string) => {
          await card.evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
          await page.mouse.move(0, 0);
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          await captureForReview(page, `vp${w}-${l}-vox-try-${name}`);
        };
        // 1. the sample idle: the chips, no button, the sample's idle line
        assert.equal(await card.locator('button[type="submit"]').count(), 0, `captures ${l} ${w}: no button with the sample`);
        assert.ok(((await card.textContent()) ?? "").includes(W.sampleStatus), `captures ${l} ${w}: the sample's idle line`);
        await shoot("sample-idle");
        // 2. a chip pressed: the two bubbles (the chip keeps focus)
        await page.route(`**${PUBLIC_AGENT_TEST_PATH}`, (route) =>
          route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, ms: 0, fitsVoice: true, sample: { question: SAMPLE_QUESTIONS[l].milk, answer: sampleAnswer(SAMPLE_QUESTIONS[l].milk, l) } }) }), // the sample's REAL scripted answer, for VP's eye
        );
        await card.locator('[data-vx-try-question="milk"]').click();
        await waitUntil(`captures ${l} ${w}: the sample answered`, () => card.locator(".vx-try__convo .vx-bubble--agent").textContent().then((t) => (t ?? "").includes(sampleAnswer(SAMPLE_QUESTIONS[l].milk, l))));
        await page.unroute(`**${PUBLIC_AGENT_TEST_PATH}`);
        await shoot("sample-pressed");
        // 3. the sample's limit sentence (sample_rate_limited, the 21st click)
        await page.route(`**${PUBLIC_AGENT_TEST_PATH}`, (route) =>
          route.fulfill({ status: 429, contentType: "application/json", headers: { "Retry-After": "60" }, body: JSON.stringify({ error: "sample_rate_limited" }) }),
        );
        await card.locator('[data-vx-try-question="budget"]').click();
        await waitUntil(`captures ${l} ${w}: the sample's limit`, () => card.locator('[role="status"] a').count().then((n) => n === 1));
        await page.unroute(`**${PUBLIC_AGENT_TEST_PATH}`);
        assert.equal(await card.locator("[data-vx-try-hear]").count(), 0, `captures ${l} ${w}: no invitation line in the limit`);
        assert.equal(await card.locator('[data-vx-try-question][aria-pressed="true"]').count(), 0, `captures ${l} ${w}: no chip pressed in the limit`);
        await shoot("sample-limited");
        // 4. the own URL card idle: the button, her idle line, no chips
        await card.locator(".vx-try__choice select").selectOption("own");
        await waitUntil(`captures ${l} ${w}: the own URL card`, () => card.locator('button[type="submit"]').count().then((n) => n === 1));
        assert.equal(await card.locator("[data-vx-try-question]").count(), 0, `captures ${l} ${w}: no chips on the own URL card`);
        assert.ok(((await card.textContent()) ?? "").includes(W.status), `captures ${l} ${w}: her idle line`);
        await shoot("own-idle");
        // 5. the own URL card answered (a mock 200, 840 ms)
        await card.locator('input[type="url"]').fill("https://agent.example.test/v");
        await page.route(`**${PUBLIC_AGENT_TEST_PATH}`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, ms: 840, fitsVoice: true }) }));
        await card.locator('button[type="submit"]').click();
        await waitUntil(`captures ${l} ${w}: the own URL answered`, () => card.locator(".vx-try__res--ok").count().then((n) => n === 1));
        await page.unroute(`**${PUBLIC_AGENT_TEST_PATH}`);
        await card.locator('button[type="submit"]').blur();
        await shoot("own-answered");
        await context.close();
      }
    ok("captures: task F's try card × fr + en × 390 + 1280: sample idle, a chip pressed with the two bubbles, the sample's limit sentence, the own URL card idle + answered (the test POST routed to a mock)");
    timing("vox home captures");
  }

  // ── (h') the vox claims copy (VP 14/12): ONLY with --captures (never in a ceiling run) ─────
  // The tables whose words changed: /aide's holding-line table (its label names the TEXT), and
  // /fonctionnement's timing table + settings table (the lead / voice wording), fr + en × 390.
  // Captures only: no assertion beyond "the page loaded" and the section being there.
  if (process.env.BROWSER_CAPTURES_DIR) {
    const shootAt = async (page: Page, selector: string, name: string) => {
      assert.equal(await page.locator(selector).count(), 1, `captures: ${selector} on the page`);
      await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: "start", behavior: "instant" }), selector);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await captureForReview(page, name);
    };
    for (const l of ["fr", "en"] as Locale[]) {
      const { context, page } = await newSession(l, 390);
      await load(page, `${VOX}/${l}${VOX_PATHS.help}`, `vox /aide ${l} 390`);
      await shootAt(page, '[data-fact="hold-lines"]', `vp390-${l}-vox-aide-hold-table`);
      await load(page, `${VOX}/${l}${VOX_PATHS.how}`, `vox /fonctionnement ${l} 390`);
      await shootAt(page, `#${VOX_ANCHORS.timing}`, `vp390-${l}-vox-how-timing`);
      await shootAt(page, `#${VOX_ANCHORS.settings}`, `vp390-${l}-vox-how-settings`);
      await context.close();
    }
    ok("captures: the claims copy's tables × fr + en × 390: /aide's holding-line table, /fonctionnement's timing and settings tables");
    // The vox home with the mic card OFF (VOX_MIC_TEST unset): only on the opt-in second app
    // (runner --mic-off-base-url, BROWSER_MIC_OFF_BASE_URL); this run's own server mirrors prod (on).
    const micOffBase = (process.env.BROWSER_MIC_OFF_BASE_URL ?? "").replace(/\/$/, "");
    if (micOffBase) {
      const off = new URL(micOffBase);
      off.hostname = "vox.localhost";
      for (const w of [1280, 390] as Width[]) {
        const { context, page } = await newSession("fr", w);
        await load(page, `${off.origin}/fr`, `vox home fr ${w} (mic test off)`);
        assert.equal(await page.locator('[data-vx-feat="mic"]').count(), 0, `captures: the mic-off app shows no mic card (is VOX_MIC_TEST unset there?)`);
        assert.equal(await page.locator("[data-vx-feat]").count(), 4, "captures: the four other cards");
        await shootAt(page, `#${VOX_ANCHORS.features}`, `vp${w}-fr-vox-home-mic-off`);
        await context.close();
      }
      ok("captures: the vox home with the mic card off (fr × 1280 + 390, the --mic-off-base-url app)");
    } else console.log("capture skipped: the mic-off home (no --mic-off-base-url)");
    timing("vox claims captures");
  }

  // ── (i') #669 the try card's VOICE ROW: ONLY with --captures AND --voice-try-base-url ─────────
  // The opt-in second app runs prod's switches + VOICE_TRY=on (prod leaves it unset), so the home's
  // server renders the row. Every state, fr + en × 390 + 1280. NOTHING reaches a room or a microphone:
  // the browser's getUserMedia is replaced by an init script (held / granted with an empty stream /
  // refused NotAllowedError), and POST /api/public/voice-try is routed in-page (held, or a mock 429 /
  // 503). How each state is produced:
  //   idle          the page loaded (the server's render)
  //   asking        click; the fake prompt is HELD
  //   connecting    click; prompt granted; the POST is HELD by the route
  //   capped ×3     click; granted; the POST answered 429 try_rate_limited visitor / active / global
  //   off           click; granted; the POST answered 503 unavailable (the row's button leaves)
  //   mic refused   click; the fake prompt rejects NotAllowedError (no POST is sent: counted)
  //   live, live in the last seconds, ended (user + time limit, « il vous reste un essai »), the two
  //   connection errors: a room cannot be faked in a browser (VP 15/12: no test seam in product
  //   code), so the page's row is SWAPPED for the server render of that face, LABELLED
  //   "-rendered-face" in the file name and "rendered face, not a live session" in the log
  //   (VoiceTryView, the same component, voice-try-face-html.ts), drawn by the page's own CSS;
  //   nothing is clicked after a swap. An ended face with remaining 0 is added (the last try).
  const voiceTryBase = (process.env.BROWSER_VOICE_TRY_BASE_URL ?? "").replace(/\/$/, "");
  if (process.env.BROWSER_CAPTURES_DIR && voiceTryBase) {
    const { VOICE_TRY_PATH, voiceTrySignupLink } = await import("../../../components/vox/voice-try");
    const { VOICE_TRY_FACES } = await import("../fixtures/voice-try-faces");
    const { voiceTryFaceHtml } = await import("./voice-try-face-html");
    const on = new URL(voiceTryBase);
    on.hostname = "vox.localhost";
    type MicMode = "hold" | "grant" | "refuse";
    const FAKE_MIC = `(() => {
      const md = { getUserMedia: () => new Promise((resolve, reject) => {
        const go = () => {
          const m = globalThis.__vxTestMic || "hold";
          if (m === "grant") resolve(new MediaStream());
          else if (m === "refuse") reject(new DOMException("mock", "NotAllowedError"));
        };
        globalThis.__vxTestMicGo = go;
        go();
      }) };
      Object.defineProperty(navigator, "mediaDevices", { value: md, configurable: true });
    })();`;
    const ROUTED: Record<string, { status: number; body?: unknown; headers?: Record<string, string> } | "hold"> = {
      connecting: "hold",
      cappedVisitor: { status: 429, body: { error: "try_rate_limited", scope: "visitor", remaining: 0 }, headers: { "Retry-After": "3600" } },
      cappedActive: { status: 429, body: { error: "try_rate_limited", scope: "active" }, headers: { "Retry-After": "3600" } },
      cappedGlobal: { status: 429, body: { error: "try_rate_limited", scope: "global" }, headers: { "Retry-After": "3600" } },
      off: { status: 503, body: { error: "unavailable" } },
    };
    const FLOWS: { name: string; mic: MicMode; face: string }[] = [
      { name: "asking", mic: "hold", face: "asking" },
      { name: "connecting", mic: "grant", face: "connecting" },
      { name: "cappedVisitor", mic: "grant", face: "capped" },
      { name: "cappedActive", mic: "grant", face: "capped" },
      { name: "cappedGlobal", mic: "grant", face: "capped" },
      { name: "off", mic: "grant", face: "off" },
      { name: "micRefused", mic: "refuse", face: "micRefused" },
    ];
    // fixture face → the capture's name (VP 15/12: the ended faces by their remaining)
    const SWAPPED = [
      ["live", "live"],
      ["liveLastSeconds", "liveLastSeconds"],
      ["endedTimeLimitRemaining0", "endedTimeLimit-remaining0"],
      ["endedTimeLimitRemaining1", "endedTimeLimit-remaining1"],
      ["endedUser", "endedUser"],
      ["lost", "lost"],
      ["startFailed", "startFailed"],
    ] as const;
    let presenceDone = false;
    for (const l of ["fr", "en"] as Locale[])
      for (const w of [390, 1280] as Width[]) {
        const { context, page } = await newSession(l, w);
        await context.addInitScript(FAKE_MIC);
        let posts = 0;
        let current: (typeof ROUTED)[string] | undefined;
        const held: (() => void)[] = [];
        await page.route(`**${VOICE_TRY_PATH}`, async (route) => {
          posts++;
          const r = current;
          if (r === "hold" || r === undefined) {
            // Held until the capture is taken; then aborted (the page reads a network error: « off »).
            await new Promise<void>((res) => held.push(res));
            return route.abort().catch(() => undefined);
          }
          return route.fulfill({ status: r.status, contentType: "application/json", headers: r.headers, body: r.body === undefined ? "" : JSON.stringify(r.body) });
        });
        const row = page.locator("[data-vx-try-voice]");
        const shoot = async (name: string) => {
          await page.locator("[data-vx-try]").evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
          await page.mouse.move(0, 0);
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          await captureForReview(page, `vp${w}-${l}-vox-voice-try-${name}`);
        };
        const fresh = async (what: string) => {
          await load(page, `${on.origin}/${l}`, `vox home ${l} ${w} (voice try on: ${what})`);
          assert.equal(await row.count(), 1, `captures ${l} ${w}: the voice row (is VOICE_TRY=on on the --voice-try-base-url app?)`);
        };
        // idle
        await fresh("idle");
        assert.equal(await row.getAttribute("data-vx-try-voice"), "idle");
        await shoot("idle");
        // the flows
        for (const f of FLOWS) {
          await fresh(f.name);
          current = ROUTED[f.name];
          const before = posts;
          await page.evaluate((m) => void ((globalThis as unknown as { __vxTestMic: string }).__vxTestMic = m), f.mic);
          await row.locator("[data-vx-try-voice-go]").click();
          await waitUntil(`captures ${l} ${w}: ${f.name}`, () => row.getAttribute("data-vx-try-voice").then((v) => v === f.face));
          if (f.name === "micRefused") assert.equal(posts, before, `captures ${l} ${w}: a refused microphone sends no request`);
          await shoot(f.name);
          for (const release of held.splice(0)) release();
        }
        // the swapped faces (no room in a browser): the page's row replaced by the server render of that face
        for (const [face, name] of SWAPPED) {
          await fresh(name);
          const html = voiceTryFaceHtml(l as "fr" | "en", face, `/${l}/inscription`);
          await row.evaluate((e, markup) => void (e.outerHTML = markup), html);
          // The swap replaces the row only: the card's « Pour entendre » line keeps the page's idle state.
          // Set it FROM THE PRODUCT'S RULE (AgentTester hides it when the row carries the sign-up link:
          // voice-try.ts voiceTrySignupLink), never from a hand-written list.
          const f = VOICE_TRY_FACES[face];
          const hideHear = voiceTrySignupLink(f.face, f.remaining ?? null);
          const card = page.locator("[data-vx-try]");
          const hear = card.locator("[data-vx-try-hear]");
          if ((await hear.count()) === 1) await hear.evaluate((e, hide) => void ((e as HTMLElement).hidden = hide), hideHear);
          console.log(`capture ${l} ${w} voice try ${name}: hear line: ${hideHear ? "hidden by the product's rule" : "shown"}`);
          const visibleSignups = () =>
            card.evaluate((c, href) => [...c.querySelectorAll(`a[href="${href}"]`)].filter((a) => (a as HTMLElement).checkVisibility()).length, `/${l}/inscription`);
          assert.equal(await visibleSignups(), 1, `captures ${l} ${w} ${name}: ONE visible sign-up link in the card`);
          if (hideHear && !presenceDone) {
            // presence control (once): the hear line forced visible → the sensor counts 2
            await hear.evaluate((e) => void ((e as HTMLElement).hidden = false));
            assert.equal(await visibleSignups(), 2, "presence: a second visible sign-up link is counted");
            await hear.evaluate((e) => void ((e as HTMLElement).hidden = true));
            presenceDone = true;
            ok(`presence (${l} ${w} ${name}): the « Pour entendre » line forced visible → 2 visible sign-up links counted (the 1-link sensor sees a second link)`);
          }
          await shoot(`${name}-rendered-face`);
          console.log(`capture ${l} ${w} voice try ${name}: rendered face, not a live session (VoiceTryView's server render swapped in)`);
        }
        await context.close();
      }
    // Silence ≠ pass: the 1-link sensor's presence control must have run at least once.
    assert.equal(presenceDone, true, "captures: the 1-link presence control never ran (no rendered face hides the « Pour entendre » line)");
    ok("captures: #669 the voice row × fr + en × 390 + 1280: idle, asking, connecting, capped visitor / active / global, off, mic refused (real flows: fake prompt, routed POST); live, live in the last seconds, ended user / time limit, connection lost, start failed (RENDERED FACES, not a live session: files *-rendered-face)");
    timing("vox voice try captures");
  } else if (process.env.BROWSER_CAPTURES_DIR) console.log("capture skipped: the voice row (no --voice-try-base-url)");
  console.log(fitReport.timingLine("public-landing"));
  assert.deepEqual(fitReport.lines, [], fitReport.message());
});

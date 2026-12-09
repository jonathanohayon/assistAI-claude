// The focus-sign sensor of 90-focus-visible (and of the one-off all-surfaces
// sweep of the focus-style migration): does a focused element show a sign of
// at least 3:1 against its OWN surface?
//
// Pixels, not styles: the element's clip is captured focused, then blurred
// (the same clip, nothing else moved); every pixel that changed is part of
// the sign, and its contrast is taken against the SAME pixel unfocused (the
// surface it is drawn on: a gradient is judged point by point). WCAG 2.2
// relative luminance + contrast ratio, on sRGB pixels (the run's Chromium
// renders with --force-color-profile=srgb).
// Verdict: the pixels at >= 3:1 must cover at least SIGN_SHARE of the
// element's perimeter (a 1-px frame all round = 1.0; the FOCUS ring + its
// band ~4.0; a pink outline on violet ~0, every pixel ~1.2:1).
//
// Colours read from computed styles (to NAME the indicator in a message) go
// through the canvas normalisation of the focus-style evidence driver:
// Tailwind v4 emits lab() / oklch() colours, which a rgb-only parser reads as
// "no colour" (it happened: the evidence run stopped at its presence check).
// srgbPresence() is that parser's presence control.
import assert from "node:assert/strict";

import type { BrowserContext, ElementHandle, Page } from "playwright-core";

/** The share of the element's perimeter (in px) its >= 3:1 sign pixels must cover. */
export const SIGN_SHARE = 0.8;
/** WCAG 2.2 non-text contrast floor. */
export const MIN_RATIO = 3;

// ── Colours: computed colours normalised to sRGB "rgba(r, g, b, a)" ──────
export const SRGB_SCRIPT = `
(() => {
  if (globalThis.__srgb) return;
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const ctx = cv.getContext("2d", { colorSpace: "srgb", willReadFrequently: true });
  const num = (a) => (/%$/.test(a) ? parseFloat(a) / 100 : parseFloat(a));
  globalThis.__srgb = (c) => {
    c = String(c).trim();
    if (c === "transparent") return "rgba(0, 0, 0, 0)";
    let alpha = 1, opaque = c;
    const hex = c.match(/^#([0-9a-f]{3,8})$/i);
    if (hex) {
      let h = hex[1];
      if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join("");
      if (h.length === 8) { alpha = parseInt(h.slice(6), 16) / 255; h = h.slice(0, 6); }
      opaque = "#" + h;
    } else {
      const m = c.match(/^([a-z-]+)\\((.*)\\)$/i);
      if (!m) return null;
      const [, fn, body] = m;
      if (body.includes("/")) { const [a, b] = body.split("/"); alpha = num(b.trim()); opaque = fn + "(" + a.trim() + ")"; }
      else if (body.includes(",")) { const parts = body.split(",").map((x) => x.trim()); if (parts.length === 4) { alpha = num(parts[3]); opaque = fn.replace(/a$/, "") + "(" + parts.slice(0, 3).join(", ") + ")"; } }
    }
    ctx.fillStyle = "#010203"; ctx.fillStyle = opaque;
    const back = String(ctx.fillStyle);
    let r, g, b;
    const bh = back.match(/^#([0-9a-f]{6})$/i);
    const br = back.match(/^rgba?\\(\\s*([\\d.]+)[ ,]+([\\d.]+)[ ,]+([\\d.]+)/i);
    if (bh) { r = parseInt(bh[1].slice(0, 2), 16); g = parseInt(bh[1].slice(2, 4), 16); b = parseInt(bh[1].slice(4, 6), 16); }
    else if (br) { r = +br[1]; g = +br[2]; b = +br[3]; }
    else { ctx.clearRect(0, 0, 1, 1); ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; r = d[0]; g = d[1]; b = d[2]; }
    return "rgba(" + r + ", " + g + ", " + b + ", " + +alpha.toFixed(4) + ")";
  };
})();
`;

/** Installs the parser in the context (every later page) and in pages already open. */
export async function installSrgb(context: BrowserContext, ...pages: Page[]): Promise<void> {
  await context.addInitScript(SRGB_SCRIPT);
  for (const p of pages) await p.evaluate(SRGB_SCRIPT);
}

/**
 * Known colours in every syntax → the expected sRGB within 1 unit (alpha
 * within 0.01). The lab() is the one Tailwind built for focus:ring-[#0e7490]/20.
 */
const PARSER_CASES: [string, [number, number, number, number]][] = [
  ["lab(44.6723% -19.7011 -23.3686 / .2)", [14, 116, 144, 0.2]],
  ["lab(44.6723% -19.7011 -23.3686)", [14, 116, 144, 1]],
  ["oklab(51.9759% -0.06829 -0.06396)", [14, 116, 144, 1]],
  ["oklch(51.9759% 0.09357 223.128 / 0.5)", [14, 116, 144, 0.5]],
  ["color(srgb 0.05490 0.45490 0.56471)", [14, 116, 144, 1]],
  ["#0e7490", [14, 116, 144, 1]],
  ["#0e749033", [14, 116, 144, 0.2]],
  ["rgb(34, 211, 238)", [34, 211, 238, 1]],
  ["rgba(219, 39, 119, 0.4)", [219, 39, 119, 0.4]],
];

/** Presence control of the colour parser, in the run's own browser. Returns a line for ok(). */
export async function srgbPresence(page: Page): Promise<string> {
  const got = await page.evaluate((cases) => cases.map(([c]) => (globalThis as unknown as { __srgb: (x: string) => string | null }).__srgb(c)), PARSER_CASES);
  PARSER_CASES.forEach(([c, e], k) => {
    const m = String(got[k]).match(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/);
    assert.ok(m, `colour parser presence: ${c} → ${got[k]} (not rgba)`);
    const v = m.slice(1).map(Number);
    const near = [0, 1, 2].every((i) => Math.abs(v[i] - e[i]) <= 1) && Math.abs(v[3] - e[3]) <= 0.01;
    assert.ok(near, `colour parser presence: ${c} → ${got[k]}, expected rgba(${e.join(", ")}) within 1 unit`);
  });
  return `colour parser presence: ${PARSER_CASES.length} colours (lab, oklab, oklch, color(srgb), #hex, rgb, rgba) → the expected sRGB within 1 unit`;
}

// ── The element's identity ────────────────────────────────────────────────
export type FocusTarget = {
  /** Locale-independent: tag, role, type, the first class tokens (sorted), the href without its locale. */
  key: string;
  /** For a message: the key plus the accessible label. */
  label: string;
};

/** Identity of the element (in the page). */
export async function targetOf(el: ElementHandle<Element>): Promise<FocusTarget> {
  return el.evaluate((e) => {
    const tag = e.tagName.toLowerCase();
    const role = e.getAttribute("role");
    const type = e.getAttribute("type");
    const cls = String(e.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 6).sort().join(".");
    const href = e.getAttribute("href");
    const path = href ? href.replace(/^https?:\/\/[^/]+/, "").replace(/^\/(fr|he|en)(?=\/|$)/, "").split("?")[0] || "/" : "";
    const key = `${tag}${role ? `[role=${role}]` : ""}${type ? `[type=${type}]` : ""}${cls ? `.${cls}` : ""}${path ? ` → ${path}` : ""}`;
    const name = (e.getAttribute("aria-label") || (e as HTMLElement).innerText || (e as HTMLInputElement).placeholder || e.getAttribute("title") || "").trim().replace(/\s+/g, " ").slice(0, 40);
    return { key, label: `${key} « ${name} »` };
  });
}

// ── Measurement ───────────────────────────────────────────────────────────
export type Sign = {
  /** Pixels that changed when focused. */
  changed: number;
  /** Of those, the ones at >= MIN_RATIO against the same pixel unfocused. */
  strong: number;
  /** The element's perimeter in px (its box, clipped to the viewport). */
  perimeter: number;
  /** strong / perimeter. */
  share: number;
  /** Median contrast of the changed pixels (vs the same pixel unfocused). */
  median: number | null;
  /** What the computed styles show when focused, colours in sRGB (for messages). */
  indicator: string;
  pass: boolean;
};

const frames = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** The computed outline / box-shadow / border of the element (for a message), sRGB-normalised. */
async function indicatorOf(el: ElementHandle<Element>): Promise<string> {
  return el.evaluate((e) => {
    const g = globalThis as unknown as { __srgb?: (x: string) => string | null };
    const n = (c: string) => g.__srgb?.(c) ?? c;
    const s = getComputedStyle(e);
    const parts: string[] = [];
    if (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) parts.push(`outline ${s.outlineWidth} ${n(s.outlineColor)} (${s.outlineStyle})`);
    if (s.boxShadow && s.boxShadow !== "none") parts.push(`shadow ${s.boxShadow.replace(/(?:rgba?|lab|oklab|oklch|color)\([^)]*\)/g, (m) => n(m))}`);
    parts.push(`border ${n(s.borderTopColor)}`);
    return parts.join("; ").slice(0, 700);
  });
}

/**
 * Measures the sign of `el`, which HAS focus now (:focus-visible): captures
 * the clip focused, blurs it, captures the same clip, then gives the focus
 * back (preventScroll), so a Tab walk continues from it. `scratch` is a blank
 * page of the same browser (the pixels are compared there, on a canvas).
 */
export async function measureFocused(page: Page, scratch: Page, el: ElementHandle<Element>, pad = 8): Promise<Sign | null> {
  const box = await el.boundingBox();
  const vp = page.viewportSize();
  if (!box || !vp || box.width < 2 || box.height < 2) return null;
  const x0 = Math.max(0, box.x - pad), y0 = Math.max(0, box.y - pad);
  const x1 = Math.min(vp.width, box.x + box.width + pad), y1 = Math.min(vp.height, box.y + box.height + pad);
  if (x1 - x0 < 4 || y1 - y0 < 4) return null;
  const clip = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  const bw = Math.min(vp.width, box.x + box.width) - Math.max(0, box.x);
  const bh = Math.min(vp.height, box.y + box.height) - Math.max(0, box.y);
  const perimeter = 2 * (Math.max(0, bw) + Math.max(0, bh));
  const indicator = await indicatorOf(el);
  const F = await page.screenshot({ clip, animations: "disabled", caret: "hide" });
  await el.evaluate((e) => (e as HTMLElement).blur());
  await frames(page);
  const U = await page.screenshot({ clip, animations: "disabled", caret: "hide" });
  await el.evaluate((e) => (e as HTMLElement).focus({ preventScroll: true }));
  await frames(page);
  const px = await comparePixels(scratch, F, U);
  const share = perimeter > 0 ? px.strong / perimeter : 0;
  return { ...px, perimeter, share, indicator, pass: perimeter > 0 && share >= SIGN_SHARE };
}

/** Changed pixels between two same-size PNGs, and how many of them are at >= MIN_RATIO (WCAG relative luminance). */
export async function comparePixels(scratch: Page, focused: Buffer, unfocused: Buffer): Promise<{ changed: number; strong: number; median: number | null }> {
  return scratch.evaluate(
    async ({ f, u, min }) => {
      const load = (b64: string) =>
        new Promise<ImageData>((res, rej) => {
          const img = new Image();
          img.onload = () => {
            const c = document.createElement("canvas");
            c.width = img.width;
            c.height = img.height;
            const x = c.getContext("2d", { colorSpace: "srgb" })!;
            x.drawImage(img, 0, 0);
            res(x.getImageData(0, 0, img.width, img.height));
          };
          img.onerror = rej;
          img.src = `data:image/png;base64,${b64}`;
        });
      const F = await load(f), U = await load(u);
      const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const L = (d: Uint8ClampedArray, o: number) => 0.2126 * lin(d[o]) + 0.7152 * lin(d[o + 1]) + 0.0722 * lin(d[o + 2]);
      const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      let changed = 0, strong = 0;
      const rs: number[] = [];
      const n = Math.min(F.data.length, U.data.length) / 4;
      for (let i = 0; i < n; i++) {
        const o = i * 4;
        const d = Math.max(Math.abs(F.data[o] - U.data[o]), Math.abs(F.data[o + 1] - U.data[o + 1]), Math.abs(F.data[o + 2] - U.data[o + 2]));
        if (d <= 24) continue;
        changed++;
        const r = ratio(L(F.data, o), L(U.data, o));
        rs.push(r);
        if (r >= min) strong++;
      }
      rs.sort((a, b) => a - b);
      return { changed, strong, median: rs.length ? rs[Math.floor(rs.length / 2)] : null };
    },
    { f: focused.toString("base64"), u: unfocused.toString("base64"), min: MIN_RATIO },
  );
}

/** Focuses `el` with keyboard modality (so it matches :focus-visible), without a Tab walk. */
export async function keyboardFocus(page: Page, el: ElementHandle<Element>): Promise<void> {
  await page.keyboard.press("Shift");
  await el.evaluate((e) => (e as HTMLElement).focus({ preventScroll: true }));
  await frames(page);
  assert.ok(await el.evaluate((e) => e === document.activeElement && e.matches(":focus-visible")), "keyboardFocus: the element did not take :focus-visible");
}

export type Walked = { target: FocusTarget; sign: Sign | null };

/**
 * Real Tab presses from the top of the page, through every focusable element
 * until the focus leaves the document, wraps, or comes back to one already
 * seen (max `max` presses). `onEach` measures each newly focused element
 * (null sign: a box too small or outside the viewport). `skip(key)` lets the
 * caller skip an element it has measured on an earlier page (the shared
 * header / sidebar): it is still Tabbed through. `after` runs while the
 * element still has the focus, right after its measurement.
 */
export async function tabWalk(
  page: Page,
  scratch: Page,
  opts: { max?: number; skip?: (t: FocusTarget) => boolean; after?: (el: ElementHandle<Element>, w: Walked) => Promise<void> } = {},
): Promise<{ walked: Walked[]; presses: number }> {
  const max = opts.max ?? 200;
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
    document.querySelectorAll("[data-fv-seen]").forEach((e) => e.removeAttribute("data-fv-seen"));
  });
  const walked: Walked[] = [];
  let presses = 0;
  for (; presses < max; ) {
    await page.keyboard.press("Tab");
    presses++;
    await frames(page);
    const handle = await page.evaluateHandle(() => {
      const a = document.activeElement;
      if (!a || a === document.body || a === document.documentElement) return null;
      if (a.hasAttribute("data-fv-seen")) return null;
      a.setAttribute("data-fv-seen", "");
      return a;
    });
    const el = handle.asElement();
    if (!el) break;
    const target = await targetOf(el);
    if (opts.skip?.(target)) continue;
    const fv = await el.evaluate((e) => e.matches(":focus-visible"));
    assert.ok(fv, `${target.label}: focused by Tab but not :focus-visible`);
    const w: Walked = { target, sign: await measureFocused(page, scratch, el) };
    walked.push(w);
    // still focused here: a caller may measure it again (another style injected)
    if (opts.after) await opts.after(el, w);
  }
  return { walked, presses };
}

export const fmtSign = (s: Sign) =>
  `${s.strong} px >= ${MIN_RATIO}:1 of ${s.changed} changed (share ${s.share.toFixed(2)} of a ${s.perimeter}-px perimeter; median ${s.median?.toFixed(2) ?? "–"}:1) [${s.indicator}]`;

// ── The known-failures list (90-focus-visible): it only shrinks ───────────
export type KnownSign = { key: string; count: number; reason?: string };

/**
 * The problems (empty = green) of the failing elements' counts per key
 * (`failing`: the most in one locale) against the known list and the frozen
 * step-1 baseline: a count above the list's → red (a new failure); a listed
 * count above the measured one → red (fixed: shrink the list); a listed count
 * above the baseline without a non-empty reason → red.
 */
export function signListProblems(failing: Map<string, number>, known: KnownSign[], baseline: Map<string, number>): string[] {
  const problems: string[] = [];
  const listed = new Map<string, KnownSign>();
  for (const e of known) {
    if (listed.has(e.key)) problems.push(`listed twice: ${e.key}`);
    listed.set(e.key, e);
    if (!(Number.isInteger(e.count) && e.count > 0)) problems.push(`${e.key}: count must be a positive integer (remove the entry when fixed)`);
    const base = baseline.get(e.key) ?? 0;
    if (e.count > base && !(typeof e.reason === "string" && e.reason.trim())) {
      problems.push(`${e.key}: ${e.count} listed, ${base} at step 1: the list only SHRINKS; an addition needs a reason: field (and the PR body must say why)`);
    }
  }
  for (const [k, n] of failing) {
    const l = listed.get(k)?.count ?? 0;
    if (n > l) problems.push(`UNLISTED focus sign below ${MIN_RATIO}:1: ${JSON.stringify(k)} = ${n} (listed ${l})`);
  }
  for (const [k, e] of listed) {
    const n = failing.get(k) ?? 0;
    if (n < e.count) problems.push(`${k}: ${e.count} listed, ${n} failing: fixed, so shrink the list (scripts/tests/browser/focus-visible-known-failures.ts)`);
  }
  return problems;
}

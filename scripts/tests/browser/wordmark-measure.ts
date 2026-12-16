// The wordmark sensor of 93-public-landing (and of the one-off scratch proof
// against production): the nav wordmark « Tamara » against the surface behind
// it, in pixels. Its box is captured with its text made transparent (= the
// surface); its computed colour (sRGB, focus-measure.ts installSrgb) is the
// mark; WCAG relative luminance per pixel; the PERCENTILE-th ratio is the
// verdict value (p05: antialiasing or a stray bulb never decide it).
// Needs installSrgb(context, page) first. No helpers.ts import: no harness env.
import assert from "node:assert/strict";

import type { Page } from "playwright-core";

/** The share of the wordmark's surface pixels allowed under the floor. */
export const PERCENTILE = 0.05;

export type Contrast = {
  p05: number;
  min: number;
  median: number;
  text: string;
  pixels: number;
  /** The measured element carries the Logo's `data-wordmark` hook (false on a build without it). */
  hooked: boolean;
};

export const wordmarkOf = (page: Page) => page.locator("header span.font-display", { hasText: "Tamara" }).first();

/** The wordmark's stable hook (components/ui/Logo.tsx), inside the nav. */
export const WORDMARK_HOOK = "header [data-wordmark]";

/** True when a computed CSS colour (rgb()/rgba()/color(srgb …)) is opaque white. */
export function isOpaqueWhite(css: string): boolean {
  const n = css.match(/[\d.]+/g)?.map(Number) ?? [];
  if (css.startsWith("color(")) return n.length >= 3 && n.slice(0, 3).every((v) => v === 1) && (n.length < 4 || n[3] === 1);
  return n.length >= 3 && n.slice(0, 3).every((v) => v === 255) && (n.length < 4 || n[3] === 1);
}

/** Per-pixel ratios of the wordmark's computed colour against the surface behind it (its own box, text made transparent). */
export async function wordmarkContrast(page: Page, scratch: Page, selector?: string): Promise<Contrast> {
  const el = selector ? page.locator(selector).first() : wordmarkOf(page);
  await el.waitFor({ state: "visible", timeout: 15_000 });
  // Transitions OFF before the colour is read: the wordmark has
  // `transition-colors` (0.01ms under reduced motion), and a colour change not
  // yet ticked reads its START value (V6: a white plant read as the violet it
  // replaced, 4.15:1, off macOS). `transition: none` cancels a running one, so
  // the computed colour is the end value.
  await el.evaluate((e) => (e as HTMLElement).style.setProperty("transition", "none", "important"));
  const { text, hooked } = await el.evaluate((e) => ({
    text: (globalThis as unknown as { __srgb: (c: string) => string }).__srgb(getComputedStyle(e).color),
    hooked: e.hasAttribute("data-wordmark"),
  }));
  const box = await el.boundingBox();
  assert.ok(box && box.width > 4 && box.height > 4, "the wordmark has a box");
  await el.evaluate((e) => (e as HTMLElement).style.setProperty("color", "transparent", "important"));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const surface = await page.screenshot({ clip: box!, animations: "disabled", caret: "hide" });
  await el.evaluate((e) => {
    const s = (e as HTMLElement).style;
    s.removeProperty("color");
    s.removeProperty("transition");
  });
  const r = await scratch.evaluate(
    async ({ png, color, pct }) => {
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
      const ratios: number[] = [];
      for (let i = 0; i < d.length; i += 4) {
        const l = lum(d[i], d[i + 1], d[i + 2]);
        ratios.push((Math.max(l, lt) + 0.05) / (Math.min(l, lt) + 0.05));
      }
      ratios.sort((a, b) => a - b);
      const at = (q: number) => ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * q))];
      return { p05: at(pct), min: ratios[0], median: at(0.5), pixels: ratios.length };
    },
    { png: surface.toString("base64"), color: text, pct: PERCENTILE },
  );
  return { ...r, text, hooked };
}

export const fmt = (c: Contrast) => `p05 ${c.p05.toFixed(2)}:1 (min ${c.min.toFixed(2)}, median ${c.median.toFixed(2)}; text ${c.text}; ${c.pixels} px)`;

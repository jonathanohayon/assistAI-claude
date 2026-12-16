// THE LINUX-FONT WIDTH CHECK, shared by the browser suites (95 first, then 90 / 91 / 92 / 93).
// Linux Chromium (CI, close to Android) renders text wider than macOS, so a
// label that fits on a Mac can wrap, clip or push the page at 390. This check
// asks: does every button / select / pill / tab keep FIT_HEADROOM px to spare?
//
// Split in two so the arithmetic runs without a browser (unit test
// scripts/tests/browser-width-fit.test.ts):
//   - `fitCheck` (in the page): MEASURES only, raw numbers; no verdict;
//   - `judgeSelect` / `judgeSpacer` (here, pure): the headroom arithmetic;
//   - `FitReport`: collects the offenders of every page and formats ONE
//     message, so a single run lists them all (the suite asserts once, at its end).
import type { Page } from "playwright-core";

/** The room a label keeps in its box for wider (Linux) fonts. */
export const FIT_HEADROOM = 24;

/** Suite 95's list: what it has always checked on the vox shell pages. */
export const FIT_SELECTOR = 'button, select, [role="button"], .vx-pill, .vx-btn';
/**
 * The sweep's list: the above + tabs, radios and the reception's pills (plain
 * rounded-full spans / links: the dashboard has no pill class).
 */
export const FIT_SELECTOR_WIDE = `${FIT_SELECTOR}, [role="tab"], [role="radio"], span[class*="rounded-full"], a[class*="rounded-full"]`;

export type FitRow = { what: string; text: string; ok: boolean; why: string };

/** What the page measured for ONE control; `judge` turns it into a FitRow. */
export type FitMeasure =
  | { kind: "select"; what: string; text: string; textW: number; room: number }
  | {
      kind: "spacer";
      what: string;
      text: string;
      /** Lines / clip / right edge past the viewport / page overflow, before and after the spacer was added. */
      before: { lines: number; clip: number; right: number; over: number };
      after: { lines: number; clip: number; right: number; over: number };
    };

/** A select: its selected text + headroom must fit its content box. */
export function judgeSelect(textW: number, room: number, headroom: number): { ok: boolean; why: string } {
  return { ok: textW + headroom <= room, why: `${textW} px text + ${headroom} in ${room} px` };
}

/** Any other control: a `headroom`-px spacer after its text must not wrap, clip, leave the viewport or overflow the page. */
export function judgeSpacer(before: { lines: number }, after: { lines: number; clip: number; right: number; over: number }): { ok: boolean; why: string } {
  const why: string[] = [];
  if (before.lines === 1 && after.lines !== 1) why.push(`wraps to ${after.lines} lines`);
  if (after.clip > 0.5) why.push(`clipped by ${after.clip} px`);
  if (after.right > 0.5) why.push(`${after.right.toFixed(1)} px past the viewport`);
  if (after.over > 0) why.push(`page overflows by ${after.over} px`);
  return { ok: why.length === 0, why: why.length ? why.join(", ") : `${before.lines} line(s), no clip` };
}

export function judge(m: FitMeasure, headroom: number): FitRow {
  const v = m.kind === "select" ? judgeSelect(m.textW, m.room, headroom) : judgeSpacer(m.before, m.after);
  return { what: m.what, text: m.text, ok: v.ok, why: v.why };
}

/**
 * Measures every visible control under `scope` (closed dialogs and visually
 * hidden elements skipped) and judges it with `headroom`:
 *   select: its selected option's text (canvas, its own font) + headroom <= its content box;
 *   others: a `headroom`-px inline spacer added right after its last visible text node must
 *     keep its line count (when it was one line), clip nothing (the element and its text's
 *     own box: scrollWidth <= clientWidth), stay inside the viewport and not overflow the page.
 * Icon-only controls (no visible text) are counted apart.
 */
export async function fitCheck(page: Page, scope: string, headroom: number, selector: string = FIT_SELECTOR): Promise<{ rows: FitRow[]; iconOnly: number }> {
  const { measures, iconOnly } = await page.evaluate(
    ([scopeSel, H, sel]) => {
      const root = document.querySelector(scopeSel) ?? document.body;
      const all = [...root.querySelectorAll<HTMLElement>(sel)];
      const shown = (el: HTMLElement) => {
        if (el.closest("dialog:not([open])")) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) return false;
        return getComputedStyle(el).visibility !== "hidden";
      };
      const desc = (el: Element) => `${el.tagName.toLowerCase()}.${String(el.getAttribute("class") ?? "").split(/\s+/).slice(0, 2).join(".")}`;
      const ctx = document.createElement("canvas").getContext("2d")!;
      const out: unknown[] = [];
      let iconOnlyN = 0;
      const pageOver = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;
      for (const el of all.filter(shown)) {
        if (el instanceof HTMLSelectElement) {
          const cs = getComputedStyle(el);
          ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          const text = el.options[el.selectedIndex]?.text ?? "";
          const textW = Math.ceil(ctx.measureText(text).width);
          const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
          out.push({ kind: "select", what: desc(el), text, textW, room });
          continue;
        }
        // The visible text nodes: not inside an aria-hidden / visually hidden (<= 1 px) box below el.
        const texts: Text[] = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!(n.textContent ?? "").trim()) continue;
          let hidden = false;
          for (let p = n.parentElement; p && p !== el.parentElement; p = p.parentElement) {
            const r = p.getBoundingClientRect();
            if (r.width <= 1 || r.height <= 1 || getComputedStyle(p).display === "none") hidden = true;
          }
          if (!hidden) texts.push(n as Text);
        }
        if (texts.length === 0) {
          iconOnlyN++;
          continue;
        }
        const text = texts.map((t) => t.textContent ?? "").join("").replace(/\s+/g, " ").trim();
        const lines = () => {
          const tops = new Set<number>();
          for (const t of texts) {
            const rg = document.createRange();
            rg.selectNodeContents(t);
            for (const r of Array.from(rg.getClientRects())) if (r.width > 0) tops.add(Math.round(r.top));
          }
          return tops.size;
        };
        const clip = () => {
          let worst = el.scrollWidth - el.clientWidth;
          for (const t of texts) {
            const p = t.parentElement;
            if (p && p !== el) worst = Math.max(worst, p.scrollWidth - p.clientWidth);
          }
          return worst;
        };
        const before = { lines: lines(), clip: clip(), right: el.getBoundingClientRect().right - innerWidth, over: pageOver() };
        const last = texts[texts.length - 1];
        const spacer = document.createElement("span");
        spacer.setAttribute("data-fit-spacer", "");
        spacer.style.cssText = `display:inline-block;width:${H}px;height:1px;`;
        last.parentNode!.insertBefore(spacer, last.nextSibling);
        const after = { lines: lines(), clip: clip(), right: el.getBoundingClientRect().right - innerWidth, over: pageOver() };
        spacer.remove();
        out.push({ kind: "spacer", what: desc(el), text, before, after });
      }
      return { measures: out, iconOnly: iconOnlyN };
    },
    [scope, headroom, selector] as const,
  );
  return { rows: (measures as FitMeasure[]).map((m) => judge(m, headroom)), iconOnly };
}

/** The offenders of a run, page by page; ONE message at the end. */
export class FitReport {
  readonly lines: string[] = [];
  private checked = 0;
  private ms = 0;

  /** Runs the check on the current page, records its offenders under `label`, returns the page's row counts. */
  async page(page: Page, label: string, scope = "body", selector: string = FIT_SELECTOR_WIDE, headroom = FIT_HEADROOM): Promise<{ total: number; bad: number; iconOnly: number }> {
    const t = Date.now();
    const fit = await fitCheck(page, scope, headroom, selector);
    this.ms += Date.now() - t;
    return this.add(label, fit.rows, fit.iconOnly);
  }

  /** The recording itself (pure). */
  add(label: string, rows: FitRow[], iconOnly = 0): { total: number; bad: number; iconOnly: number } {
    const bad = rows.filter((r) => !r.ok);
    for (const r of bad) this.lines.push(fitLine(label, r));
    this.checked += rows.length;
    return { total: rows.length, bad: bad.length, iconOnly };
  }

  /** The message of the suite's single assert (empty array = green). */
  message(headroom = FIT_HEADROOM): string {
    return `labels without ${headroom} px to spare at 390 (Linux fonts render wider), ${this.lines.length} offender(s) of ${this.checked} checked:\n${this.lines.join("\n")}`;
  }

  /** `timing: <suite> · width fit <s> (N controls)`: the time spent measuring, wherever it ran. */
  timingLine(suite: string): string {
    return `timing: ${suite} · width fit ${(this.ms / 1000).toFixed(2)}s (${this.checked} controls)`;
  }
}

export const fitLine = (label: string, r: FitRow) => `${label}: ${r.what} « ${r.text} »: ${r.why}`;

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

/** What may not wrap: the rest (badges) may wrap but must never clip. */
export const CONTROL_SELECTOR = 'button, a, select, summary, [role="button"], [role="tab"], [role="radio"], .vx-btn';

export type FitRow = { what: string; text: string; ok: boolean; why: string };

/** What the page measured for ONE control; `judge` turns it into a FitRow. */
export type FitMeasure =
  | { kind: "select"; what: string; text: string; textW: number; room: number }
  | {
      kind: "spacer";
      what: string;
      text: string;
      /** A button / link / select / tab / radio: only these may NOT wrap. A static badge may wrap, never clip. */
      control: boolean;
      /** Lines / clip / right edge past the viewport / page overflow, before and after the spacer was added. */
      before: { lines: number; clip: number; right: number; over: number };
      after: { lines: number; clip: number; right: number; over: number };
    };

/** A select: its selected text + headroom must fit its content box. */
export function judgeSelect(textW: number, room: number, headroom: number): { ok: boolean; why: string } {
  return { ok: textW + headroom <= room, why: `${textW} px text + ${headroom} in ${room} px` };
}

/** Any other control: a `headroom`-px spacer after its text must not wrap, clip, leave the viewport or overflow the page. */
export function judgeSpacer(before: { lines: number }, after: { lines: number; clip: number; right: number; over: number }, control = true): { ok: boolean; why: string } {
  const why: string[] = [];
  if (control && before.lines === 1 && after.lines !== 1) why.push(`wraps to ${after.lines} lines`);
  if (after.clip > 0.5) why.push(`clipped by ${after.clip} px`);
  if (after.right > 0.5) why.push(`${after.right.toFixed(1)} px past the viewport`);
  if (after.over > 0) why.push(`page overflows by ${after.over} px`);
  return { ok: why.length === 0, why: why.length ? why.join(", ") : `${before.lines} line(s), no clip` };
}

export function judge(m: FitMeasure, headroom: number): FitRow {
  const v = m.kind === "select" ? judgeSelect(m.textW, m.room, headroom) : judgeSpacer(m.before, m.after, m.control);
  return { what: m.what, text: m.text, ok: v.ok, why: v.why };
}

/**
 * Measures every visible control under `scope` (closed dialogs and visually
 * hidden elements skipped) and judges it with `headroom`:
 *   select: its selected option's text (canvas, its own font) + headroom <= its content box;
 *   others: a `headroom`-px inline spacer added right after its last visible text node must
 *     keep its line count (when it was one line; CONTROLS only: a static badge may wrap), clip
 *     nothing, stay inside the viewport and not overflow the page. "Clip" is GEOMETRIC: the label
 *     (its text boxes + the spacer) must lie inside the padding box of the control and of every
 *     clipping ancestor up to it. scrollWidth is not used: in RTL, and with decorative glow / shine
 *     children, it reported a clip of 180-280 px on CTAs that render in full.
 * Icon-only controls (no visible text) are counted apart.
 */
export async function fitCheck(page: Page, scope: string, headroom: number, selector: string = FIT_SELECTOR): Promise<{ rows: FitRow[]; iconOnly: number }> {
  const { measures, iconOnly } = await page.evaluate(
    ([scopeSel, H, sel, CONTROL]) => {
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
        const clipping = (p: Element) => p === el || !["visible"].includes(getComputedStyle(p).overflowX);
        const clip = () => {
          // The label's extent: its text boxes, plus the spacer once it is in (its rect is empty before).
          let lo = Infinity;
          let hi = -Infinity;
          const take = (r: DOMRect) => {
            if (r.width <= 0 && r.height <= 0) return;
            lo = Math.min(lo, r.left);
            hi = Math.max(hi, r.right);
          };
          for (const t of texts) {
            const rg = document.createRange();
            rg.selectNodeContents(t);
            for (const r of Array.from(rg.getClientRects())) take(r);
          }
          const sp = el.querySelector("[data-fit-spacer]");
          if (sp) take(sp.getBoundingClientRect());
          if (lo === Infinity) return 0;
          let worst = 0;
          for (const t of texts) {
            for (let p = t.parentElement; p; p = p.parentElement) {
              // A DELIBERATE truncation (text-overflow: ellipsis on a clipping box, or a line clamp) shows « … »:
              // not a clip, and it shields every box above it.
              const pcs = getComputedStyle(p);
              const clamp = pcs.getPropertyValue("-webkit-line-clamp");
              if ((pcs.textOverflow === "ellipsis" && pcs.overflowX !== "visible") || (clamp && clamp !== "none")) break;
              if (clipping(p)) {
                const b = p.getBoundingClientRect();
                const left = b.left + p.clientLeft;
                const right = p === el || p.clientWidth > 0 ? left + p.clientWidth : b.right;
                worst = Math.max(worst, left - lo, hi - right);
              }
              if (p === el) break;
            }
          }
          return Math.round(worst * 10) / 10;
        };
        const before = { lines: lines(), clip: clip(), right: el.getBoundingClientRect().right - innerWidth, over: pageOver() };
        const last = texts[texts.length - 1];
        const spacer = document.createElement("span");
        spacer.setAttribute("data-fit-spacer", "");
        spacer.style.cssText = `display:inline-block;width:${H}px;height:1px;`;
        last.parentNode!.insertBefore(spacer, last.nextSibling);
        const after = { lines: lines(), clip: clip(), right: el.getBoundingClientRect().right - innerWidth, over: pageOver() };
        spacer.remove();
        out.push({ kind: "spacer", what: desc(el), text, control: el.matches(CONTROL), before, after });
      }
      return { measures: out, iconOnly: iconOnlyN };
    },
    [scope, headroom, selector, CONTROL_SELECTOR] as const,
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

/**
 * PRESENCE for the geometric clip + the controls-only wrap rule, in the live page
 * (an RTL box planted under a fixed container, removed after): a Hebrew link in a
 * 60 px clipping box must be RED; a roomy one carrying a decorative child that
 * overflows 600 px (the CTAs' glow / shine) GREEN; a static badge that wraps GREEN,
 * a nowrap badge cut by its box RED. Returns the problems (empty = the sensor sees both ways).
 */
export async function fitPresence(page: Page): Promise<string[]> {
  await page.evaluate(() => {
    const c = document.createElement("div");
    c.id = "fit-presence";
    c.setAttribute("dir", "rtl");
    c.style.cssText = "position:fixed;top:0;inset-inline-start:0;width:320px;z-index:2147483647;background:#fff;";
    c.innerHTML =
      '<a href="#" role="button" id="fp-cut" style="display:block;width:60px;overflow:hidden;white-space:nowrap">להתחיל בחינם בלי כרטיס אשראי</a>' +
      '<button type="button" id="fp-nodots" style="display:block;width:120px;overflow:hidden;white-space:nowrap">Sans nom lun.–jeu. 09:00–18:00, ven. 09:00–13:00</button>' +
      '<button type="button" id="fp-dots" style="display:block;width:120px"><span style="display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">Avec nom lun.–jeu. 09:00–18:00, ven. 09:00–13:00</span></button>' +
      '<a href="#" role="button" id="fp-glow" style="display:block;position:relative;overflow:hidden;white-space:nowrap;width:200px"><span aria-hidden="true" style="position:absolute;inset-block:0;inset-inline-start:-300px;width:700px"></span>להתחיל בחינם</a>' +
      '<span id="fp-badge" class="rounded-full" style="display:inline-flex;width:90px">סיסמאות לעולם לא נשמרות כטקסט גלוי</span>' +
      '<span id="fp-badge-cut" class="rounded-full" style="display:block;width:50px;overflow:hidden;white-space:nowrap">סיסמאות לעולם לא נשמרות</span>';
    document.body.append(c);
  });
  try {
    const { rows } = await fitCheck(page, "#fit-presence", FIT_HEADROOM, FIT_SELECTOR_WIDE);
    const problems: string[] = [];
    // Every plant must be SEEN before its verdict counts (a plant outside the selector reads as "undefined").
    const plants: [string, (t: string) => boolean, boolean][] = [
      ["an RTL link cut by its 60 px box", (t) => t.startsWith("להתחיל בחינם בלי"), false],
      ["an RTL link with a 700 px decorative child", (t) => t === "להתחיל בחינם", true],
      ["a static badge that wraps", (t) => t.startsWith("סיסמאות לעולם לא נשמרות כ"), true],
      ["a badge cut by its box", (t) => t === "סיסמאות לעולם לא נשמרות", false],
      ["a button cut with NO ellipsis", (t) => t.startsWith("Sans nom"), false],
      ["a button whose label ends in an ellipsis", (t) => t.startsWith("Avec nom"), true],
    ];
    for (const [what, match, green] of plants) {
      const seen = rows.filter((r) => match(r.text));
      if (seen.length < 1) problems.push(`presence: ${what} was not measured (${rows.length} row(s): ${rows.map((r) => r.what).join(", ")})`);
      else if (seen[0].ok !== green) problems.push(`presence: ${what} must be ${green ? "GREEN" : "RED"}: ${JSON.stringify(seen[0])}`);
    }
    return problems;
  } finally {
    await page.evaluate(() => document.getElementById("fit-presence")?.remove());
  }
}

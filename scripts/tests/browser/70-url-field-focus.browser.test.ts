// ONE FOCUS FRAME ON THE URL FIELD (the VP saw a double frame: a ring plus a
// squarer pink outline, the global `*:focus-visible` outline in globals.css,
// which is unlayered and so beats every outline-none utility). fr × 390.
// Focused, the field's group (the input and its ancestors up to its card /
// the dialog) shows EXACTLY ONE focus frame: an outline that appears, or a
// ring (box-shadow) that appears, counted once per element and kind. Zero
// would be an invisible focus (a11y): also red.
//   - the « Apprendre » field (LearnFromSite): its own ring;
//   - the scan dialog's URL field: its wrapper's :focus-within ring.
// The sensor's presence control: a planted outline on the focused input
// counts as a second frame (2).
import {
  ACCOUNTS,
  assert,
  capture,
  locale,
  newSession,
  ok,
  openBusinessTile,
  openScanDialog,
  runSuite,
  scanDialog,
  signIn,
  stubScan,
  waitUntil,
} from "./helpers";
import type { Locator } from "playwright-core";

type Frame = { el: string; kind: "outline" | "ring" };

/** The focus frames of `input`'s group (it + ancestors up to `stop`): what appears when it takes focus. */
async function focusFrames(input: Locator, stop: string): Promise<Frame[]> {
  return input.evaluate(async (el, stopSel) => {
    const chain: Element[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
      chain.push(n);
      if (n.matches(stopSel)) break;
    }
    const read = () =>
      chain.map((e) => {
        const s = getComputedStyle(e);
        const outline = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0 && !/rgba\([^)]*,\s*0\)$/.test(s.outlineColor) && s.outlineColor !== "transparent";
        return { outline, shadow: s.boxShadow };
      });
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    (document.activeElement as HTMLElement | null)?.blur();
    await frame();
    const before = read();
    (el as HTMLElement).focus();
    await frame();
    const after = read();
    const name = (e: Element) => `${e.tagName.toLowerCase()}.${String(e.getAttribute("class") ?? "").split(/\s+/).slice(0, 3).join(".")}`;
    const out: { el: string; kind: "outline" | "ring" }[] = [];
    after.forEach((a, k) => {
      if (a.outline && !before[k].outline) out.push({ el: name(chain[k]), kind: "outline" });
      if (a.shadow !== before[k].shadow && a.shadow !== "none") out.push({ el: name(chain[k]), kind: "ring" });
    });
    return out;
  }, stop);
}
const show = (f: Frame[]) => f.map((x) => `${x.kind} on ${x.el}`).join(" + ") || "none";

void runSuite(async () => {
  const L = locale("fr");
  const { context, page } = await newSession("fr", 390);
  await signIn(page, "fr", ACCOUNTS["url-field-focus"][0]);
  const stub = await stubScan(page);
  await openBusinessTile(page, L);

  // ── The « Apprendre » field ─────────────────────────────────────────────
  const learnInput = page.locator('input[autocomplete="url"]').first();
  await learnInput.scrollIntoViewIfNeeded();
  const card = "div.rounded-2xl";

  // Presence: a planted outline on the focused field is seen as a 2nd frame.
  const style = await page.addStyleTag({ content: 'input[autocomplete="url"]:focus { outline: 2px solid red !important; }' });
  const planted = await focusFrames(learnInput, card);
  assert.equal(planted.length, 2, `the sensor must see a planted outline as a second frame (saw ${show(planted)})`);
  ok(`presence: a planted outline → 2 frames (${show(planted)})`);
  await style.evaluate((s) => (s as Element).remove());

  const learn = await focusFrames(learnInput, card);
  await capture(page, "learn-field-focused");
  assert.equal(learn.length, 1, `« ${L.KB.learnTitle} » field focused: expected exactly one focus frame, saw ${show(learn)}`);
  ok(`« ${L.KB.learnTitle} » field: exactly one focus frame (${show(learn)})`);

  // ── The scan dialog's URL field ─────────────────────────────────────────
  await learnInput.fill("https://example.com");
  await openScanDialog(page, L, stub);
  const dialogInput = scanDialog(page).locator('input[autocomplete="url"]');
  await waitUntil("the dialog's URL field", () => dialogInput.isVisible());
  const inDialog = await focusFrames(dialogInput, '[role="dialog"]');
  await capture(page, "dialog-field-focused");
  assert.equal(inDialog.length, 1, `the scan dialog's URL field focused: expected exactly one focus frame, saw ${show(inDialog)}`);
  ok(`scan dialog URL field: exactly one focus frame (${show(inDialog)})`);
  await context.close();
});

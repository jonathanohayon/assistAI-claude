// ONE FOCUS FRAME ON THE URL FIELD (the VP saw a double frame: a ring plus a
// squarer pink outline, the global `*:focus-visible` outline in globals.css,
// which is unlayered and so beats every outline-none utility). fr + he × 390.
// Focused, the field's group (the input and its ancestors up to its card /
// the dialog) shows EXACTLY ONE focus frame: an outline that appears, or a
// ring (box-shadow) that appears, counted once per element and kind. Zero
// would be an invisible focus (a11y): also red. The ONE focus definition
// (app/globals.css: a teal outline + its white band, drawn on the same
// element) is ONE frame by construction: an outline in the token teal with
// the 2px white band in the same element's box-shadow counts once.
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
  type Locale,
} from "./helpers";
import type { Locator } from "playwright-core";

const LOCALES: Locale[] = ["fr", "he"];

type Frame = { el: string; kind: "outline" | "ring" | "definition" };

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
        return { outline, colour: s.outlineColor, shadow: s.boxShadow };
      });
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    (document.activeElement as HTMLElement | null)?.blur();
    await frame();
    const before = read();
    (el as HTMLElement).focus();
    await frame();
    const after = read();
    const name = (e: Element) => `${e.tagName.toLowerCase()}.${String(e.getAttribute("class") ?? "").split(/\s+/).slice(0, 3).join(".")}`;
    const out: { el: string; kind: "outline" | "ring" | "definition" }[] = [];
    after.forEach((a, k) => {
      const newOutline = a.outline && !before[k].outline;
      const newRing = a.shadow !== before[k].shadow && a.shadow !== "none";
      if (newOutline && newRing && a.colour === "rgb(14, 116, 144)" && a.shadow.includes("rgb(255, 255, 255) 0px 0px 0px 2px")) {
        out.push({ el: name(chain[k]), kind: "definition" });
        return;
      }
      if (newOutline) out.push({ el: name(chain[k]), kind: "outline" });
      if (newRing) out.push({ el: name(chain[k]), kind: "ring" });
    });
    return out;
  }, stop);
}
const show = (f: Frame[]) => f.map((x) => `${x.kind} on ${x.el}`).join(" + ") || "none";

void runSuite(async () => {
  for (const [i, l] of LOCALES.entries()) {
    const L = locale(l);
    const { context, page } = await newSession(l, 390);
    await signIn(page, l, ACCOUNTS["url-field-focus"][i]);
    const stub = await stubScan(page);
    await openBusinessTile(page, L);

    // ── The « Apprendre » field ───────────────────────────────────────────
    const learnInput = page.locator('input[autocomplete="url"]').first();
    await learnInput.scrollIntoViewIfNeeded();
    const card = "div.rounded-2xl";

    // Presence: a planted outline on the focused field is seen as a 2nd frame.
    const style = await page.addStyleTag({ content: 'input[autocomplete="url"]:focus { outline: 2px solid red !important; }' });
    const planted = await focusFrames(learnInput, card);
    assert.equal(planted.length, 2, `${l}: the sensor must see a planted outline as a second frame (saw ${show(planted)})`);
    ok(`${l}: presence: a planted outline → 2 frames (${show(planted)})`);
    await style.evaluate((s) => (s as Element).remove());

    const learn = await focusFrames(learnInput, card);
    await capture(page, `${l}-learn-field-focused`);
    assert.equal(learn.length, 1, `${l}: « ${L.KB.learnTitle} » field focused: expected exactly one focus frame, saw ${show(learn)}`);
    ok(`${l}: « ${L.KB.learnTitle} » field: exactly one focus frame (${show(learn)})`);

    // ── The scan dialog's URL field ───────────────────────────────────────
    await learnInput.fill("https://example.com");
    await openScanDialog(page, L, stub);
    const dialogInput = scanDialog(page).locator('input[autocomplete="url"]');
    await waitUntil(`${l}: the dialog's URL field`, () => dialogInput.isVisible());
    const inDialog = await focusFrames(dialogInput, '[role="dialog"]');
    await capture(page, `${l}-dialog-field-focused`);
    assert.equal(inDialog.length, 1, `${l}: the scan dialog's URL field focused: expected exactly one focus frame, saw ${show(inDialog)}`);
    ok(`${l}: scan dialog URL field: exactly one focus frame (${show(inDialog)})`);
    await context.close();
  }
});

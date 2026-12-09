// THE SCAN DIALOG IS A MODAL DIALOG (lib/use-modal-dialog.ts). fr + he × 1280.
// Opened from « Apprendre » (the Learn field's button; the stubbed scan
// answers, the dialog is back on its input step):
//   - named by its title (aria-labelledby), aria-modal;
//   - focus is inside on open;
//   - 10 Tabs, then 10 Shift+Tabs: focus never leaves the dialog, and it
//     MOVES (at least 2 distinct controls seen each way: not stuck);
//   - Escape closes it, and focus is back on « Apprendre »;
//   - opened again, the X closes it and focus is back on « Apprendre » too.
// The sensor « focus is inside the dialog » is shown to see a presence
// first: focus on « Apprendre » (outside) reads false.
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
  scanClose,
  scanDialog,
  signIn,
  stubScan,
  until,
  waitUntil,
  type Locale,
} from "./helpers";
import type { Page } from "playwright-core";

const LOCALES: Locale[] = ["fr", "he"];

/** Where focus is: inside a [role=dialog]?, plus a short name of the element. */
const focusState = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    const name = a ? `${a.tagName.toLowerCase()}${a.getAttribute("aria-label") ? `[${a.getAttribute("aria-label")}]` : ""}${a.textContent?.trim() ? `"${a.textContent.trim().slice(0, 24)}"` : ""}${a.getAttribute("placeholder") ? `(${a.getAttribute("placeholder")})` : ""}` : "none";
    return { inside: !!a?.closest('[role="dialog"]'), name };
  });

void runSuite(async () => {
  for (const [i, l] of LOCALES.entries()) {
    const L = locale(l);
    const { context, page } = await newSession(l, 1280);
    await signIn(page, l, ACCOUNTS["scan-dialog-a11y"][i]);
    const stub = await stubScan(page);
    await openBusinessTile(page, L);
    const learn = page.getByRole("button", { name: L.KB.learnCta, exact: true }).first();
    const learnFocused = () => learn.evaluate((el) => el === document.activeElement);

    // Presence: focus outside a dialog reads « not inside ».
    await page.locator('input[autocomplete="url"]').first().fill("https://example.com");
    await learn.focus();
    const outside = await focusState(page);
    assert.equal(outside.inside, false, `${l}: the sensor must read focus on « ${L.KB.learnCta} » as outside a dialog (${outside.name})`);
    ok(`${l}: presence: focus on « ${L.KB.learnCta} » reads outside (${outside.name})`);

    await openScanDialog(page, L, stub);
    const dialog = scanDialog(page);
    assert.equal(await dialog.getAttribute("aria-modal"), "true", `${l}: aria-modal`);
    const labelledBy = await dialog.getAttribute("aria-labelledby");
    assert.ok(labelledBy, `${l}: the dialog has no aria-labelledby`);
    const title = (await page.locator(`[id="${labelledBy}"]`).textContent())?.trim();
    assert.equal(title, L.WS.title, `${l}: aria-labelledby must name the dialog by its title`);
    ok(`${l}: role=dialog, aria-modal, named « ${title} »`);

    await waitUntil(`${l}: focus inside the dialog after it opened`, async () => (await focusState(page)).inside);
    ok(`${l}: focus is inside on open (${(await focusState(page)).name})`);
    await capture(page, `${l}-open-focus`);

    for (const [key, label] of [["Tab", "Tab"], ["Shift+Tab", "Shift+Tab"]] as const) {
      const seen = new Set<string>();
      for (let n = 1; n <= 10; n++) {
        await page.keyboard.press(key);
        const s = await focusState(page);
        assert.ok(s.inside, `${l}: ${label} #${n} took focus out of the dialog (to ${s.name})`);
        seen.add(s.name);
      }
      assert.ok(seen.size >= 2, `${l}: ${label} never moved focus (stuck on ${[...seen].join(", ")})`);
      ok(`${l}: 10 × ${label} stay inside the dialog, over ${seen.size} controls (${[...seen].join(" · ")})`);
    }

    await page.keyboard.press("Escape");
    await until(`${l}: the dialog to close on Escape`, dialog.waitFor({ state: "detached" }));
    await waitUntil(`${l}: focus back on « ${L.KB.learnCta} » after Escape`, learnFocused);
    ok(`${l}: Escape closes the dialog; focus is back on « ${L.KB.learnCta} »`);

    // The X path returns focus the same way.
    await page.locator('input[autocomplete="url"]').first().fill("https://example.com");
    await openScanDialog(page, L, stub);
    await scanClose(page, L).click();
    await until(`${l}: the dialog to close on the X`, dialog.waitFor({ state: "detached" }));
    await waitUntil(`${l}: focus back on « ${L.KB.learnCta} » after the X`, learnFocused);
    ok(`${l}: the X closes the dialog; focus is back on « ${L.KB.learnCta} »`);
    await context.close();
  }
});

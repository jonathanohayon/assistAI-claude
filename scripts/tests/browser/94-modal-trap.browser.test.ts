// THE TWO b1 MODALS TRAP THE KEYBOARD AND SHUT THE PAGE BEHIND (VP 15/12,
// lib/use-modal-dialog.ts + lib/modal-inert.ts). fr × 1280, on the run's
// engine (Chromium by default; `--engine webkit` runs the same checks with
// Option-Tab, helpers.ts TAB_KEY).
//   (a) the sign-in « already registered » notice (/fr/login?notice=exists,
//       public: no account): EVERY run;
//   (b) the billing payment dialog: only with --plan-checkout-base-url (an app
//       with PLAN_CHECKOUT=on: prod leaves it unset, so the dialog cannot open
//       on the run's app); its create-payment POST is answered in-page
//       (nothing reaches HYP). Without it: "not measured", said.
// Each modal:
//   - named by its title (aria-labelledby), aria-modal;
//   - focus inside on open (on its first control);
//   - 10 Tabs then 10 Shift+Tabs: focus never leaves the dialog;
//   - the page behind is inert (`el.closest('[inert]')`: out of Tab's and the
//     accessibility tree's reach), and live again after close;
//   - Escape closes it; focus is back on its trigger.
// Presence first: the same sensors read the page as live / focus outside
// before the modal is there.
// One capture (--captures only): the focus ring on the first control.
import { readFileSync } from "node:fs";
import path from "node:path";

import type { ElementHandle, Locator, Page } from "playwright-core";

import { ACCOUNTS, BASE, ENGINE, SHIFT_TAB_KEY, TAB_KEY, assert, capture, locale, newSession, ok, runSuite, signIn, until, waitUntil } from "./helpers";

const MODAL = '[role="dialog"][aria-modal="true"]';
const secs = (t: number) => `${((Date.now() - t) / 1000).toFixed(1)}s`;

/** Where focus is: inside the modal?, on <body>?, plus a short name. */
const focusState = (page: Page) =>
  page.evaluate((sel) => {
    const a = document.activeElement;
    const name = a ? `${a.tagName.toLowerCase()}${a.getAttribute("aria-label") ? `[${a.getAttribute("aria-label")}]` : ""}${a.textContent?.trim() ? `"${a.textContent.trim().slice(0, 24)}"` : ""}` : "none";
    return { inside: !!a?.closest(sel), body: a === document.body, name };
  }, MODAL);

/** Whether the element sits in an inert subtree (out of Tab's and the a11y tree's reach). */
const isInert = (el: ElementHandle) => el.evaluate((e) => !!(e as Element).closest("[inert]"));
const inertCount = (page: Page) => page.evaluate(() => document.querySelectorAll("[inert]").length);

/** The checks every modal gets, once it is open. Returns after Escape closed it. */
async function proveModal(page: Page, what: string, dialog: Locator, background: ElementHandle, expect: { title: string; firstControl: string; minControls: number }): Promise<void> {
  assert.equal(await dialog.getAttribute("aria-modal"), "true", `${what}: aria-modal`);
  const labelledBy = await dialog.getAttribute("aria-labelledby");
  assert.ok(labelledBy, `${what}: no aria-labelledby`);
  const title = (await page.locator(`[id="${labelledBy}"]`).textContent())?.trim();
  assert.equal(title, expect.title, `${what}: aria-labelledby must name the dialog by its title`);
  ok(`${what}: role=dialog, aria-modal, named « ${title} »`);

  await waitUntil(`${what}: focus inside the dialog on open`, async () => (await focusState(page)).inside);
  const onOpen = await focusState(page);
  assert.ok(onOpen.name.includes(expect.firstControl), `${what}: focus on open must be on « ${expect.firstControl} », is on ${onOpen.name}`);
  ok(`${what}: focus is inside on open, on ${onOpen.name}`);

  // The page behind: inert while open (the sensor read it live before, see the presence lines).
  await waitUntil(`${what}: the page behind to be inert`, () => isInert(background));
  ok(`${what}: the page behind is inert (${await inertCount(page)} inert subtrees): out of Tab's and the accessibility tree's reach`);

  // The focus ring on the first control: one Tab from it (keyboard modality), wrapped back to it when it is the only one.
  await page.keyboard.press(TAB_KEY);
  await page.keyboard.press(SHIFT_TAB_KEY);
  await capture(page, `${what.replace(/\W+/g, "-")}-first-control-focus-${ENGINE}`);

  for (const [key, label] of [[TAB_KEY, "Tab"], [SHIFT_TAB_KEY, "Shift+Tab"]] as const) {
    const seen = new Set<string>();
    for (let n = 1; n <= 10; n++) {
      await page.keyboard.press(key);
      const s = await focusState(page);
      assert.ok(s.inside, `${what}: ${label} #${n} (${key}) took focus out of the dialog (to ${s.name})`);
      seen.add(s.name);
    }
    assert.ok(seen.size >= expect.minControls, `${what}: ${label} saw ${seen.size} controls (${[...seen].join(", ")}), expected >= ${expect.minControls}`);
    ok(`${what}: 10 × ${label} (${key}) stay inside the dialog, over ${seen.size} control(s) (${[...seen].join(" · ")})`);
  }

  await page.keyboard.press("Escape");
  await until(`${what}: the dialog to close on Escape`, dialog.waitFor({ state: "detached" }));
  await waitUntil(`${what}: the page behind live again`, async () => !(await isInert(background)) && (await inertCount(page)) === 0);
  ok(`${what}: Escape closes it; the page behind is live again (no [inert] left)`);
}

void runSuite(async () => {
  const L = locale("fr");

  // ── (a) The sign-in « already registered » notice ──────────────────────
  {
    const t = Date.now();
    const { context, page } = await newSession("fr", 1280);
    // Every focusin target, in order: the notice opens on load (a redirect, no
    // button), so its « trigger » is whatever had focus before it took focus.
    await context.addInitScript(`(() => {
      globalThis.__focusTrail = [];
      document.addEventListener("focusin", (e) => globalThis.__focusTrail.push(e.target), true);
    })();`);
    const email = page.locator('input[name="email"]');

    // Presence: without the notice, the sensors read the sign-in page live and focus outside a modal.
    await page.goto(`${BASE()}/fr/login`);
    await until("the sign-in email field", email.waitFor());
    assert.equal(await isInert(await email.elementHandle()), false, "presence: the email field must read live without a modal");
    assert.equal((await focusState(page)).inside, false, "presence: focus must read outside a modal without one");
    ok("presence: without the notice the sign-in page reads live (no [inert]) and focus reads outside a modal");

    await page.goto(`${BASE()}/fr/login?notice=exists`);
    const dialog = page.locator(MODAL);
    await until("the « already registered » notice", dialog.waitFor());
    await proveModal(page, "sign-in notice", dialog, await email.elementHandle(), { title: L.LG.alreadyRegisteredTitle, firstControl: L.LG.alreadyRegisteredOk, minControls: 1 });

    // Focus back on what had it before the notice took it (the sign-in page's autoFocus email
    // field when it got there first), else on <body>: never lost inside a removed dialog.
    const back = await page.evaluate((sel) => {
      const trail = (globalThis as unknown as { __focusTrail: Element[] }).__focusTrail;
      const firstIn = trail.findIndex((el) => !!el.closest(sel));
      const before = trail.slice(0, firstIn < 0 ? trail.length : firstIn).filter((el) => el.isConnected);
      const expected = before.at(-1) ?? document.body;
      const a = document.activeElement;
      return { same: a === expected, expected: expected === document.body ? "body" : `${expected.tagName.toLowerCase()}[name=${expected.getAttribute("name")}]`, active: a ? `${a.tagName.toLowerCase()}[name=${a.getAttribute("name")}]` : "none" };
    }, MODAL);
    assert.ok(back.same, `sign-in notice: after Escape focus must be back on ${back.expected}, is on ${back.active}`);
    ok(`sign-in notice: focus is back on what had it before the notice (${back.expected})`);
    await context.close();
    console.log(`timing: modal-trap · sign-in notice ${secs(t)}`);
  }

  // ── (b) The billing payment dialog (PLAN_CHECKOUT=on app only) ─────────
  const checkoutBase = (process.env.BROWSER_PLAN_CHECKOUT_BASE_URL ?? "").replace(/\/$/, "");
  if (!checkoutBase) {
    console.log("billing payment dialog: not measured (PLAN_CHECKOUT is unset in prod, the dialog cannot open on this app; run with --plan-checkout-base-url)");
    return;
  }
  {
    const t = Date.now();
    const B = (JSON.parse(readFileSync(path.resolve(__dirname, "..", "..", "..", "messages", "fr.json"), "utf8")) as Record<string, Record<string, string>>).DashboardBilling;
    const { context, page } = await newSession("fr", 1280);
    await signIn(page, "fr", ACCOUNTS["modal-trap"][0], undefined, checkoutBase);
    // The payment's POST never reaches the server's HYP path: answered here.
    let posts = 0;
    await page.route("**/api/dashboard/hyp/create-payment", (route) => {
      posts++;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ error: "mock" }) });
    });
    await page.goto(`${checkoutBase}/fr/dashboard/billing`);
    const upgrade = page.getByRole("button", { name: new RegExp(`^${B.planUpgradeCta.replace("{plan}", ".+")}$`) }).first();
    await until("a plan's upgrade button (PLAN_CHECKOUT=on)", upgrade.waitFor());
    const dialog = page.locator(MODAL);
    // The opener as an element: its label turns to « processing » while the dialog is open.
    const opener = await upgrade.elementHandle();

    // Presence: before it opens, the opener reads live and focus outside a modal.
    assert.equal(await isInert(opener), false, "presence: the upgrade button must read live without a modal");
    ok("presence: before the dialog the billing page reads live (no [inert])");

    await opener.click(); // a pointer press: Safari's path (it does not focus a clicked button)
    await until("the payment dialog", dialog.waitFor());
    await waitUntil("the routed create-payment POST", () => posts > 0);
    await proveModal(page, "billing payment dialog", dialog, opener, { title: (await dialog.locator("h3").first().textContent())?.trim() ?? "", firstControl: B.close, minControls: 2 });
    await waitUntil("billing payment dialog: focus back on the upgrade button", () => opener.evaluate((el) => el === document.activeElement));
    ok("billing payment dialog: focus is back on the upgrade button that opened it");
    await context.close();
    console.log(`timing: modal-trap · billing payment dialog ${secs(t)}`);
  }
});

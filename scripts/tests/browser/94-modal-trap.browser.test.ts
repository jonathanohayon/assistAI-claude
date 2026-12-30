// THE MODALS ON useModalDialog TRAP THE KEYBOARD AND SHUT THE PAGE BEHIND
// (VP 15/12, lib/use-modal-dialog.ts + lib/modal-inert.ts), on the run's
// engine (Chromium by default, or `--engine webkit`). The trap loops press a
// PLAIN Tab / Shift+Tab on every engine: the trap handles every Tab itself,
// so WebKit's plain Tab (Safari's default, which skips buttons and links) is
// exactly the user it must win. Option-Tab (helpers.ts TAB_KEY) is for the
// PAGE's own Tab order only, never for a trap.
//   (a) the sign-in « already registered » notice (/fr/login?notice=exists,
//       public: no account), fr × 1280: EVERY run;
//   (c) the dashboard's mobile menu (components/dashboard/DashboardSidebar.tsx,
//       b2), fr × 390, a real CUSTOMER session (ACCOUNTS["modal-trap"],
//       read-only: the sign-in lands on the dashboard, no extra page load):
//       EVERY run. Its « Menu » button is part of the inert page while open;
//   (d) + (e), EVERY run, ONE admin session (ACCOUNTS.admin, shared,
//       read-only) and ONE page load, fr × 390: the admin's view of
//       browser-33 (empty sheet, nothing saved),
//       /admin/users/<id>/my-agent?tile=business, holds both:
//       (d) the Business tile's centre drawer and service modal (b3: each
//           adds an EMPTY row that Escape drops; nothing is saved);
//       (e) the layout's persona-reset and company-sheet-clear confirmations
//           (b3: opened and cancelled by Escape, NO reset POST, counted);
//   Not reachable on the seed (unit-only, said, not measured): the campaigns
//   upsell (no opener under today's gates: suite 50's tripwire), the campaign
//   analytics (needs a campaign row), the connector delete dialog (needs
//   connect owned + a deletable connector).
//   (f) VP 17/12: the reception gate's DEFERRED variant (the trial could not
//       start yet), fr + he × 390, ACCOUNTS["trial-deferred"] (browser-37,
//       seeded deferred; read-only): EVERY run asserts its heading and that
//       it shows no plan card, no pay button and no status pill (presence: a
//       planted plan price inside the gate → RED); --captures adds the VP
//       shots vp390-<l>-trial-deferred-gate. Not a modal: no trap measured.
//       (f) also asserts its body matches its links: no link → the
//       NO-CONTACT body (the standalone run's app has no SUPPORT_WHATSAPP).
//   (g) VP 18/12: the same gate WITH a support contact, as prod shows it,
//       only on the support-contact app (scripts/lib/support-contact-app.mjs:
//       the same build, prod's switches + a MOCK SUPPORT_WHATSAPP; standalone
//       --support-contact-port, or --support-contact-base-url): fr + he × 390,
//       the with-contact body, ONE support button (Support.waLabel, a WhatsApp
//       link to the mock number), no plan card / pay button / pill (presence:
//       a planted plan price → RED); --captures adds
//       vp390-<l>-trial-deferred-gate-contact. Without that app: ONE
//       « skipped: … » line naming the flags.
//   (b) the billing payment dialog: only with --plan-checkout-base-url (an app
//       with PLAN_CHECKOUT=on: prod leaves it unset, so the dialog cannot open
//       on the run's app); its create-payment POST is answered in-page
//       (nothing reaches HYP), fr × 1280. Without it: "not measured", said.
// Each modal:
//   - named (by its title through aria-labelledby; the menu by aria-label), aria-modal;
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

import { SUPPORT_CONTACT_BASE_URL_FLAG, SUPPORT_CONTACT_ENV, SUPPORT_CONTACT_LINK_PREFIX, SUPPORT_CONTACT_PORT_FLAG } from "../../lib/support-contact-app.mjs";
import { ACCOUNTS, BASE, ENGINE, accountEmail, assert, capture, captureForReview, locale, newSession, ok, psql, runSuite, signIn, until, waitUntil } from "./helpers";

const MODAL = '[role="dialog"][aria-modal="true"]';
// The trap's keys: plain Tab on every engine (see the header).
const TRAP_TAB = "Tab";
const TRAP_SHIFT_TAB = "Shift+Tab";
const secs = (t: number) => `${((Date.now() - t) / 1000).toFixed(1)}s`;

/** Where focus is: inside the modal?, on <body>?, plus a short name. */
const focusState = (page: Page) =>
  page.evaluate((sel) => {
    const a = document.activeElement;
    const name = a ? `${a.tagName.toLowerCase()}${a.getAttribute("aria-label") ? `[${a.getAttribute("aria-label")}]` : ""}${a.textContent?.trim() ? `"${a.textContent.trim().slice(0, 24)}"` : ""}` : "none";
    return { inside: !!a?.closest(sel), body: a === document.body, name };
  }, MODAL);

/** null when the focused element is the topmost thing at its own centre; else a short name of what covers it. */
type Messages = Record<string, Record<string, string>>;
const messages = (l: "fr" | "he"): Messages => JSON.parse(readFileSync(path.resolve(__dirname, "..", "..", "..", "messages", `${l}.json`), "utf8")) as Messages;

/**
 * What the deferred gate's overlay shows: its heading and body, any plan card / pay button / status
 * pill text (`found`), a checkout notice or payment frame, and its links (text + href).
 */
const readDeferredGate = (page: Page, B: Record<string, string>) =>
  page.evaluate((B) => {
    const g = document.querySelector('[data-gate="deferred"]');
    const overlay = g?.closest(".fixed") ?? g;
    const tx = (overlay?.textContent ?? "").replace(/\s+/g, " ");
    const found = [B.gatePerMonth, B.gateSelect, B.monthly, B.annual, B.statusPaused, B.statusExpired, B.gatePausedHeading, B.gateHeading].filter((s) => s && tx.includes(s));
    return {
      heading: overlay?.querySelector("h2")?.textContent?.trim() ?? "",
      body: g?.querySelector("h2 + p")?.textContent?.trim() ?? "",
      found,
      checkout: !!overlay?.querySelector('[data-testid="checkout-closed"], iframe'),
      links: [...(g?.querySelectorAll("a") ?? [])].map((a) => ({ text: (a.textContent ?? "").trim(), href: a.getAttribute("href") ?? "" })),
    };
  }, B);

/** Presence for the plan-card sensor: a planted plan price inside the gate must be read; removed after. */
async function plantedPlanPriceSeen(page: Page, B: Record<string, string>): Promise<boolean> {
  await page.evaluate((s) => {
    const p = document.createElement("p");
    p.id = "planted-plan";
    p.textContent = `49 ${s}`;
    document.querySelector('[data-gate="deferred"]')?.appendChild(p);
  }, B.gatePerMonth);
  const planted = await readDeferredGate(page, B);
  await page.evaluate(() => document.getElementById("planted-plan")?.remove());
  return planted.found.includes(B.gatePerMonth);
}

/** The card fades in (motion, 0.35 s): a shot waits for it to stand still at full opacity. */
const deferredGateStill = (page: Page, what: string) =>
  waitUntil(`${what}: the deferred gate's card at full opacity`, () =>
    page.evaluate(() => {
      const card = document.querySelector('[data-gate="deferred"]')?.parentElement;
      return !!card && getComputedStyle(card).opacity === "1" && !card.getAnimations({ subtree: false }).some((a) => a.playState === "running");
    }),
  );

const focusedCoveredBy = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    if (!a || a === document.body) return "no focused element";
    const r = a.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (top && (top === a || a.contains(top))) return null;
    return top ? `${top.tagName.toLowerCase()}${top.closest("[data-sticky-header]") ? " (the sticky header)" : ""}` : "nothing (off screen)";
  });

/** Whether the element sits in an inert subtree (out of Tab's and the a11y tree's reach). */
const isInert = (el: ElementHandle) => el.evaluate((e) => !!(e as Element).closest("[inert]"));
const inertCount = (page: Page) => page.evaluate(() => document.querySelectorAll("[inert]").length);

/** The checks every modal gets, once it is open. Returns after Escape closed it. */
async function proveModal(page: Page, what: string, dialog: Locator, background: ElementHandle, expect: { title: string; nameBy?: "aria-labelledby" | "aria-label"; firstControl: string; minControls: number; coverPlant?: string }): Promise<void> {
  assert.equal(await dialog.getAttribute("aria-modal"), "true", `${what}: aria-modal`);
  const nameBy = expect.nameBy ?? "aria-labelledby";
  let title: string | undefined;
  if (nameBy === "aria-label") {
    title = (await dialog.getAttribute("aria-label"))?.trim();
  } else {
    const labelledBy = await dialog.getAttribute("aria-labelledby");
    assert.ok(labelledBy, `${what}: no aria-labelledby`);
    title = (await page.locator(`[id="${labelledBy}"]`).textContent())?.trim();
  }
  assert.equal(title, expect.title, `${what}: ${nameBy} must name the dialog`);
  ok(`${what}: role=dialog, aria-modal, named « ${title} » (${nameBy})`);

  await waitUntil(`${what}: focus inside the dialog on open`, async () => (await focusState(page)).inside);
  const onOpen = await focusState(page);
  assert.ok(onOpen.name.includes(expect.firstControl), `${what}: focus on open must be on « ${expect.firstControl} », is on ${onOpen.name}`);
  ok(`${what}: focus is inside on open, on ${onOpen.name}`);
  // The focused first control is SEEN: the topmost element at its centre is the control itself (15/12: the mobile
  // menu's close button had focus while the sticky header painted over it). Presence: a planted cover → RED.
  assert.equal(await focusedCoveredBy(page), null, `${what}: the focused « ${expect.firstControl} » is covered by ${await focusedCoveredBy(page)}`);
  if (expect.coverPlant) {
    const tag = await page.addStyleTag({ content: expect.coverPlant });
    const coveredBy = await focusedCoveredBy(page);
    await tag.evaluate((el) => (el as Element).remove());
    assert.ok(coveredBy, `presence: a planted cover (${expect.coverPlant}) must hide the focused control from the sensor`);
    ok(`${what}: the focused « ${expect.firstControl} » is visible (topmost at its centre); presence: a planted cover → RED (${coveredBy})`);
  } else ok(`${what}: the focused « ${expect.firstControl} » is visible (topmost at its centre)`);

  // The page behind: inert while open (the sensor read it live before, see the presence lines).
  await waitUntil(`${what}: the page behind to be inert`, () => isInert(background));
  ok(`${what}: the page behind is inert (${await inertCount(page)} inert subtrees): out of Tab's and the accessibility tree's reach`);

  // The focus ring on the first control: one Tab from it (keyboard modality), wrapped back to it when it is the only one.
  await page.keyboard.press(TRAP_TAB);
  await page.keyboard.press(TRAP_SHIFT_TAB);
  // The focused first control SHOWS a focus sign (15/12: the mobile menu's controls had :focus-visible but no sign:
  // `outline-none` + ring classes that computed to transparent). A solid outline or a non-transparent box-shadow layer.
  const focusSign = () =>
    page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a) return { ok: false, why: "no focused element" };
      const cs = getComputedStyle(a);
      // The repo's ONE focus sign IS the outline (app/globals.css: the teal outline + a white band shadow). A shadow
      // alone does not count: the white band is invisible on a white panel (measured 15/12).
      const transparent = /rgba\([^)]*,\s*0\)|transparent/.test(cs.outlineColor);
      const outline = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0 && !transparent;
      return { ok: a.matches(":focus-visible") && outline, why: `:focus-visible ${a.matches(":focus-visible")}, outline ${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}` };
    });
  const sign = await focusSign();
  assert.ok(sign.ok, `${what}: the focused « ${expect.firstControl} » shows NO focus sign (${sign.why})`);
  {
    const tag = await page.addStyleTag({ content: "*:focus-visible{outline:none !important;box-shadow:none !important}" });
    const planted = await focusSign();
    await tag.evaluate((el) => (el as Element).remove());
    assert.equal(planted.ok, false, `presence: a planted « no outline, no shadow » must read as NO focus sign (${planted.why})`);
  }
  ok(`${what}: the focused « ${expect.firstControl} » shows its focus sign (${sign.why}); presence: no outline + no shadow → RED`);
  await capture(page, `${what.replace(/\W+/g, "-")}-first-control-focus-${ENGINE}`);

  for (const [key, label] of [[TRAP_TAB, "Tab"], [TRAP_SHIFT_TAB, "Shift+Tab"]] as const) {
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

  // ── (c) The dashboard's mobile menu (fr × 390, signed in) ──────────────
  {
    const t = Date.now();
    const { context, page } = await newSession("fr", 390);
    // The sign-in lands on the dashboard: the menu button is there, no second page load.
    await signIn(page, "fr", ACCOUNTS["modal-trap"][0]);
    const toggle = page.locator('button[aria-controls="dashboard-drawer"]');
    await until("the dashboard's « Menu » button at 390", toggle.waitFor());
    const opener = await toggle.elementHandle();
    const dialog = page.locator(`#dashboard-drawer${MODAL}`);

    // Presence: before it opens, the button reads live, no [inert] anywhere, focus outside a modal.
    assert.equal(await isInert(opener), false, "presence: the « Menu » button must read live without the menu");
    assert.equal(await inertCount(page), 0, "presence: no [inert] on the dashboard without the menu");
    assert.equal((await focusState(page)).inside, false, "presence: focus must read outside a modal without the menu");
    ok("presence: before the menu the dashboard reads live (no [inert]) and focus reads outside a modal");

    await opener.click(); // a pointer press: Safari's path (it does not focus a clicked button)
    await until("the mobile menu", dialog.waitFor());
    assert.equal(await toggle.getAttribute("aria-expanded"), "true", "mobile menu: the « Menu » button says expanded while open");
    // The « Menu » button is the background here: inert under the overlay while the menu is open.
    await proveModal(page, "dashboard mobile menu", dialog, opener, { title: L.NAV.navLabel, nameBy: "aria-label", firstControl: L.NAV.closeMenu, minControls: 5, coverPlant: "#dashboard-drawer::before{content:\"\";position:fixed;inset:0;z-index:2147483647}" });
    await waitUntil("mobile menu: focus back on the « Menu » button", () => opener.evaluate((el) => el === document.activeElement));
    assert.equal(await toggle.getAttribute("aria-expanded"), "false", "mobile menu: the « Menu » button says collapsed after close");
    ok("dashboard mobile menu: focus is back on the « Menu » button that opened it (aria-expanded false)");
    await context.close();
    console.log(`timing: modal-trap · (c) dashboard mobile menu ${secs(t)}`);
  }

  // ── (d) + (e): ONE admin session, ONE page (fr × 390) ───────────────────
  // /admin/users/<browser-33>/my-agent?tile=business holds both: the Business tile's centre drawer
  // and service modal, and the layout's two admin confirmations. One sign-in, one page load.
  {
    const t = Date.now();
    const { context, page } = await newSession("fr", 390);
    // The page's id: browser-33, the modal-trap account (its sheet is empty, nothing is ever saved).
    const tenantId = psql("select id from users where email = :'e';", { e: accountEmail(ACCOUNTS["modal-trap"][0]) });
    assert.ok(tenantId, "the modal-trap account's id");
    await signIn(page, "fr", ACCOUNTS.admin[0]);
    // The rows (d) adds stay unsaved (Escape drops an empty one); closing the page accepts « leave? ».
    page.on("dialog", (d) => void (d.type() === "beforeunload" ? d.accept() : d.dismiss()));
    let resets = 0;
    page.on("request", (r) => {
      if (r.method() === "POST" && /\/reset-(persona|company-sheet)/.test(r.url())) resets++;
    });
    await page.goto(`${BASE()}/admin/users/${tenantId}/my-agent?tile=business`);

    // (d) The Business tile's centre drawer and service modal (b3).
    await page.getByRole("button", { name: L.KB.fillByHand, exact: true }).first().click();
    for (const [what, label, title] of [
      ["centre drawer", L.KB.addLocation, L.DC.businessDrawerTitleNew],
      ["service modal", L.KB.addService, L.DC.businessModalServiceTitleNew],
    ] as const) {
      const opener = await page.getByRole("button", { name: label, exact: false }).first().elementHandle();
      await opener.click();
      await proveModal(page, what, page.locator(MODAL), opener, { title, firstControl: "input", minControls: 4 });
      await waitUntil(`${what}: focus back on « ${label} »`, () => opener.evaluate((el) => el === document.activeElement));
      ok(`${what}: focus is back on « ${label} » that opened it`);
    }

    // (e) The layout's two admin confirmations (b3): opened and cancelled, never confirmed.
    for (const [what, label, titleId] of [
      ["persona reset confirmation", "Réinitialiser la persona", "persona-reset-title"],
      ["company-sheet clear confirmation", "Vider la fiche entreprise", "company-sheet-reset-title"],
    ] as const) {
      const opener = await page.getByRole("button", { name: label, exact: true }).elementHandle();
      await opener.click(); // a pointer press: Safari's path
      const dialog = page.locator(`${MODAL}[aria-labelledby="${titleId}"]`);
      const title = (await page.locator(`[id="${titleId}"]`).textContent())?.trim() ?? "";
      assert.ok(title.startsWith(`${label} ?`), `${what}: its title (${title})`);
      await proveModal(page, what, dialog, opener, { title, firstControl: "Annuler", minControls: 2 });
      await waitUntil(`${what}: focus back on « ${label} »`, () => opener.evaluate((el) => el === document.activeElement));
      ok(`${what}: focus is back on « ${label} » that opened it`);
    }
    assert.equal(resets, 0, "no reset POST: the confirmations were only opened and cancelled");
    ok("admin confirmations: no reset POST sent (opened and cancelled only)");
    await context.close();
    console.log(`timing: modal-trap · (d)+(e) admin page: centre drawer + service modal + 2 confirmations ${secs(t)}`);
  }

  // ── (f) The reception gate's DEFERRED variant (fr + he × 390) ──────────
  {
    const t = Date.now();
    for (const l of ["fr", "he"] as const) {
      const B = messages(l).DashboardBilling;
      const { context, page } = await newSession(l, 390);
      await signIn(page, l, ACCOUNTS["trial-deferred"][0]);
      if (!/\/dashboard(\/|$)/.test(new URL(page.url()).pathname)) await page.goto(`${BASE()}/${l}/dashboard`);
      const gate = page.locator('[data-gate="deferred"]');
      await until(`${l}: the deferred gate`, gate.waitFor());
      const r = await readDeferredGate(page, B);
      assert.equal(r.heading, B.gateDeferredHeading, `${l}: the deferred gate's heading`);
      assert.deepEqual(r.found, [], `${l}: the deferred gate shows no plan card / pay button / status pill (${r.found.join(" · ")})`);
      assert.equal(r.checkout, false, `${l}: no checkout notice, no payment frame`);
      // Never « contact us » without a way to: no link → the no-contact body. The standalone run's app has no
      // SUPPORT_WHATSAPP (this branch); an already-started app may have one ((g) proves that branch's sensor).
      if (r.links.length === 0) assert.equal(r.body, B.gateDeferredBodyNoContact, `${l}: without a support link, the no-contact body`);
      else assert.equal(r.body, B.gateDeferredBody, `${l}: with a support link (${r.links.length}), the with-contact body`);
      assert.ok(await plantedPlanPriceSeen(page, B), `presence ${l}: a planted plan price must be seen`);
      ok(`${l} 390: the deferred gate reads « ${r.heading} », ${r.links.length ? "the with-contact body + its link" : "the no-contact body, no link"}, no plan card, no pay button, no pill; presence: a planted plan price → RED`);
      await deferredGateStill(page, l);
      await captureForReview(page, `vp390-${l}-trial-deferred-gate`);
      await context.close();
    }
    console.log(`timing: modal-trap · (f) deferred trial gate fr + he ${secs(t)}`);
  }

  // ── (g) The same gate WITH a support contact (support-contact app only) ─
  const contactBase = (process.env[SUPPORT_CONTACT_ENV] ?? "").replace(/\/$/, "");
  if (!contactBase) {
    console.log(`deferred gate with a support contact: skipped: the run's app has no SUPPORT_WHATSAPP (run with ${SUPPORT_CONTACT_PORT_FLAG} <port>, or ${SUPPORT_CONTACT_BASE_URL_FLAG} <url> with --base-url)`);
  } else {
    const t = Date.now();
    const waPrefix = SUPPORT_CONTACT_LINK_PREFIX;
    for (const l of ["fr", "he"] as const) {
      const M = messages(l);
      const B = M.DashboardBilling;
      const { context, page } = await newSession(l, 390);
      await signIn(page, l, ACCOUNTS["trial-deferred"][0], undefined, contactBase);
      if (!/\/dashboard(\/|$)/.test(new URL(page.url()).pathname)) await page.goto(`${contactBase}/${l}/dashboard`);
      await until(`${l} (support contact): the deferred gate`, page.locator('[data-gate="deferred"]').waitFor());
      const r = await readDeferredGate(page, B);
      assert.equal(r.heading, B.gateDeferredHeading, `${l} (support contact): the deferred gate's heading`);
      assert.equal(r.body, B.gateDeferredBody, `${l} (support contact): the WITH-contact body`);
      assert.equal(r.links.length, 1, `${l} (support contact): ONE link in the gate (${JSON.stringify(r.links)})`);
      assert.equal(r.links[0].text, M.Support.waLabel, `${l} (support contact): the support button's label`);
      assert.ok(r.links[0].href.startsWith(waPrefix), `${l} (support contact): the button's href is the WhatsApp link to the mock number (${r.links[0].href.slice(0, waPrefix.length + 8)}…)`);
      await until(`${l} (support contact): the support button visible`, page.locator('[data-gate="deferred"] a').waitFor({ state: "visible" }));
      assert.deepEqual(r.found, [], `${l} (support contact): no plan card / pay button / status pill (${r.found.join(" · ")})`);
      assert.equal(r.checkout, false, `${l} (support contact): no checkout notice, no payment frame`);
      assert.ok(await plantedPlanPriceSeen(page, B), `presence ${l} (support contact): a planted plan price must be seen`);
      ok(`${l} 390 (support contact): the deferred gate reads « ${r.body} » + ONE button « ${r.links[0].text} » → WhatsApp <mock number>, no plan card, no pay button, no pill; presence: a planted plan price → RED`);
      await deferredGateStill(page, `${l} (support contact)`);
      await captureForReview(page, `vp390-${l}-trial-deferred-gate-contact`);
      await context.close();
    }
    console.log(`timing: modal-trap · (g) deferred trial gate with a support contact fr + he ${secs(t)}`);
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
    const opener = await upgrade.elementHandle();

    // Presence: before it opens, the opener reads live and focus outside a modal.
    assert.equal(await isInert(opener), false, "presence: the upgrade button must read live without a modal");
    ok("presence: before the dialog the billing page reads live (no [inert])");

    await opener.click(); // a pointer press: Safari's path (it does not focus a clicked button)
    await until("the payment dialog", dialog.waitFor());
    // The order is created by « Pay », not by opening: the click proves the sensor, the refusal leaves the window open.
    await dialog.getByTestId("pay-button").waitFor();
    assert.equal(posts, 0, "opening the payment dialog must not ask for a payment");
    await dialog.getByTestId("pay-button").click();
    await waitUntil("the routed create-payment POST", () => posts === 1);
    await dialog.locator("[data-payment-start-error]").waitFor();
    await dialog.getByRole("button", { name: B.close, exact: true }).focus();
    await proveModal(page, "billing payment dialog", dialog, opener, { title: (await dialog.locator("h3").first().textContent())?.trim() ?? "", firstControl: B.close, minControls: 4 });
    await waitUntil("billing payment dialog: focus back on the upgrade button", () => opener.evaluate((el) => el === document.activeElement));
    ok("billing payment dialog: focus is back on the upgrade button that opened it");
    await context.close();
    console.log(`timing: modal-trap · billing payment dialog ${secs(t)}`);
  }
});

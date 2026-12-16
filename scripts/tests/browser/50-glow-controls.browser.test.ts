// GLOWS NEVER OVER CONTROLS (the #622 class, swept in this PR: every absolute
// + blur layer is pointer-events-none, unit guard decorative-layer-no-clicks).
// For each listed modal that can OPEN under today's gates (no env switch set,
// a trial reception account), its close control is the element at its own
// centre (elementFromPoint), and a REAL click there closes it. fr × 1280 / 390.
//   - login « already registered » notice (/login?notice=exists): « Compris ».
// The live-test call button (two -z-10 halos inside it) is on top too, and on the voice tile the voice
// module's own mic test button (the page's live-test column is not rendered there).
// Cannot open today: the campaigns upsell (no opener for this account: a
// tripwire below fails the day it shows); the campaigns workspace modal, its
// analytics modal, the agents workspace (premium / admin gates); the
// /dashboard-preview/wow mock (admin-only). LiveTestPanel (non-LK) is
// rendered nowhere.
// The scan dialog's X is flow 30. isTopAtCentre's presence control: 01-helpers.
import {
  ACCOUNTS,
  BASE,
  assert,
  capture,
  locale,
  newSession,
  ok,
  runSuite,
  setViewport,
  settle,
  signIn,
  topAtCentre,
  until,
  type Width,
} from "./helpers";

const WIDTHS: Width[] = [1280, 390];

void runSuite(async () => {
  const L = locale("fr");

  // ── The login notice (public page) ─────────────────────────────────────
  for (const w of WIDTHS) {
    const { context, page } = await newSession("fr", w);
    await page.goto(`${BASE()}/fr/login?notice=exists`);
    const dialog = page.getByRole("dialog");
    const close = dialog.getByRole("button", { name: L.LG.alreadyRegisteredOk, exact: true });
    await settle(close, `« ${L.LG.alreadyRegisteredOk} » (${w})`);
    const at = await topAtCentre(close);
    await capture(page, `login-notice-${w}`);
    assert.ok(at.top, `login notice ${w}: « ${L.LG.alreadyRegisteredOk} » is covered at its centre by ${at.hit}`);
    await page.mouse.click(at.x, at.y);
    await until(`the login notice to close after a real click (${w})`, dialog.waitFor({ state: "detached" }));
    ok(`login notice ${w}: « ${L.LG.alreadyRegisteredOk} » on top at its centre; a real click closes it`);
    await context.close();
  }

  // ── Signed in ──────────────────────────────────────────────────────────
  const { context, page } = await newSession("fr", 1280);
  await signIn(page, "fr", ACCOUNTS["glow-controls"][0]);

  // The campaigns upsell CANNOT open today for this account: its only opener
  // is the sales header's « Voir l'offre », shown for a trial "used" / "offer"
  // view only (lib/trial-cta.ts), and the locked campaigns tile "cannot happen
  // with today's gates" (sales/page.tsx). A tripwire, not a skip: the day the
  // opener shows, this fails and the upsell's X must get its check here.
  const res = await page.goto(`${BASE()}/fr/dashboard/sales`);
  const status = res?.status() ?? 0;
  const view = status === 404 ? "404" : await page.locator("header[data-trial]").first().getAttribute("data-trial", { timeout: 15_000 });
  const openers = await page.getByRole("button", { name: L.NAV.previewOffer, exact: true }).count();
  assert.ok(view && !["offer", "used"].includes(view) && openers === 0, `the upsell can open now (sales view ${view}, ${openers} « ${L.NAV.previewOffer} »): add its X check to this suite`);
  ok(`upsell: cannot open under today's gates (sales page: ${status === 404 ? "404" : `header data-trial="${view}"`}, 0 « ${L.NAV.previewOffer} »)`);

  for (const w of WIDTHS) {
    await setViewport(page, w);

    await page.goto(`${BASE()}/fr/dashboard/my-agent`);
    const call = page.locator("#live-test").getByRole("button", { name: L.LT.startAria, exact: true });
    await call.scrollIntoViewIfNeeded();
    await settle(call, `the live-test call button (${w})`);
    const c = await topAtCentre(call);
    assert.ok(c.top, `live test ${w}: the call button is covered at its centre by ${c.hit}`);
    ok(`live test ${w}: the call button (two halos inside it) is on top at its centre`);

    // The voice tile: the voice module owns the ONE test card there (the page column is not rendered); its
    // mic button is on top at its centre too.
    await page.goto(`${BASE()}/fr/dashboard/my-agent?tile=voice`);
    const mic = page.locator("[data-voice-module] [data-vm-test-button]");
    await mic.scrollIntoViewIfNeeded();
    await settle(mic, `the voice module's mic test button (${w})`);
    const m = await topAtCentre(mic);
    assert.ok(m.top, `voice tile ${w}: the module's mic test button is covered at its centre by ${m.hit}`);
    ok(`voice tile ${w}: the module's mic test button is on top at its centre`);
  }
  await context.close();
});

// GLOWS NEVER OVER CONTROLS (the #622 class, swept in this PR: every absolute
// + blur layer is pointer-events-none, unit guard decorative-layer-no-clicks).
// For each listed modal that can OPEN under today's gates (no env switch set,
// a trial reception account), its close control is the element at its own
// centre (elementFromPoint), and a REAL click there closes it. fr × 1280 / 390.
//   - login « already registered » notice (/login?notice=exists): « Compris »;
//   - the campaigns upsell (the sales preview's « Voir l'offre »): its X.
// The live-test call button (two -z-10 halos inside it) is on top too.
// Cannot open today (premium / admin gates, or admin-only page): the
// campaigns workspace modal, its analytics modal, the agents workspace, the
// /dashboard-preview/wow mock. LiveTestPanel (non-LK) is rendered nowhere.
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

  // ── Signed in: the campaigns upsell and the live-test button ───────────
  const { context, page } = await newSession("fr", 1280);
  await signIn(page, "fr", ACCOUNTS["glow-controls"][0]);
  for (const w of WIDTHS) {
    await setViewport(page, w);
    await page.goto(`${BASE()}/fr/dashboard/sales`);
    const offer = page.getByRole("button", { name: L.NAV.previewOffer, exact: true }).first();
    await settle(offer, `« ${L.NAV.previewOffer} » on the sales preview (${w})`);
    await offer.click();
    const dialog = page.getByRole("dialog");
    const x = dialog.getByRole("button", { name: L.CAMP.close, exact: true });
    await settle(x, `the upsell's X (${w})`);
    const at = await topAtCentre(x);
    await capture(page, `upsell-${w}`);
    assert.ok(at.top, `upsell ${w}: the X is covered at its centre by ${at.hit}`);
    await page.mouse.click(at.x, at.y);
    await until(`the upsell to close after a real click at the X (${w})`, dialog.waitFor({ state: "detached" }));
    ok(`upsell ${w}: the X on top at its centre (${Math.round(at.x)},${Math.round(at.y)}); a real click closes it`);

    await page.goto(`${BASE()}/fr/dashboard/my-agent`);
    const call = page.locator("#live-test").getByRole("button", { name: L.LT.startAria, exact: true });
    await call.scrollIntoViewIfNeeded();
    await settle(call, `the live-test call button (${w})`);
    const c = await topAtCentre(call);
    assert.ok(c.top, `live test ${w}: the call button is covered at its centre by ${c.hit}`);
    ok(`live test ${w}: the call button (two halos inside it) is on top at its centre`);
  }
  await context.close();
});

// FLOW 3 (VP order): THE SCAN DIALOG'S X (#622: a decorative glow covered it,
// a click at its centre did nothing). fr / en / he × 1280 / 390.
// The X is on top at its own centre (elementFromPoint), and a REAL mouse click
// at that point closes the dialog. The sensor's presence control (a planted
// overlay → not on top) is in 01-helpers.
import {
  ACCOUNTS,
  assertNoServerScans,
  probeScanLimit,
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
  setViewport,
  settle,
  signIn,
  stubScan,
  topAtCentre,
  until,
  type Locale,
  type Width,
} from "./helpers";

const LOCALES: Locale[] = ["fr", "en", "he"];
const WIDTHS: Width[] = [1280, 390];

void runSuite(async () => {
  probeScanLimit(ACCOUNTS["scan-x"]);
  for (const [i, l] of LOCALES.entries()) {
    const L = locale(l);
    const { context, page } = await newSession(l, 1280);
    await signIn(page, l, ACCOUNTS["scan-x"][i]);
    const stub = await stubScan(page);
    for (const w of WIDTHS) {
      await setViewport(page, w);
      await openBusinessTile(page, L);
      await openScanDialog(page, L, stub);
      const x = scanClose(page, L);
      await settle(x, `the X (${l} ${w})`);
      const at = await topAtCentre(x);
      await capture(page, `${l}-${w}-dialog`);
      assert.ok(at.top, `${l} ${w}: the X is not on top at its centre (${Math.round(at.x)},${Math.round(at.y)}): ${at.hit} covers it`);
      await page.mouse.click(at.x, at.y);
      await until(`the scan dialog to close after a real click at the X's centre (${l} ${w})`, scanDialog(page).waitFor({ state: "detached" }));
      ok(`${l} ${w}: the X is on top at its centre (${Math.round(at.x)},${Math.round(at.y)}); a real click there closes the dialog`);
    }
    await context.close();
  }
  assertNoServerScans(ACCOUNTS["scan-x"]);
});

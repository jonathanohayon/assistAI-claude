// FLOW 4 (VP order): THE SAVE BAR AT 390 (#622: the fixed save dock, trapped
// by a transform, covered « Scanner mon site » and its note). fr / en / he × 390.
// With an edit pending (the dock shown), in the scan dialog:
//   - « Scanner mon site » and its note are NOT covered by the dock: 21
//     sampled elementFromPoint points each, the note scrolled to the bottom
//     of what the dialog shows (the worst case), and the button on top at
//     its centre;
//   - then, dialog closed, the dock's own Save is on top at its centre and a
//     REAL click there saves (the PUT is seen).
// The dock locator's presence: it is on top at its own centre. The
// notCoveredBy sensor's presence control (a planted bar → covered) is in
// 01-helpers.
import {
  ACCOUNTS,
  assertNoServerScans,
  probeScanLimit,
  assert,
  capture,
  countRequests,
  dirtyForm,
  locale,
  newSession,
  notCoveredBy,
  ok,
  openBusinessTile,
  openScanDialog,
  runSuite,
  saveButton,
  saveDock,
  scanButton,
  scanClose,
  scanDialog,
  settle,
  signIn,
  stubScan,
  topAtCentre,
  until,
  waitUntil,
  type Locale,
} from "./helpers";

const LOCALES: Locale[] = ["fr", "en", "he"];
const SAVES = /\/api\/dashboard\/(config|company-sheet)(\?|$)/;

void runSuite(async () => {
  probeScanLimit(ACCOUNTS["save-bar-390"]);
  for (const [i, l] of LOCALES.entries()) {
    const L = locale(l);
    const { context, page } = await newSession(l, 390);
    await signIn(page, l, ACCOUNTS["save-bar-390"][i]);
    await openBusinessTile(page, L);
    const stub = await stubScan(page);
    await dirtyForm(page, L);
    await openScanDialog(page, L, stub);

    const btn = scanButton(page, L);
    const note = scanDialog(page).getByText(L.WS.inputNote, { exact: true });
    await note.evaluate((p) => p.scrollIntoView({ block: "end" }));
    await settle(note, `the note « ${L.WS.inputNote} » (${l})`);
    const dock = saveDock(page);
    const b = await notCoveredBy(btn, dock);
    const n = await notCoveredBy(note, dock);
    const centre = await topAtCentre(btn);
    await capture(page, `${l}-390-dialog`);
    assert.ok(b.ok, `${l} 390: the dock covers « ${L.WS.scanCta} » at ${b.covered}/${b.sampled} points (of ${b.samples})`);
    assert.ok(n.ok, `${l} 390: the dock covers the note at ${n.covered}/${n.sampled} points (of ${n.samples})`);
    assert.ok(centre.top, `${l} 390: « ${L.WS.scanCta} » is not on top at its centre: ${centre.hit}`);
    ok(`${l} 390: « ${L.WS.scanCta} » ${b.covered}/${b.sampled} and its note ${n.covered}/${n.sampled} points covered by the dock; the button is on top at its centre`);

    // Dialog closed: the dock's own Save, on top and clickable.
    await scanClose(page, L).click();
    await until("the scan dialog to close", scanDialog(page).waitFor({ state: "detached" }));
    await page.locator('input[autocomplete="url"]').first().fill("");
    const save = saveButton(page);
    await settle(save, `the dock's Save (${l})`);
    const dockAt = await topAtCentre(dock);
    assert.ok(dockAt.top, `${l} 390: the dock is not on top at its own centre (${dockAt.hit}): the locator would prove nothing`);
    const at = await topAtCentre(save);
    assert.ok(at.top, `${l} 390: the dock's Save is not on top at its centre: ${at.hit}`);
    const puts = countRequests(page, "PUT", SAVES);
    await page.mouse.click(at.x, at.y);
    await waitUntil(`the Save's PUT after a real click at its centre (${l} 390)`, () => puts.count >= 1);
    ok(`${l} 390: the dock is on top at its centre; its Save too, and a real click there saves (${puts.urls.join(" + ")})`);
    puts.stop();
    await context.close();
  }
  assertNoServerScans(ACCOUNTS["save-bar-390"]);
});

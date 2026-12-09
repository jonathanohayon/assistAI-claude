// FLOW 1 (VP order): NO ACCIDENTAL SAVE (#622: untyped buttons inside the
// settings <form> saved pending edits). fr × 1280.
// A pending edit (company name typed), then the scan dialog's « Scanner mon
// site » and its X: 0 PUT to /api/dashboard/config or /company-sheet, 0
// native submit, and the dock still says the edit is unsaved.
// Presence control: the same sensors then see the real Save (a submit + PUTs).
import {
  ACCOUNTS,
  assertNoServerScans,
  probeScanLimit,
  armFormEvents,
  assert,
  capture,
  countRequests,
  dirtyForm,
  locale,
  networkQuiet,
  newSession,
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
  until,
  waitUntil,
} from "./helpers";

const SAVES = /\/api\/dashboard\/(config|company-sheet)(\?|$)/;

void runSuite(async () => {
  probeScanLimit(ACCOUNTS["no-accidental-save"]);
  const L = locale("fr");
  const { context, page } = await newSession("fr", 1280);
  await signIn(page, "fr", ACCOUNTS["no-accidental-save"][0]);
  await openBusinessTile(page, L);
  const stub = await stubScan(page);
  await dirtyForm(page, L);
  const puts = countRequests(page, "PUT", SAVES);
  const events = await armFormEvents(page);

  // « Scanner mon site » inside the dialog (the stubbed scan answers 429).
  await openScanDialog(page, L, stub);
  const before = stub.hits();
  await scanButton(page, L).click();
  await waitUntil("the second stubbed scan request (from « Scanner mon site »)", () => stub.hits() > before);
  await settle(scanButton(page, L), "the input step again");
  await networkQuiet(page, "the network after « Scanner mon site »");
  let e = await events();
  assert.equal(e.submits, 0, `« ${L.WS.scanCta} » fired ${e.submits} native submit(s) of the settings form`);
  assert.equal(puts.count, 0, `« ${L.WS.scanCta} » sent a save: ${puts.urls.join(", ")}`);
  ok(`« ${L.WS.scanCta} »: 0 submit, 0 PUT (the scan request did go out: ${stub.hits()} stubbed)`);

  // The X.
  await scanClose(page, L).click();
  await until("the scan dialog to close", scanDialog(page).waitFor({ state: "detached" }));
  await networkQuiet(page, "the network after the X");
  e = await events();
  assert.equal(e.submits, 0, `the X fired ${e.submits} native submit(s)`);
  assert.equal(puts.count, 0, `the X sent a save: ${puts.urls.join(", ")}`);
  await until(`« ${L.DC.unsavedChanges} » still in the dock`, saveDock(page).getByText(L.DC.unsavedChanges, { exact: true }).waitFor());
  ok(`the X: dialog closed, 0 submit, 0 PUT, the dock still says « ${L.DC.unsavedChanges} »`);
  await capture(page, "fr-1280-unsaved-after-x");

  // Presence control: the same sensors see a real save.
  await page.locator('input[autocomplete="url"]').first().fill("");
  await saveButton(page).click();
  await waitUntil("the real Save's PUT to be counted", () => puts.count >= 1);
  e = await events();
  assert.equal(e.submits, 1, "presence: the real Save must be seen as one native submit");
  ok(`presence: the real Save → ${e.submits} submit, PUT ${puts.urls.join(" + ")}`);
  puts.stop();
  await context.close();
  assertNoServerScans(ACCOUNTS["no-accidental-save"]);
});

// FLOW 2 (VP order): THE SILENT SAVE BLOCK (#623, fe/form-novalidate-save:
// an invalid field made the browser block Save with no word on screen).
//   (i)  an invalid address in « Apprendre » + another edit → Save: the edit
//        IS saved (PUT company-sheet + config, 200), no native `invalid`
//        event, the dock says saved. fr × 1280, fr × 390, he × 390.
//   (ii) an invalid sheet e-mail → Save: nothing is sent, the dock says why
//        (saveStoppedSheetEmail), the field is marked and has the focus.
//        fr × 1280. Then the fixed address saves (presence of the PUT sensor).
// Presence control of the `invalid` sensor: a planted required field fires it.
//
// PENDING until #623 is on this tree: the suite reads #623's dock message
// (DashboardConfig.saveStoppedSheetEmail); without it the suite reports
// PENDING (never "passed") and runs nothing. When this PR is rebased on a
// main that has #623, the PR deletes the gate below (marked GATE-623), so a
// later loss of the message is a red, not a silent PENDING.
import {
  ACCOUNTS,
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
  pending,
  runSuite,
  saveButton,
  saveDock,
  signIn,
  until,
  waitUntil,
  type Locale,
  type Width,
} from "./helpers";

const SAVES = /\/api\/dashboard\/(config|company-sheet)(\?|$)/;
const savedAtPrefix = (s: string) => s.split("{time}")[0].trim();

await runSuite(async () => {
  // GATE-623: delete once #623 is on main.
  if (!("saveStoppedSheetEmail" in locale("fr").DC)) {
    pending("waits for #623 (fe/form-novalidate-save): DashboardConfig.saveStoppedSheetEmail is not on this tree");
    return;
  }

  // (i) invalid Learn address + a real edit → saved.
  const cases: [Locale, Width, number][] = [
    ["fr", 1280, ACCOUNTS["silent-save-block"][0]],
    ["fr", 390, ACCOUNTS["silent-save-block"][1]],
    ["he", 390, ACCOUNTS["silent-save-block"][2]],
  ];
  for (const [l, w, n] of cases) {
    const L = locale(l);
    const { context, page } = await newSession(l, w);
    await signIn(page, l, n);
    await openBusinessTile(page, L);
    const events = await armFormEvents(page);
    // Presence control of the `invalid` sensor (first case only): a planted
    // required, empty field in a planted form fires it.
    if (l === "fr" && w === 1280) {
      await page.evaluate(() => {
        const f = document.createElement("form");
        const i = document.createElement("input");
        i.required = true;
        f.append(i);
        document.body.append(f);
        f.requestSubmit();
        f.remove();
      });
      assert.equal((await events()).invalid, 1, "presence: a planted invalid field must fire the `invalid` sensor");
      ok("presence: the `invalid` sensor sees a planted required field (1 event)");
    }
    const before = (await events()).invalid;
    await page.locator('input[autocomplete="url"]').first().fill("votre site");
    await dirtyForm(page, L);
    const puts = countRequests(page, "PUT", SAVES);
    const configDone = page.waitForResponse((r) => r.request().method() === "PUT" && /\/api\/dashboard\/config(\?|$)/.test(r.url()));
    await saveButton(page).click();
    const res = await until(`the PUT /api/dashboard/config of the Save (${l} ${w})`, configDone);
    assert.equal(res.status(), 200, `PUT config answered ${res.status()}`);
    await until(`the dock to say « ${savedAtPrefix(L.DC.savedAt)} … » (${l} ${w})`, saveDock(page).getByText(savedAtPrefix(L.DC.savedAt)).waitFor());
    const e = await events();
    assert.equal(e.invalid - before, 0, `the browser fired ${e.invalid - before} invalid event(s): a silent block`);
    assert.ok(puts.urls.some((u) => u.endsWith("/company-sheet")), `the company sheet was not saved: ${puts.urls.join(", ")}`);
    ok(`(i) ${l} ${w}: invalid Learn address + an edit → Save sent ${puts.urls.join(" + ")}, config 200, 0 invalid event, dock « ${savedAtPrefix(L.DC.savedAt)} … »`);
    await capture(page, `i-${l}-${w}-saved`);
    puts.stop();
    await context.close();
  }

  // (ii) invalid sheet e-mail → the dock says why, focus on the field, nothing sent.
  {
    const L = locale("fr");
    const { context, page } = await newSession("fr", 1280);
    await signIn(page, "fr", ACCOUNTS["silent-save-block"][3]);
    await openBusinessTile(page, L);
    await dirtyForm(page, L);
    const email = page.locator('[data-company-sheet] input[autocomplete="email"]').first();
    await email.fill("contact@@example.com");
    const puts = countRequests(page, "PUT", SAVES);
    await saveButton(page).click();
    await until(`the dock to say « ${L.DC.saveStoppedSheetEmail} »`, saveDock(page).getByText(L.DC.saveStoppedSheetEmail, { exact: true }).waitFor());
    await waitUntil("the invalid sheet e-mail field to have the focus", () =>
      email.evaluate((el) => document.activeElement === el && el.getAttribute("aria-invalid") === "true"),
    );
    await networkQuiet(page, "the network after the stopped Save");
    assert.equal(puts.count, 0, `a stopped save still sent ${puts.urls.join(", ")}`);
    ok(`(ii) invalid sheet e-mail → dock « ${L.DC.saveStoppedSheetEmail} », the field has the focus (aria-invalid=true), 0 PUT`);
    await capture(page, "ii-fr-1280-stopped");
    // Presence control: the fixed address saves; the same counter sees it.
    await email.fill("contact@example.com");
    await saveButton(page).click();
    await waitUntil("the fixed address's PUT company-sheet to be counted", () => puts.urls.some((u) => u.endsWith("/company-sheet")));
    ok(`presence: the fixed address → ${puts.urls.join(" + ")}`);
    puts.stop();
    await context.close();
  }
});

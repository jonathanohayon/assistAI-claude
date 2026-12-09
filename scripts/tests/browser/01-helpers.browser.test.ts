// PRESENCE CONTROLS of the shared helpers (helpers.ts), run before the flows:
// each sensor a flow uses to assert an absence is first shown to see a
// presence here.
import {
  ACCOUNTS,
  BASE,
  assert,
  countRequests,
  dirtyForm,
  isTopAtCentre,
  locale,
  newSession,
  notCoveredBy,
  ok,
  openBusinessTile,
  runSuite,
  saveDock,
  setViewport,
  signIn,
  topAtCentre,
  waitUntil,
} from "./helpers";

await runSuite(async () => {
  const L = locale("fr");
  const { context, page } = await newSession("fr", 1280);

  // ── isTopAtCentre: a planted overlay → false; without it → true ───────
  await page.setContent(`
    <button id="x" style="position:fixed;left:100px;top:100px;width:40px;height:40px">X</button>
    <div id="glow" style="position:fixed;left:80px;top:80px;width:200px;height:200px;background:rgba(255,0,255,.2)"></div>`);
  const covered = await topAtCentre(page.locator("#x"));
  assert.equal(covered.top, false, "isTopAtCentre must see a planted overlay");
  ok(`isTopAtCentre: a planted overlay → false (hit ${covered.hit})`);
  await page.locator("#glow").evaluate((g) => g.remove());
  assert.equal(await isTopAtCentre(page.locator("#x")), true);
  ok("isTopAtCentre: overlay removed → true");

  // ── notCoveredBy: a planted fixed bar over the note → covered > 0 ─────
  await page.setContent(`
    <p id="note" style="position:fixed;left:20px;top:300px;width:300px;height:40px;margin:0">note</p>
    <div id="bar" style="position:fixed;left:0;top:320px;width:400px;height:60px;background:#eee"></div>`);
  const hidden = await notCoveredBy(page.locator("#note"), page.locator("#bar"));
  assert.ok(hidden.covered > 0 && !hidden.ok, `notCoveredBy must see a planted bar (covered ${hidden.covered}/${hidden.sampled})`);
  ok(`notCoveredBy: a planted bar over half the note → ${hidden.covered}/${hidden.sampled} points covered, not ok`);
  await page.locator("#bar").evaluate((b) => ((b as HTMLElement).style.top = "500px"));
  const clear = await notCoveredBy(page.locator("#note"), page.locator("#bar"));
  assert.ok(clear.ok, `bar moved away: expected 0 covered of 21 sampled, got ${clear.covered}/${clear.sampled}`);
  ok(`notCoveredBy: bar moved away → ${clear.covered}/${clear.sampled} covered (21 samples)`);

  // ── countRequests: one real request is seen first ────────────────────
  await page.goto(`${BASE()}/fr/login`);
  const puts = countRequests(page, "PUT", /\/__browser_probe$/);
  await page.evaluate(() => fetch("/__browser_probe", { method: "PUT" }).catch(() => {}));
  await waitUntil("the probe PUT to be counted", () => puts.count === 1);
  await page.evaluate(() => fetch("/__browser_probe").catch(() => {}));
  assert.equal(puts.count, 1, "a GET must not count as a PUT");
  puts.stop();
  ok("countRequests: a real PUT is counted (1), a GET to the same path is not");

  // ── setViewport / locale ─────────────────────────────────────────────
  await setViewport(page, 390);
  assert.equal(await page.evaluate(() => innerWidth), 390);
  await setViewport(page, 1280);
  assert.equal(await page.evaluate(() => innerWidth), 1280);
  ok("setViewport: innerWidth 390, then 1280");
  {
    const he = await newSession("he", 390);
    await he.page.goto(`${BASE()}/he/login`);
    const attrs = await he.page.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir }));
    assert.deepEqual(attrs, { lang: "he", dir: "rtl" });
    await he.context.close();
    const fr = await page.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir || "ltr" }));
    assert.deepEqual(fr, { lang: "fr", dir: "ltr" });
    assert.equal(locale("he").dir, "rtl");
    ok("locale: he → <html lang=he dir=rtl>; fr → lang=fr, ltr");
  }

  // ── signIn: the dashboard sends a signed-out visitor to /login (the
  //    sensor sees the signed-out state), then the real sign-in leaves it.
  await page.goto(`${BASE()}/fr/dashboard/my-agent`);
  await waitUntil("the signed-out visitor to land on /login", () => /\/login(\/|$)/.test(new URL(page.url()).pathname));
  ok(`signIn: signed out, the dashboard lands on ${new URL(page.url()).pathname}`);
  await signIn(page, "fr", ACCOUNTS.helpers[0]);
  await openBusinessTile(page, L);
  assert.ok(!/\/login/.test(new URL(page.url()).pathname));
  ok(`signIn: through the real sign-in page, now on ${new URL(page.url()).pathname}`);

  // ── dirtyForm: no « unsaved » before, « unsaved » after ──────────────
  await saveDock(page).waitFor();
  assert.equal(await saveDock(page).getByText(L.DC.unsavedChanges, { exact: true }).count(), 0, "the dock must not say unsaved before an edit");
  await dirtyForm(page, L);
  assert.equal(await saveDock(page).getByText(L.DC.unsavedChanges, { exact: true }).count(), 1);
  ok(`dirtyForm: the dock says « ${L.DC.unsavedChanges} » only after the edit`);

  await context.close();
});

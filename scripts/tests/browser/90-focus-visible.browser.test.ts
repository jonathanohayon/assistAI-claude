// EVERY FOCUSABLE ELEMENT SHOWS A FOCUS SIGN OF >= 3:1 AGAINST ITS OWN
// SURFACE (VP decision 09/12, option B: the base outline is in @layer base,
// so outline-none wins and each control's own ring is its focus sign; the one
// definition is `focus-visible:focus-ring`, app/globals.css).
//
// On the main tenant pages (reception, my-agent + its 7 tiles, calls,
// clients, billing, settings), fr + he × 1280: real Tab presses from the top
// of each page through every focusable element; each one's sign is measured
// in pixels (scripts/tests/browser/focus-measure.ts: focused vs blurred, each
// changed pixel against the same pixel unfocused, WCAG contrast, sRGB) and
// must cover SIGN_SHARE of its perimeter at >= 3:1. The shared header /
// sidebar is measured once per locale. Failures not in
// focus-visible-known-failures.ts → red; that list only shrinks.
//
// Presence controls first (the sensor must SEE a failure and a pass):
//   - the colour parser (lab / oklch / … → sRGB);
//   - on the scan dialog's indigo → violet gradient header (the REAL header;
//     the scan answered by stubScan): a focusable with only the OLD pink
//     outline (#db2777) → FAILS (the measured pink-on-violet ✗, ~1.2:1); the
//     same with the one definition (`focus-visible:focus-ring`) → PASSES (its
//     white band); one with outline-none and nothing else → no sign, FAILS;
//   - on a white card: the old pink outline → PASSES (4.6:1).
import {
  ACCOUNTS,
  assert,
  assertNoServerScans,
  BASE,
  locale,
  networkQuiet,
  newSession,
  ok,
  openBusinessTile,
  openScanDialog,
  probeScanLimit,
  runSuite,
  scanClose,
  scanDialog,
  settle,
  signIn,
  stubScan,
  until,
  type Locale,
} from "./helpers";
import { KNOWN_FOCUS_SIGNS } from "./focus-visible-known-failures";
import { fmtSign, installSrgb, keyboardFocus, measureFocused, signListProblems, srgbPresence, tabWalk, type Sign } from "./focus-measure";
import type { Locator, Page } from "playwright-core";

const LOCALES: Locale[] = ["fr", "he"];
const PAGES = [
  "reception",
  "my-agent",
  ...["voice", "persona", "business", "tools", "prompt", "notifs", "channels"].map((t) => `my-agent?tile=${t}`),
  "calls",
  "clients",
  "billing",
  "settings",
];

// The list at step 1, FROZEN ("<key> = <count>" per line). Never add a line;
// lower or remove one when fixed (optional: the list itself must shrink anyway).
const STEP1_BASELINE = `
`;
const baseline = new Map(
  STEP1_BASELINE.split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => [l.slice(0, l.lastIndexOf(" = ")), Number(l.slice(l.lastIndexOf(" = ") + 3))] as [string, number]),
);

/** Injects a probe button into `host`, styled by `cls` (+ inline geometry), returns it. */
async function plantProbe(host: Locator, name: string, cls: string) {
  const h = await host.evaluateHandle(
    (el, { name, cls }) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = `probe ${name}`;
      b.setAttribute("data-fv-probe", name);
      if (cls) b.className = cls;
      Object.assign(b.style, { margin: "14px", padding: "6px 12px", background: "transparent", color: "inherit", border: "0", font: "inherit", position: "relative", zIndex: "5" });
      el.appendChild(b);
      return b;
    },
    { name, cls },
  );
  const el = h.asElement();
  if (!el) throw new Error(`probe ${name}: not planted`);
  return el;
}

async function probeSign(page: Page, scratch: Page, host: Locator, name: string, cls: string): Promise<Sign> {
  const el = await plantProbe(host, name, cls);
  await el.scrollIntoViewIfNeeded();
  await keyboardFocus(page, el);
  const s = await measureFocused(page, scratch, el);
  assert.ok(s, `probe ${name}: measured`);
  await el.evaluate((e) => e.remove());
  return s;
}

async function presence(page: Page, scratch: Page, l: Locale, account: number): Promise<void> {
  const L = locale(l);
  ok(await srgbPresence(page));
  const stub = await stubScan(page);
  await openBusinessTile(page, L);
  // White card: the « Apprendre » card.
  const card = page.locator("div.rounded-2xl").filter({ has: page.locator('input[autocomplete="url"]') }).first();
  const white = await probeSign(page, scratch, card, "old-on-white", "");
  assert.ok(white.pass, `${l}: presence: the old pink outline on a white card must PASS (${fmtSign(white)})`);
  ok(`${l}: presence: the old pink outline on a white card passes: ${fmtSign(white)}`);
  // The gradient header of the scan dialog.
  await openScanDialog(page, L, stub);
  const header = scanDialog(page).locator("div.bg-gradient-to-br").first();
  await settle(header, "the scan dialog's gradient header");
  const old = await probeSign(page, scratch, header, "old-on-violet", "");
  assert.ok(!old.pass, `${l}: presence: the old pink outline on the violet header must FAIL (${fmtSign(old)})`);
  assert.ok(old.changed > 0, `${l}: presence: the old outline on violet is SEEN (changed pixels), only too weak (${fmtSign(old)})`);
  ok(`${l}: presence: the old pink outline on the violet header fails: ${fmtSign(old)}`);
  const def = await probeSign(page, scratch, header, "definition-on-violet", "focus-visible:focus-ring");
  assert.ok(def.pass, `${l}: presence: the one definition (ring + white band) on the violet header must PASS (${fmtSign(def)})`);
  ok(`${l}: presence: focus-visible:focus-ring on the violet header passes: ${fmtSign(def)}`);
  const none = await probeSign(page, scratch, header, "none", "outline-none");
  assert.ok(!none.pass && none.strong === 0, `${l}: presence: outline-none and nothing else shows no sign (${fmtSign(none)})`);
  ok(`${l}: presence: outline-none alone → no sign: ${fmtSign(none)}`);
  await scanClose(page, L).click();
  await until("the scan dialog to close", scanDialog(page).waitFor({ state: "hidden" }));
  assertNoServerScans([account]);
}

void runSuite(async () => {
  const accounts = ACCOUNTS["focus-visible"];
  probeScanLimit(accounts);
  // key → the most failing elements with that key in one locale
  const failing = new Map<string, number>();
  const lines: string[] = [];
  for (const [i, l] of LOCALES.entries()) {
    const { context, page } = await newSession(l, 1280);
    const scratch = await context.newPage();
    await installSrgb(context, page, scratch);
    await signIn(page, l, accounts[i]);
    await presence(page, scratch, l, accounts[i]);

    const seen = new Set<string>();
    const perKey = new Map<string, number>();
    let measured = 0;
    let presses = 0;
    for (const p of PAGES) {
      await page.goto(`${BASE()}/${l}/dashboard/${p}`);
      const main = page.locator("main").first();
      await until(`${l} ${p}: its main content`, main.waitFor());
      // Polling pages may never go quiet: measured anyway, and said.
      await networkQuiet(page, `${l} ${p} loaded`, 500, 20_000).catch(() => console.log(`note: ${l} ${p}: the network was not quiet after 20 s; measured anyway`));
      await settle(main, `${l} ${p}: its main content`);
      const r = await tabWalk(page, scratch, { skip: (t) => seen.has(t.label) });
      presses += r.presses;
      for (const w of r.walked) {
        seen.add(w.target.label);
        if (!w.sign) continue;
        measured++;
        if (w.sign.pass) continue;
        perKey.set(w.target.key, (perKey.get(w.target.key) ?? 0) + 1);
        lines.push(`  ${l} /${p}: ${w.target.label}: ${fmtSign(w.sign)}`);
      }
    }
    assert.ok(measured >= 50, `${l}: the walk measures the pages' focusable elements (${measured} measured in ${presses} Tab presses)`);
    for (const [k, n] of perKey) failing.set(k, Math.max(failing.get(k) ?? 0, n));
    ok(`${l} × 1280: ${measured} focusable elements measured on ${PAGES.length} pages (${presses} Tab presses); ${[...perKey.values()].reduce((a, b) => a + b, 0)} below 3:1`);
    await context.close();
  }
  if (lines.length) console.log(`focus signs below 3:1 (known or not):\n${lines.join("\n")}`);
  const problems = signListProblems(failing, KNOWN_FOCUS_SIGNS, baseline);
  assert.deepEqual(problems, [], `every focus sign below 3:1 is a KNOWN one (focus-visible-known-failures.ts), and the list only shrinks:\n${problems.join("\n")}`);
  ok(`every failing focus sign is known (${[...failing.values()].reduce((a, b) => a + b, 0)} across ${failing.size} keys); the list only shrinks`);
});

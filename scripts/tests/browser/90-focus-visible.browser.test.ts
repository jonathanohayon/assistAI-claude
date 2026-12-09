// EVERY FOCUSABLE ELEMENT SHOWS A FOCUS SIGN OF >= 3:1 AGAINST ITS OWN
// SURFACE (VP decision 09/12, option B: the base fallback is in @layer base,
// so outline-none wins and each control's own ring is its focus sign; the one
// definition, app/globals.css: a teal OUTLINE ring + a white band drawn as
// Tailwind's ring-offset shadow, for the fallback and `focus-visible:focus-ring`).
//
// On the public landing, sign-in and sign-up (signed out, keys "public: …"),
// then the main tenant pages (reception, my-agent + its 7 tiles, calls,
// clients, billing, settings), fr + he × 1280: real Tab presses from the top
// of each page through every focusable element; each one's sign is measured
// in pixels (scripts/tests/browser/focus-measure.ts: focused vs blurred, each
// changed pixel against the same pixel unfocused, WCAG contrast, sRGB) and
// must cover SIGN_SHARE of its perimeter at >= 3:1. The shared header /
// sidebar is measured once per locale. Failures not in
// focus-visible-known-failures.ts → red; that list only shrinks.
//
// Presence controls first (the sensor must SEE a failure and a pass), probes
// planted on a white card and on the scan dialog's REAL indigo → violet
// gradient header (the scan answered by stubScan):
//   - the colour parser (lab / oklch / … → sRGB);
//   - the OLD pink outline (#db2777, no band) on violet → FAILS (the measured
//     pink-on-violet ✗, ~1.2:1);
//   - the fallback (a plain button) on white and on violet → PASSES, with a
//     teal outline AND the white band in its computed style;
//   - the fallback + `shadow-sm` (no outline-none) on white and on violet →
//     PASSES: the band survives a Tailwind shadow class;
//   - the fallback + a box-shadow written outside Tailwind (inline) → the band
//     is LOST, by construction: on white it PASSES (teal ring alone), on violet
//     it FAILS, named "teal only": the known degradation, never a pass;
//   - `focus-visible:focus-ring` on an outline-none button on violet → PASSES;
//   - outline-none and nothing else → no sign at all.
import { accountEmail, ACCOUNTS, assert, BASE, newSession, ok, probeScanLimit, runSuite, signIn, type Locale } from "./helpers";
import { KNOWN_FOCUS_SIGNS } from "./focus-visible-known-failures";
import { fmtSign, installSrgb, signListProblems, tabWalk } from "./focus-measure";
import { pageReady, presence, sessionEmail } from "./focus-probes";
import type { Page } from "playwright-core";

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

/** Signed out, before the tenant pages: the public landing, sign-in, sign-up. */
const PUBLIC_PAGES = ["", "/login", "/signup"];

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

/** Walks `paths` (Tab through each), counting the failing signs per key (prefixed) into perKey. */
async function walkPages(page: Page, scratch: Page, l: Locale, paths: string[], prefix: string, perKey: Map<string, number>, lines: string[], notes: string[]) {
  const seen = new Set<string>();
  let measured = 0;
  let presses = 0;
  for (const p of paths) {
    await page.goto(`${BASE()}${p}`);
    const note = await pageReady(page, `${l} ${p}`);
    if (note) notes.push(note);
    const r = await tabWalk(page, scratch, { skip: (t) => seen.has(t.label) });
    presses += r.presses;
    for (const w of r.walked) {
      seen.add(w.target.label);
      if (!w.sign) continue;
      measured++;
      if (w.sign.pass) continue;
      const key = `${prefix}${w.target.key}`;
      perKey.set(key, (perKey.get(key) ?? 0) + 1);
      lines.push(`  ${l} ${p}: ${w.target.label}: ${fmtSign(w.sign)}`);
    }
  }
  return { measured, presses };
}

void runSuite(async () => {
  const accounts = ACCOUNTS["focus-visible"];
  probeScanLimit(accounts);
  // key → the most failing elements with that key in one locale
  const failing = new Map<string, number>();
  const lines: string[] = [];
  const notes: string[] = [];
  for (const [i, l] of LOCALES.entries()) {
    const perKey = new Map<string, number>();
    // ── Signed in: the PROBES FIRST (every measurement depends on them), then the tenant pages ──
    {
      const { context, page } = await newSession(l, 1280);
      const scratch = await context.newPage();
      await installSrgb(context, page, scratch);
      // The signed-in sensor, probe first: the session endpoint names nobody
      // before the sign-in, then this account; else FAILED-SIGN-IN (never
      // measured as if signed in).
      assert.equal(await sessionEmail(page), "", `${l}: presence: before the sign-in, the session endpoint names nobody`);
      await signIn(page, l, accounts[i]);
      assert.ok(!/\/login(\/|$)/.test(new URL(page.url()).pathname), `${l}: FAILED-SIGN-IN: still on ${page.url()}`);
      assert.equal(await sessionEmail(page), accountEmail(accounts[i]), `${l}: FAILED-SIGN-IN: the session endpoint does not name ${accountEmail(accounts[i])}`);
      ok(`${l}: signed in (left /login; the session endpoint names ${accountEmail(accounts[i])}, and named nobody before)`);
      await presence(page, scratch, l, accounts[i]);
      const r = await walkPages(page, scratch, l, PAGES.map((p) => `/${l}/dashboard/${p}`), "", perKey, lines, notes);
      assert.ok(r.measured >= 50, `${l}: the walk measures the tenant pages' focusable elements (${r.measured} measured in ${r.presses} Tab presses)`);
      ok(`${l} × 1280: ${r.measured} focusable elements measured on ${PAGES.length} tenant pages (${r.presses} Tab presses)`);
      await context.close();
    }
    // ── Signed out, a fresh context: the public landing, sign-in, sign-up (keys "public: …", so the area PRs find them by name) ──
    {
      const { context, page } = await newSession(l, 1280);
      const scratch = await context.newPage();
      await installSrgb(context, page, scratch);
      const r = await walkPages(page, scratch, l, PUBLIC_PAGES.map((p) => `/${l}${p}`), "public: ", perKey, lines, notes);
      assert.ok(r.measured >= 10, `${l}: the walk measures the public pages' focusable elements (${r.measured} measured in ${r.presses} Tab presses)`);
      ok(`${l} × 1280: ${r.measured} focusable elements measured on ${PUBLIC_PAGES.length} public pages (${r.presses} Tab presses)`);
      await context.close();
    }
    for (const [k, n] of perKey) failing.set(k, Math.max(failing.get(k) ?? 0, n));
    ok(`${l}: ${[...perKey.values()].reduce((a, b) => a + b, 0)} focus signs below 3:1 across ${perKey.size} keys`);
  }
  if (notes.length) console.log(`pages that never stopped moving under reduced motion (measured anyway; a product finding):\n  ${notes.join("\n  ")}`);
  if (lines.length) console.log(`focus signs below 3:1 (known or not):\n${lines.join("\n")}`);
  const problems = signListProblems(failing, KNOWN_FOCUS_SIGNS, baseline);
  assert.deepEqual(problems, [], `every focus sign below 3:1 is a KNOWN one (focus-visible-known-failures.ts), and the list only shrinks:\n${problems.join("\n")}`);
  ok(`every failing focus sign is known (${[...failing.values()].reduce((a, b) => a + b, 0)} across ${failing.size} keys); the list only shrinks`);
});

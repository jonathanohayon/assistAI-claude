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
import {
  accountEmail,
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

type Probe = { cls?: string; style?: Record<string, string> };

/** Injects a probe button into `host`, styled by its classes / inline style (+ geometry), returns it. */
async function plantProbe(host: Locator, name: string, probe: Probe) {
  const h = await host.evaluateHandle(
    (el, { name, cls, style }) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = `probe ${name}`;
      b.setAttribute("data-fv-probe", name);
      if (cls) b.className = cls;
      Object.assign(b.style, { margin: "14px", padding: "6px 12px", background: "transparent", color: "inherit", border: "0", font: "inherit", position: "relative", zIndex: "5" }, style);
      el.appendChild(b);
      return b;
    },
    { name, cls: probe.cls ?? "", style: probe.style ?? {} },
  );
  const el = h.asElement();
  if (!el) throw new Error(`probe ${name}: not planted`);
  return el;
}

async function probeSign(page: Page, scratch: Page, host: Locator, name: string, probe: Probe): Promise<Sign> {
  const el = await plantProbe(host, name, probe);
  await el.scrollIntoViewIfNeeded();
  await keyboardFocus(page, el);
  const s = await measureFocused(page, scratch, el);
  assert.ok(s, `probe ${name}: measured`);
  // Which stylesheet rules set the outline / box-shadow (DevTools protocol), so
  // a probe that does not read as the definition says WHY (run 2: a 3px white
  // outline of unknown origin).
  s.indicator += ` | rules: ${await outlineRules(page, name)}`;
  await el.evaluate((e) => e.remove());
  return s;
}

/** The matched CSS rules (selector, origin) that set outline* / box-shadow on the probe, focused. */
type OutlineSample = { at: string; width: string; colour: string; style: string; ringVar: string };

/**
 * The VP's hypothesis for the 3px white read (runs 1-3): 3px + currentColor
 * are the INITIAL outline values, and an outline switched on under a
 * transition is ANIMATED from them (the reduced-motion rule in globals.css
 * sets transition-duration 0.01ms on every element, whose initial
 * transition-property is `all`; `transition-all` controls run 150ms). This
 * MEASURES it, without any wait: a probe focused in one task, its computed
 * outline read synchronously (t0), on each of the next 5 frames, and at 50 /
 * 150 / 300 ms after focus, plus its transition-property / -duration. The
 * samples are printed (the PR states "a real flash" or "a probe race" from
 * them); the definition checks after it stay red on a wrong read.
 */
async function sampleOutline(page: Page, host: Locator, name: string, cls: string, motion: "reduce" | "no-preference"): Promise<string> {
  await page.emulateMedia({ reducedMotion: motion });
  try {
    const el = await plantProbe(host, name, { cls });
    await el.scrollIntoViewIfNeeded();
    await page.keyboard.press("Shift");
    const r = await el.evaluate(async (e) => {
      const read = (at: string) => {
        const s = getComputedStyle(e);
        return { at, width: s.outlineWidth, colour: s.outlineColor, style: s.outlineStyle, ringVar: s.getPropertyValue("--focus-ring-color").trim() };
      };
      const s0 = getComputedStyle(e);
      const transition = `${s0.transitionProperty} / ${s0.transitionDuration}`;
      const t0 = performance.now();
      (e as HTMLElement).focus({ preventScroll: true });
      const out = [read("t0 (sync)")];
      for (let f = 1; f <= 5; f++) {
        await new Promise((res) => requestAnimationFrame(res));
        out.push(read(`frame ${f} (${Math.round(performance.now() - t0)} ms)`));
      }
      for (const ms of [50, 150, 300]) {
        const wait = ms - (performance.now() - t0);
        // a timed read point, not a wait for a state: the hypothesis is about time
        if (wait > 0) await new Promise((res) => setTimeout(res, wait));
        out.push(read(`${ms} ms`));
      }
      const fv = e.matches(":focus-visible");
      (e as HTMLElement).blur();
      e.remove();
      return { transition, fv, out };
    });
    const moved = new Set(r.out.map((x) => `${x.width} ${x.colour} ${x.style}`)).size > 1;
    const line = `${name} [reduced-motion ${motion}; transition ${r.transition}; :focus-visible ${r.fv}] ${moved ? "MOVES" : "STEADY"}: ${r.out.map((x: OutlineSample) => `${x.at}: ${x.width} ${x.style} ${x.colour} (--focus-ring-color ${x.ringVar || "unset"})`).join(" | ")}`;
    console.log(`outline samples: ${line}`);
    return line;
  } finally {
    await page.emulateMedia({ reducedMotion: "reduce" });
  }
}

async function outlineRules(page: Page, name: string): Promise<string> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-fv-probe="${name}"]` });
    if (!nodeId) return "(probe not found)";
    const m = await cdp.send("CSS.getMatchedStylesForNode", { nodeId });
    const out: string[] = [];
    for (const r of m.matchedCSSRules ?? []) {
      const props = r.rule.style.cssProperties.filter((p) => /^(outline|box-shadow)/.test(p.name) && p.value && !p.disabled).map((p) => `${p.name}: ${p.value}`);
      if (props.length) out.push(`${r.rule.selectorList.text} [${r.rule.origin}${r.rule.layers?.length ? ` @layer ${r.rule.layers.map((x) => x.text).join(".")}` : ""}] { ${props.join("; ")} }`);
    }
    const inline = m.inlineStyle?.cssProperties.filter((p) => /^(outline|box-shadow)/.test(p.name) && p.value).map((p) => `${p.name}: ${p.value}`) ?? [];
    if (inline.length) out.push(`style="${inline.join("; ")}"`);
    return out.join(" ; ").slice(0, 900) || "(none)";
  } catch (e) {
    return `(CDP: ${e instanceof Error ? e.message.split("\n")[0] : e})`;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

// The computed signature of the one definition: a 2px teal outline, and the
// white 2px band among the box-shadows (sRGB-normalised by the colour parser).
const TEAL_OUTLINE = /outline 2px rgba\(14, 116, 144, 1\)/;
const WHITE_BAND = /rgba\(255, 255, 255, 1\) 0px 0px 0px 2px/;
const INLINE_SHADOW: Probe = { style: { boxShadow: "0 1px 2px rgba(0, 0, 0, 0.2)" } };

async function presence(page: Page, scratch: Page, l: Locale, account: number): Promise<void> {
  const L = locale(l);
  ok(await srgbPresence(page));
  // The probes measure the RECEPTION style: no vox token may be in force here
  // (run 2 read a 3px white outline on probes; 3px is vox's --vx-focus-w).
  // Its presence control: --focus-ring-width (reception's) IS set.
  const noVox = async (where: string) => {
    const tokens = await page.evaluate(() => {
      const s = getComputedStyle(document.documentElement);
      return { vx: s.getPropertyValue("--vx-focus-w").trim(), reception: s.getPropertyValue("--focus-ring-width").trim() };
    });
    assert.equal(tokens.reception, "2px", `${l} ${where}: presence: reception's --focus-ring-width is in force (got "${tokens.reception}")`);
    assert.equal(tokens.vx, "", `${l} ${where}: a vox token on a reception page: --vx-focus-w = "${tokens.vx}"`);
    ok(`${l} ${where}: reception's focus tokens in force (--focus-ring-width 2px), no vox token (--vx-focus-w unset)`);
  };
  const stub = await stubScan(page);
  await openBusinessTile(page, L);
  await noVox("the Business tile");
  const cardForSamples = page.locator("div.rounded-2xl").filter({ has: page.locator('input[autocomplete="url"]') }).first();
  for (const [cls, motion] of [["", "reduce"], ["transition-all duration-150", "no-preference"]] as const) {
    ok(`${l}: outline samples (white): ${await sampleOutline(page, cardForSamples, `sample-white-${cls ? "transition-all" : "plain"}-${motion}`, cls, motion)}`);
  }
  const pass = (what: string, s: Sign) => {
    assert.ok(s.pass, `${l}: presence: ${what} must PASS (${fmtSign(s)})`);
    ok(`${l}: presence: ${what} passes: ${fmtSign(s)}`);
  };
  const fail = (what: string, s: Sign) => {
    assert.ok(!s.pass && s.changed > 0, `${l}: presence: ${what} must be SEEN (changed pixels) and FAIL (${fmtSign(s)})`);
    ok(`${l}: presence: ${what} fails: ${fmtSign(s)}`);
  };
  const definition = (what: string, s: Sign, band: boolean) => {
    assert.match(s.indicator, TEAL_OUTLINE, `${l}: presence: ${what}: the teal outline ring is in the computed style (${s.indicator})`);
    if (band) assert.match(s.indicator, WHITE_BAND, `${l}: presence: ${what}: the white band is in the computed box-shadow (${s.indicator})`);
    else assert.doesNotMatch(s.indicator, WHITE_BAND, `${l}: presence: ${what}: the band is gone (${s.indicator})`);
  };

  // White card: the « Apprendre » card.
  const card = page.locator("div.rounded-2xl").filter({ has: page.locator('input[autocomplete="url"]') }).first();
  let s = await probeSign(page, scratch, card, "fallback-white", {});
  definition("the fallback on white", s, true);
  pass("the fallback (teal ring + band) on a white card", s);
  s = await probeSign(page, scratch, card, "fallback-shadow-sm-white", { cls: "shadow-sm" });
  definition("the fallback + shadow-sm on white", s, true);
  pass("the fallback + shadow-sm on a white card", s);
  s = await probeSign(page, scratch, card, "fallback-inline-shadow-white", INLINE_SHADOW);
  definition("the fallback + an inline box-shadow on white", s, false);
  pass("the fallback + an inline box-shadow (band lost, teal ring only) on a white card", s);

  // The gradient header of the scan dialog.
  await openScanDialog(page, L, stub);
  const header = scanDialog(page).locator("div.bg-gradient-to-br").first();
  await settle(header, "the scan dialog's gradient header");
  await noVox("the scan dialog");
  for (const [cls, motion] of [["", "reduce"], ["", "no-preference"], ["transition-all duration-150", "no-preference"]] as const) {
    ok(`${l}: outline samples (violet): ${await sampleOutline(page, header, `sample-violet-${cls ? "transition-all" : "plain"}-${motion}`, cls, motion)}`);
  }
  fail(
    "the OLD pink outline (no band) on the violet header",
    await probeSign(page, scratch, header, "old-pink-violet", { style: { outline: "2px solid #db2777", outlineOffset: "2px", boxShadow: "none" } }),
  );
  s = await probeSign(page, scratch, header, "fallback-violet", {});
  definition("the fallback on violet", s, true);
  pass("the fallback (its white band) on the violet header", s);
  s = await probeSign(page, scratch, header, "fallback-shadow-sm-violet", { cls: "shadow-sm" });
  definition("the fallback + shadow-sm on violet", s, true);
  pass("the fallback + shadow-sm on the violet header (the band survives a Tailwind shadow class)", s);
  s = await probeSign(page, scratch, header, "fallback-inline-shadow-violet", INLINE_SHADOW);
  definition("the fallback + an inline box-shadow on violet", s, false);
  fail('KNOWN DEGRADATION "teal only": the fallback + a non-Tailwind box-shadow on the violet header (band lost)', s);
  s = await probeSign(page, scratch, header, "definition-violet", { cls: "outline-none focus-visible:focus-ring" });
  definition("outline-none + focus-visible:focus-ring on violet", s, true);
  pass("outline-none + focus-visible:focus-ring on the violet header", s);
  const none = await probeSign(page, scratch, header, "none", { cls: "outline-none" });
  assert.ok(!none.pass && none.strong === 0, `${l}: presence: outline-none alone shows no sign (${fmtSign(none)})`);
  ok(`${l}: presence: outline-none alone → no sign: ${fmtSign(none)}`);
  await scanClose(page, L).click();
  await until("the scan dialog to close", scanDialog(page).waitFor({ state: "hidden" }));
  assertNoServerScans([account]);
}

/** Who the session endpoint names, through the page's own cookies ("" = nobody). */
async function sessionEmail(page: Page): Promise<string> {
  const r = await page.context().request.get(`${BASE()}/api/admin/auth/session`);
  assert.equal(r.status(), 200, "GET /api/admin/auth/session");
  const body = (await r.json().catch(() => null)) as { user?: { email?: string } } | null;
  return body?.user?.email ?? "";
}

/** The page's main content: <main> when it has one, else <body> (a page without <main> is still measured). */
async function pageReady(page: Page, what: string): Promise<void> {
  await until(`${what}: the document body`, page.locator("body").waitFor());
  // Polling pages may never go quiet: measured anyway, and said.
  await networkQuiet(page, `${what} loaded`, 500, 20_000).catch(() => console.log(`note: ${what}: the network was not quiet after 20 s; measured anyway`));
  const content = (await page.locator("main").count()) ? page.locator("main").first() : page.locator("body");
  await settle(content, `${what}: its main content`);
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
    // The signed-in sensor, probe first: the session endpoint names nobody
    // before the sign-in, then this account; else FAILED-SIGN-IN (never
    // measured as if signed in).
    // Signed out first: the public landing + sign-in / sign-up (their
    // failures are keyed "public: …", so the area PRs find them by name).
    const perKey = new Map<string, number>();
    let measured = 0;
    let presses = 0;
    {
      const seenPublic = new Set<string>();
      for (const p of PUBLIC_PAGES) {
        await page.goto(`${BASE()}/${l}${p}`);
        await pageReady(page, `${l} ${p || "/"}`);
        const r = await tabWalk(page, scratch, { skip: (t) => seenPublic.has(t.label) });
        presses += r.presses;
        for (const w of r.walked) {
          seenPublic.add(w.target.label);
          if (!w.sign) continue;
          measured++;
          if (w.sign.pass) continue;
          const key = `public: ${w.target.key}`;
          perKey.set(key, (perKey.get(key) ?? 0) + 1);
          lines.push(`  ${l} ${p || "/"} (public): ${w.target.label}: ${fmtSign(w.sign)}`);
        }
      }
    }
    assert.equal(await sessionEmail(page), "", `${l}: presence: before the sign-in, the session endpoint names nobody`);
    await signIn(page, l, accounts[i]);
    assert.ok(!/\/login(\/|$)/.test(new URL(page.url()).pathname), `${l}: FAILED-SIGN-IN: still on ${page.url()}`);
    assert.equal(await sessionEmail(page), accountEmail(accounts[i]), `${l}: FAILED-SIGN-IN: the session endpoint does not name ${accountEmail(accounts[i])}`);
    ok(`${l}: signed in (left /login; the session endpoint names ${accountEmail(accounts[i])}, and named nobody before)`);
    await presence(page, scratch, l, accounts[i]);

    const seen = new Set<string>();
    for (const p of PAGES) {
      await page.goto(`${BASE()}/${l}/dashboard/${p}`);
      await pageReady(page, `${l} ${p}`);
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
    ok(`${l} × 1280: ${measured} focusable elements measured on ${PUBLIC_PAGES.length} public + ${PAGES.length} tenant pages (${presses} Tab presses); ${[...perKey.values()].reduce((a, b) => a + b, 0)} below 3:1`);
    await context.close();
  }
  if (lines.length) console.log(`focus signs below 3:1 (known or not):\n${lines.join("\n")}`);
  const problems = signListProblems(failing, KNOWN_FOCUS_SIGNS, baseline);
  assert.deepEqual(problems, [], `every focus sign below 3:1 is a KNOWN one (focus-visible-known-failures.ts), and the list only shrinks:\n${problems.join("\n")}`);
  ok(`every failing focus sign is known (${[...failing.values()].reduce((a, b) => a + b, 0)} across ${failing.size} keys); the list only shrinks`);
});

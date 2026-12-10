// The probes of 90-focus-visible (its presence controls + the outline
// samples) and its page helpers, in a module so the slot runner's PREFLIGHT
// can run them alone, in about a minute, before the long run (a probe that
// fails there aborts the run before the sweep). Presence controls first:
// every measurement of the suite depends on them.
import {
  assert,
  assertNoServerScans,
  BASE,
  locale,
  networkQuiet,
  ok,
  openBusinessTile,
  openScanDialog,
  scanClose,
  scanDialog,
  settle,
  stubScan,
  until,
  type Locale,
} from "./helpers";
import { comparePixels, fmtSign, keyboardFocus, measureFocused, srgbPresence, type Sign } from "./focus-measure";
import type { Locator, Page } from "playwright-core";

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
type OutlineSample = { at: string; width: string; colour: string; style: string; ringVar: string; band: boolean };
const TEAL_2PX = (x: OutlineSample) => x.width === "2px" && x.style === "solid" && x.colour === "rgb(14, 116, 144)";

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
// Since run 5's fix (app/globals.css: outline colour + width preset on every
// element, focus switches only outline-style), the FIRST FRAME CHECK holds it:
// at focus (sync) and on frame 1 the outline is already 2px solid teal, or the
// probe FAILS red. The band (a box-shadow) is read too: `bandFirst` makes its
// presence at t0 + frame 1 a requirement (the utility, whose transition list
// drops box-shadow); otherwise its lag is only REPORTED (the fallback on an
// element with its own transition utility: the named, timed limitation).
/**
 * The sample matrix: plain / transition-all × reduced motion on / off (the
 * fallback), and the utility under transition-all. bandFirst: the band must
 * be there at focus + frame 1 (the elements whose transition list the
 * definition controls); false = its lag is reported (the fallback under an
 * element's own transition-all: the named limitation).
 */
const SAMPLE_CASES: readonly (readonly [string, string, "reduce" | "no-preference", boolean])[] = [
  ["plain", "", "reduce", true],
  ["plain", "", "no-preference", true],
  ["transition-all", "transition-all duration-150", "reduce", false],
  ["transition-all", "transition-all duration-150", "no-preference", false],
  ["utility-transition-all", "outline-none transition-all duration-150 focus-visible:focus-ring", "no-preference", true],
];

/**
 * The preset paints nothing by itself (VP condition): an UNFOCUSED button
 * looks the same, pixel for pixel, with the outline preset and with it
 * removed, in normal and in forced-colors mode. Presence control: the same
 * comparison SEES a planted outline-style: solid on the unfocused button.
 */
async function presetPaintsNothing(page: Page, scratch: Page, host: Locator, l: Locale): Promise<void> {
  const el = await plantProbe(host, "preset", {});
  await el.scrollIntoViewIfNeeded();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const shot = async () => {
    const b = await el.boundingBox();
    if (!b) throw new Error("preset probe: no box");
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return page.screenshot({ clip: { x: Math.max(0, b.x - 8), y: Math.max(0, b.y - 8), width: b.width + 16, height: b.height + 16 }, animations: "disabled", caret: "hide" });
  };
  const noPreset = "*{outline-color:initial!important;outline-width:initial!important;outline-offset:0!important}";
  try {
    for (const forced of ["none", "active"] as const) {
      await page.emulateMedia({ forcedColors: forced });
      const withPreset = await shot();
      const tag = await page.addStyleTag({ content: noPreset });
      const without = await shot();
      await tag.evaluate((t) => (t as Element).remove());
      const px = await comparePixels(scratch, withPreset, without);
      assert.equal(px.changed, 0, `${l}: the outline preset paints something on an UNFOCUSED button (forced colors ${forced}): ${px.changed} pixels differ`);
      // presence: a planted outline-style: solid IS seen
      await el.evaluate((e) => ((e as HTMLElement).style.outlineStyle = "solid"));
      const planted = await shot();
      await el.evaluate((e) => ((e as HTMLElement).style.outlineStyle = ""));
      const seen = await comparePixels(scratch, planted, withPreset);
      assert.ok(seen.changed > 0, `${l}: presence: the comparison must see a planted outline (forced colors ${forced})`);
      ok(`${l}: the outline preset paints nothing on an unfocused button (forced colors ${forced}: 0 pixels differ; a planted outline-style: solid → ${seen.changed} pixels)`);
    }
  } finally {
    await page.emulateMedia({ forcedColors: "none" });
    await el.evaluate((e) => e.remove());
  }
}

async function sampleOutline(page: Page, host: Locator, name: string, cls: string, motion: "reduce" | "no-preference", bandFirst = false): Promise<string> {
  await page.emulateMedia({ reducedMotion: motion });
  try {
    const el = await plantProbe(host, name, { cls });
    await el.scrollIntoViewIfNeeded();
    await page.keyboard.press("Shift");
    const r = await el.evaluate(async (e) => {
      const read = (at: string) => {
        const s = getComputedStyle(e);
        return { at, width: s.outlineWidth, colour: s.outlineColor, style: s.outlineStyle, ringVar: s.getPropertyValue("--focus-ring-color").trim(), band: s.boxShadow.includes("rgb(255, 255, 255) 0px 0px 0px 2px") };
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
    const bandAt = r.out.findIndex((x: OutlineSample) => x.band);
    const bandNote = bandAt < 0 ? "band: never" : `band from ${r.out[bandAt].at}`;
    const line = `${name} [reduced-motion ${motion}; transition ${r.transition}; :focus-visible ${r.fv}] ${moved ? "MOVES" : "STEADY"}; ${bandNote}: ${r.out.map((x: OutlineSample) => `${x.at}: ${x.width} ${x.style} ${x.colour}${x.band ? " +band" : ""}`).join(" | ")}`;
    console.log(`outline samples: ${line}`);
    // THE FIRST FRAME CHECK (fails red): 2px solid teal at focus and on frame 1.
    assert.ok(r.fv, `${name}: focused but not :focus-visible`);
    assert.ok(TEAL_2PX(r.out[0]) && TEAL_2PX(r.out[1]), `FIRST FRAME: ${name}: the outline must be 2px solid teal at focus and on frame 1 (a flash otherwise): ${line}`);
    if (bandFirst) assert.ok(r.out[0].band && r.out[1].band, `FIRST FRAME: ${name}: the band must be there at focus and on frame 1: ${line}`);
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

export async function presence(page: Page, scratch: Page, l: Locale, account: number): Promise<void> {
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
  await presetPaintsNothing(page, scratch, cardForSamples, l);
  for (const [kind, cls, motion, bandFirst] of SAMPLE_CASES) {
    ok(`${l}: outline samples (white): ${await sampleOutline(page, cardForSamples, `sample-white-${kind}-${motion}`, cls, motion, bandFirst)}`);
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
  for (const [kind, cls, motion, bandFirst] of SAMPLE_CASES) {
    ok(`${l}: outline samples (violet): ${await sampleOutline(page, header, `sample-violet-${kind}-${motion}`, cls, motion, bandFirst)}`);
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
export async function sessionEmail(page: Page): Promise<string> {
  const r = await page.context().request.get(`${BASE()}/api/admin/auth/session`);
  assert.equal(r.status(), 200, "GET /api/admin/auth/session");
  const body = (await r.json().catch(() => null)) as { user?: { email?: string } } | null;
  return body?.user?.email ?? "";
}

/**
 * A page ready to measure: its body, a quiet network (a polling page may
 * never go quiet: measured anyway, and said), and its main content (<main>,
 * else <body>) still. A page that never stops moving is MEASURED ANYWAY with
 * a note naming what keeps moving (the running finite animations: target +
 * name), never a hard wait: the context runs with reduced motion emulated,
 * so a page still moving then ignores the user's motion preference (a product
 * finding, reported as such).
 */
/** How long pageReady waits for the main content to stand still before measuring anyway (with a note). */
export const STILL_MS = 5_000;

export async function pageReady(page: Page, what: string): Promise<string | null> {
  await until(`${what}: the document body`, page.locator("body").waitFor());
  await networkQuiet(page, `${what} loaded`, 500, 20_000).catch(() => console.log(`note: ${what}: the network was not quiet after 20 s; measured anyway`));
  const content = (await page.locator("main").count()) ? page.locator("main").first() : page.locator("body");
  // Visible: the usual timeout (a missing page still fails, named).
  await until(`${what}: its main content to be visible`, content.waitFor({ state: "visible" }));
  try {
    // Still: at most STILL_MS. The pages that never stop (the landing's
    // badge transition, billing's ring: 5 notes per full run, every run) are
    // measured anyway whatever the wait, so 15 s each bought nothing (trimmed
    // 10/12: ~50 s per run); a page that settles does so in a few frames.
    await settle(content, `${what}: its main content`, STILL_MS);
    return null;
  } catch {
    const moving = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === "running")
        .slice(0, 12)
        .map((a) => {
          const t = (a.effect as KeyframeEffect | null)?.target as Element | null;
          const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? a.constructor.name;
          const sel = t ? `${t.tagName.toLowerCase()}.${String(t.getAttribute("class") ?? "").split(/\s+/).slice(0, 4).join(".")}` : "?";
          const it = a.effect?.getComputedTiming().iterations;
          return `${sel} [${a.constructor.name} ${name}, iterations ${it}]`;
        }),
    );
    const note = `${what}: never stopped moving under reduced motion (measured anyway); running: ${moving.join("; ") || "(no running animation: the box itself kept moving)"}`;
    console.log(`note: ${note}`);
    return note;
  }
}


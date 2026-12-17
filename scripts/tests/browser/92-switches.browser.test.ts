// EVERY SWITCH IS THE ONE SWITCH, AND ITS FOCUS SIGN IS >= 3:1 (the toggles
// area PR of the focus-style migration, VP decision 09/12). Every switch is
// components/bricks/Switch.tsx: a native button role=switch whose focus sign
// is the one definition (`focus-visible:focus-ring`: the teal outline ring +
// the white band) on the button, which IS the track.
//
// fr 390 in FULL, fr 1280 / he 1280 / he 390 in ONE PASS (the trim: COMBOS
// below). he 1280 is the NAMED PASS `rtl-desktop` (scripts/lib/browser-passes.mjs,
// VP 15/12): the default run skips it with one line naming the pass (its
// presence controls still run on fr 390); `--pass rtl-desktop` runs it alone,
// with its own presence controls. Its own accounts (ACCOUNTS.switches), on every tenant
// page that shows a migrated switch:
//   - my-agent ?tile=voice (ToggleRow ×2), ?tile=persona (ToggleRow),
//     ?tile=tools (CapabilityRow, per plan), ?tile=notifs (NotifChannelCard,
//     the J-1 reminder, the owner digest, the owner e-mail card when loaded);
//   - ?tile=business, « Remplir à la main » + « Ajouter un établissement »:
//     the centre drawer's 7 day switches (centres-section); at 390 (fr, he)
//     also its 14 time inputs: each value + the clock icon + 24 px fits its
//     content box (VP 15/12, hoursFit: « 09:0 » was cut);
//   - settings (DeveloperModeSwitch); clients (crm AgentToggle, when loaded).
// NOT reachable here (said, not skipped silently): the wow demo
// (dashboard-preview: admin only), agent-editor (campaign agents: premium /
// admin), ConnectorsList (behind the CLIENT_AGENT switch, unset in the run).
//
// For EVERY switch reached by real Tab presses (one pass: (a) + one Space
// flip; full, fr 390: all of it):
//   (a) its focus sign (focus-measure.ts: focused vs blurred pixels, WCAG
//       contrast against the same pixel unfocused) passes (>= 3:1 over
//       SIGN_SHARE of its perimeter);
//   (b) Space flips aria-checked (and Space again flips it back); the first
//       switch of each page also with Enter;
//   (c) the request it makes is the one it made on main: a form switch
//       (tiles) makes NO request (the form's dock shows « unsaved »); an
//       immediate one makes ITS request with the new state in the body
//       (settings: PUT /api/dashboard/account {developerMode}; clients:
//       POST /api/dashboard/tile-toggles {<tile>: bool}). And one form
//       switch (voice, fr 390: the full combo) is SAVED twice through the dock:
//       the same writes both times, differing in a flipped boolean.
//
// PRESENCE CONTROLS FIRST (fail fast; on fr 390 and he 1280, on the notifs tile,
// the first switch reached by Tab): the old cyan ring (48ff984's
// `focus-visible:ring-2 ring-[#22d3ee] ring-offset-2`, re-created by a
// stylesheet on the REAL switch) → RED (the BEFORE number); the switch with
// no focus sign (the definition removed, outline-none) → RED, nothing seen;
// the switch as shipped → PASS with the teal ring + the white band in its
// computed style (the AFTER number); the centre drawer without its
// scroll-padding → its last day's switch under the footer; the drawer's time
// inputs with a planted 60 px width → their text cut (hoursFit). Then every
// failure is COLLECTED (and captured with --captures) and the suite fails
// once at the end, listing them.
import {
  accountEmail,
  ACCOUNTS,
  assert,
  BASE,
  captureForReview,
  locale,
  networkQuiet,
  newSession,
  notCoveredBy,
  ok,
  runSuite,
  saveButton,
  settle,
  saveDock,
  signIn,
  until,
  waitUntil,
  type L,
  type Locale,
  type Width,
} from "./helpers";
import { fmtSign, installSrgb, keyboardFocus, measureFocused, type Sign } from "./focus-measure";
import { pageReady } from "./focus-probes";
import { FitReport } from "./width-fit";
import { leaves, saveDiff, saveProblem, type Write } from "./switch-save-diff";
import { newWalk, walkStep } from "./tab-walk-step";
import type { ElementHandle, Page, Request } from "playwright-core";
import { isRtlDesktop, movedSkipLine, switchesComboRuns } from "../../lib/browser-passes.mjs";

/**
 * The trim (VP, 10/12, the #632 way; the browser step under 5 min): FULL
 * repeats on ONE combo, fr 390 (the mobile + drawer case): every switch,
 * Space + Enter, back again, the request / dock checks, the voice save. The
 * other three: ONE PASS per switch (Tab focus, the drawer's not-covered
 * check, the focus sign, one Space flip of aria-checked; an immediate switch
 * (settings / clients) is flipped back so the account's state is unchanged).
 * The presence controls (fail fast) run on fr 390 and he 1280 (he 1280: with the
 * pass `rtl-desktop` only; the default run keeps fr 390): both locales,
 * both widths. fr 390 first, so they stop the run before anything else.
 */
type Combo = { l: Locale; w: Width; full: boolean; presence: boolean };
const COMBOS: Combo[] = [
  { l: "fr", w: 390, full: true, presence: true },
  { l: "fr", w: 1280, full: false, presence: false },
  { l: "he", w: 1280, full: false, presence: true },
  { l: "he", w: 390, full: false, presence: false },
];

/**
 * Opens a « Mon agent » tile with a real click on the page already loaded
 * (no reload per tile: the trim), and waits for its OWN panel
 * (data-tile-panel, #631) to be visible and still.
 */
async function openTile(page: Page, id: string, what: string): Promise<void> {
  const t = page.locator(`[data-tile="${id}"]`).first();
  await until(`${what}: the ${id} tile`, t.waitFor());
  if ((await t.getAttribute("aria-pressed")) !== "true") await t.click();
  await until(`${what}: the ${id} tile open`, page.locator(`[data-tile="${id}"][aria-pressed="true"]`).first().waitFor());
  await settle(page.locator(`[data-tile-panel="${id}"]`).first(), `${what}: the ${id} panel`);
}

/** "timing: switches · <section> <s>" lines: the gate's browser step is measured per section. */
let mark = Date.now();
function timing(section: string): void {
  const now = Date.now();
  console.log(`timing: switches · ${section} ${((now - mark) / 1000).toFixed(1)}s`);
  mark = now;
}

type Save = { kind: "form" } | { kind: "immediate"; method: string; url: RegExp };
/** open: what makes the switches show; scope: walk only inside it, from where the focus is after open (a drawer). */
/** tile: a « Mon agent » tile, opened by a real click on the page loaded ONCE per combo (path is then unused). */
type Where = { name: string; path: string; tile?: string; min: number; save: Save; open?: (page: Page, L: L) => Promise<void>; scope?: string };

/** The voice tile's switches are in its « Plus de réglages » section (MoreSettings): open it. */
const openMoreSettings = async (page: Page, L: L) => {
  const b = page.getByRole("button", { name: L.BR.moreSettings, exact: true }).first();
  await until(`« ${L.BR.moreSettings} »`, b.waitFor());
  if ((await b.getAttribute("aria-expanded")) === "false") await b.click();
  await until(`« ${L.BR.moreSettings} » open`, page.locator('button[aria-expanded="true"]').filter({ hasText: L.BR.moreSettings }).first().waitFor());
};

/** The voice tile is the voice module: its « Plus de réglages » is the module's disclosure (data-vm-disclosure="more"). */
const openVoiceMoreSettings = async (page: Page, L: L) => {
  const b = page.locator('[data-voice-module] [data-vm-disclosure="more"] button[aria-expanded]').first();
  await until(`the voice module's « ${L.BR.moreSettings} »`, b.waitFor());
  if ((await b.getAttribute("aria-expanded")) === "false") await b.click();
  await until(`the voice module's « ${L.BR.moreSettings} » open`, page.locator('[data-voice-module] [data-vm-disclosure="more"] button[aria-expanded="true"]').first().waitFor());
};

const FORM: Save = { kind: "form" };
const WHERE: Where[] = [
  { name: "voice tile (ToggleRow)", path: "dashboard/my-agent?tile=voice", tile: "voice", min: 2, save: FORM, open: openVoiceMoreSettings },
  // The AI-disclosure ToggleRow lives in the persona tile's « Plus de réglages » (PersonaBrick.tsx:182-186, DisclosureFields).
  { name: "persona tile (ToggleRow)", path: "dashboard/my-agent?tile=persona", tile: "persona", min: 1, save: FORM, open: openMoreSettings },
  // Per plan: 0 is reported, not failed.
  { name: "tools tile (CapabilityRow)", path: "dashboard/my-agent?tile=tools", tile: "tools", min: 0, save: FORM },
  // WhatsApp, the J-1 reminder, the owner digest (+ the owner e-mail card when its settings load).
  { name: "notifs tile (NotifChannelCard, reminder, digest, owner e-mail)", path: "dashboard/my-agent?tile=notifs", tile: "notifs", min: 3, save: FORM },
  {
    name: "business tile, centre drawer (centres-section, 7 days)",
    path: "dashboard/my-agent?tile=business", tile: "business",
    min: 7,
    save: FORM,
    open: async (page, L) => {
      await page.getByRole("button", { name: L.KB.fillByHand, exact: true }).first().click();
      await page.getByRole("button", { name: L.KB.addLocation, exact: false }).first().click();
      await until("the centre drawer", page.locator('[role="dialog"][aria-modal="true"]').first().waitFor());
      // The drawer moves the focus to its first field (an effect): the walk starts from there.
      await waitUntil("the focus inside the centre drawer", () => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"][aria-modal="true"]')));
    },
    scope: '[role="dialog"][aria-modal="true"]',
  },
  { name: "settings (DeveloperModeSwitch)", path: "dashboard/settings", min: 1, save: { kind: "immediate", method: "PUT", url: /\/api\/dashboard\/account(\?|$)/ } },
  // The CRM toggles show once /api/dashboard/tile-toggles answers: 0 is reported, not failed.
  { name: "clients (crm AgentToggle)", path: "dashboard/clients", min: 0, save: { kind: "immediate", method: "POST", url: /\/api\/dashboard\/tile-toggles(\?|$)/ } },
];

const TEAL_OUTLINE = /outline 2px rgba\(14, 116, 144, 1\)/;
const WHITE_BAND = /rgba\(255, 255, 255, 1\) 0px 0px 0px 2px/;
const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const frames = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** The switch's name: aria-label, else the text of its aria-labelledby. */
const nameOf = (el: ElementHandle<Element>) =>
  el.evaluate((e) => {
    const by = e.getAttribute("aria-labelledby");
    const t = e.getAttribute("aria-label") || (by ? document.getElementById(by)?.textContent : "") || "";
    return t.trim().replace(/\s+/g, " ").slice(0, 50);
  });
const checkedOf = (el: ElementHandle<Element>) => el.evaluate((e) => e.getAttribute("aria-checked"));

/**
 * Real Tab presses (from the top unless `fromHere`): yields each NEW focused
 * role=switch (inside `scope` when given). Stops when the focus comes back to
 * an element already seen, leaves the document, or after `max` presses.
 */
async function* tabToSwitches(page: Page, opts: { fromHere?: boolean; scope?: string; max?: number } = {}): AsyncGenerator<ElementHandle<Element>> {
  await page.evaluate((fromHere) => {
    if (!fromHere) {
      (document.activeElement as HTMLElement | null)?.blur();
      window.scrollTo(0, 0);
    }
  }, !!opts.fromHere);
  // The stop rule (tab-walk-step.ts): a time input's sub-fields keep the same
  // activeElement over several presses ("repeat"), never read as a wrap.
  const state = newWalk();
  for (let i = 0; i < (opts.max ?? 300); i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate((scope) => {
      const a = document.activeElement;
      if (!a || a === document.body || a === document.documentElement) return null;
      const g = globalThis as unknown as { __swIds?: number };
      if (!a.hasAttribute("data-sw-id")) a.setAttribute("data-sw-id", String((g.__swIds = (g.__swIds ?? 0) + 1)));
      return { id: a.getAttribute("data-sw-id") as string, isSwitch: a.getAttribute("role") === "switch" && (!scope || !!a.closest(scope)) };
    }, opts.scope ?? "");
    const step = walkStep(state, info?.id ?? null);
    if (step === "stop") return;
    if (step === "repeat" || !info?.isSwitch) continue;
    const el = (await page.evaluateHandle(() => document.activeElement)).asElement();
    if (el) yield el;
  }
}

/** The page's write requests to /api/ while `fn` runs, then until the network is quiet. */
async function writesDuring(page: Page, what: string, fn: () => Promise<void>): Promise<Request[]> {
  const seen: Request[] = [];
  const on = (r: Request) => {
    if (WRITE.has(r.method()) && /\/api\//.test(new URL(r.url()).pathname)) seen.push(r);
  };
  page.on("request", on);
  try {
    await fn();
    await frames(page);
    await networkQuiet(page, what, 300);
  } finally {
    page.off("request", on);
  }
  return seen;
}

const writeOf = (r: Request): Write => ({ method: r.method(), path: new URL(r.url()).pathname, body: bodyOf(r) });
const bodyOf = (r: Request): unknown => {
  try {
    return r.postDataJSON();
  } catch {
    return r.postData();
  }
};

let failShots = 0;
/**
 * Records a failure AND its review capture (only with --captures; a capture
 * never fails the suite), named by the message: the locale, width, page,
 * switch and check (run 2's failures had none).
 */
async function fail(page: Page, failures: string[], msg: string): Promise<void> {
  failures.push(msg);
  const slug = msg.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 100);
  const shot = `fail-${String(++failShots).padStart(2, "0")}-${slug}`;
  if ((await captureForReview(page, shot)) && process.env.BROWSER_CAPTURES_DIR) console.log(`failure capture: switches-${shot}.png`);
}

/** Presses `key` on the focused switch; waits for aria-checked to flip; returns [before, after]. */
async function press(page: Page, el: ElementHandle<Element>, key: "Space" | "Enter"): Promise<[string | null, string | null]> {
  const before = await checkedOf(el);
  await page.keyboard.press(key);
  await waitUntil(`aria-checked to flip on ${key}`, async () => (await checkedOf(el)) !== before, 3_000).catch(() => {});
  return [before, await checkedOf(el)];
}

// ── Presence controls: the sensor sees the old cyan ring and "no sign" as RED ──
const OLD_CYAN = `[data-sw-before]:focus-visible { outline: none !important; box-shadow: 0 0 0 2px #fff, 0 0 0 4px #22d3ee !important; }`;

async function presence(page: Page, scratch: Page, l: Locale, w: Width): Promise<{ before: Sign; after: Sign }> {
  await page.goto(`${BASE()}/${l}/dashboard/my-agent?tile=notifs`);
  await pageReady(page, `${l} ${w} notifs (presence)`);
  await page.addStyleTag({ content: OLD_CYAN });
  const it = tabToSwitches(page);
  const first = (await it.next()).value as ElementHandle<Element> | undefined;
  assert.ok(first, `${l} ${w}: presence: a switch is reached by Tab on the notifs tile`);
  await it.return(undefined);
  const name = await nameOf(first);
  // As shipped → PASS, the definition in its computed style (the AFTER number).
  const after = await measureFocused(page, scratch, first);
  assert.ok(after, `${l} ${w}: presence: « ${name} » measured`);
  assert.match(after.indicator, TEAL_OUTLINE, `${l} ${w}: presence: the teal outline ring on « ${name} » (${after.indicator})`);
  assert.match(after.indicator, WHITE_BAND, `${l} ${w}: presence: the white band on « ${name} » (${after.indicator})`);
  assert.ok(after.pass, `${l} ${w}: presence: « ${name} » as shipped must PASS (${fmtSign(after)})`);
  ok(`${l} ${w}: presence: « ${name} » as shipped (focus-visible:focus-ring) PASSES: ${fmtSign(after)}`);
  // The OLD cyan ring (48ff984), on the same real switch → RED (the BEFORE number).
  const oldClass = (await first.getAttribute("class")) ?? "";
  await first.evaluate((e, c) => {
    e.setAttribute("class", c.replace(/\bfocus-visible:focus-ring\b/, "outline-none"));
    e.setAttribute("data-sw-before", "");
  }, oldClass);
  await keyboardFocus(page, first);
  const before = await measureFocused(page, scratch, first);
  assert.ok(before && before.changed > 0 && !before.pass, `${l} ${w}: presence: the OLD cyan ring must be SEEN and FAIL (${before ? fmtSign(before) : "not measured"})`);
  ok(`${l} ${w}: presence: the OLD cyan ring (ring-2 #22d3ee + ring-offset-2) on « ${name} » FAILS: ${fmtSign(before)}`);
  // No focus sign at all (the definition removed, outline-none) → RED, nothing strong seen.
  await first.evaluate((e) => e.removeAttribute("data-sw-before"));
  await keyboardFocus(page, first);
  const none = await measureFocused(page, scratch, first);
  assert.ok(none && !none.pass && none.strong === 0, `${l} ${w}: presence: a switch with no focus sign must FAIL with nothing seen (${none ? fmtSign(none) : "not measured"})`);
  ok(`${l} ${w}: presence: « ${name} » with no focus sign FAILS: ${fmtSign(none)}`);
  await first.evaluate((e, c) => e.setAttribute("class", c), oldClass);
  return { before, after };
}

// ── The centre drawer: a switch reached by Tab is clear of its sticky bars ──
// Run 2: Friday / Saturday's switches sat under the drawer's sticky footer
// (Done / Delete): the ring drawn, hidden. The fix (centres-section.tsx): the
// bars' real heights → --drawer-head-h / --drawer-foot-h on the scroll
// container ([data-drawer-scroll]) → its scroll-padding.
const DRAWER_FOOT = '[role="dialog"][aria-modal="true"] [data-drawer-foot]';
const DRAWER_HEAD = '[role="dialog"][aria-modal="true"] header';

/** null when the focused switch is clear of the drawer's footer and header (sampled elementFromPoint), else what covers it. */
async function clearOfDrawerBars(page: Page, sw: ElementHandle<Element>): Promise<string | null> {
  await sw.evaluate((e) => {
    document.querySelectorAll("[data-sw-cover]").forEach((x) => x.removeAttribute("data-sw-cover"));
    e.setAttribute("data-sw-cover", "");
  });
  await frames(page);
  const me = page.locator("[data-sw-cover]");
  const foot = await notCoveredBy(me, page.locator(DRAWER_FOOT));
  const head = await notCoveredBy(me, page.locator(DRAWER_HEAD));
  if (foot.covered) return `sticky footer (${foot.covered}/${foot.sampled} points)`;
  if (head.covered) return `sticky header (${head.covered}/${head.sampled} points)`;
  if (foot.sampled < foot.samples) return `viewport edge (${foot.sampled}/${foot.samples} points inside)`;
  return null;
}

/**
 * Presence control (fail fast): the fix removed in-page (scroll-padding 0 on
 * the drawer's scroll container) → Tab through the drawer → the LOWEST control
 * Tab reached, the last day's closing time, IS under the footer. Below sm the
 * times sit on a second row under the day's switch (hours fit, VP 15/12): Tab
 * goes on from Saturday's switch to Saturday's times and scrolls the panel one
 * row further, so the switch itself ends above the footer; the times row is
 * the one the padding must keep clear (at 1280, one row: the same row as the
 * switch). Then the fix is back: the same control focused again is CLEAR of
 * both bars (the positive control), and the walk starts again from the first field.
 */
async function drawerPresence(page: Page, l: Locale, w: Width): Promise<void> {
  const reset = () =>
    page.evaluate(() => {
      const panel = document.querySelector<HTMLElement>("[data-drawer-scroll]");
      if (panel) panel.scrollTop = 0;
      panel?.querySelector<HTMLInputElement>("input")?.focus();
    });
  const vars = await page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>("[data-drawer-scroll]");
    const cs = panel ? getComputedStyle(panel) : null;
    return { foot: panel?.style.getPropertyValue("--drawer-foot-h") ?? "", pb: cs?.scrollPaddingBottom ?? "" };
  });
  assert.ok(parseFloat(vars.foot) > 0 && vars.pb === vars.foot, `${l} ${w}: the drawer's scroll-padding-bottom (${vars.pb}) is its footer's real height (--drawer-foot-h ${vars.foot})`);
  await page.evaluate(() => document.querySelector<HTMLElement>("[data-drawer-scroll]")?.style.setProperty("scroll-padding", "0px", "important"));
  await reset();
  let switches = 0;
  for await (const sw of tabToSwitches(page, { fromHere: true, scope: '[role="dialog"][aria-modal="true"]' })) if (sw) switches++;
  assert.ok(switches > 0, `${l} ${w}: presence: the drawer's day switches reached by Tab`);
  // The lowest control of the last day: its closing time (on the times row below sm, on the switch's row from sm).
  const lowest = (await page.evaluateHandle(() => [...document.querySelectorAll<HTMLInputElement>('[role="dialog"][aria-modal="true"] input[type="time"]')].filter((i) => !i.disabled).at(-1) ?? null)).asElement();
  assert.ok(lowest, `${l} ${w}: presence: the lowest ENABLED closing time (a closed day's times are disabled: not focusable)`);
  const name = await nameOf(lowest);
  // The SAME action in both arms, the way a keyboard user gets there: from the top, focus the control just before the
  // lowest one WITHOUT scrolling, then a REAL Tab onto it (keyboard focus scrolls it to the nearest edge, honouring
  // scroll-padding; a script focus() centres it instead, which would hide the difference). The Tab walk above stops at
  // the last switch, so the closing time was never focused by it.
  // Brought to the drawer's BOTTOM edge, the way a keyboard user scrolling down meets it: scrollIntoView({block:"end"})
  // honours scroll-padding exactly as the browser's focus scroll does. Without the padding the control ends under the
  // sticky footer; with it, clear. (A from-the-top Tab / focus() lands it mid-panel, which hides the difference.)
  const tabOnto = async () => {
    await reset();
    await lowest.evaluate((el) => el.scrollIntoView({ block: "end", behavior: "instant" }));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
  };
  await tabOnto();
  const covered = await clearOfDrawerBars(page, lowest);
  assert.ok(covered?.startsWith("sticky footer"), `${l} ${w}: presence: WITHOUT the scroll-padding, the last day's closing time (the lowest control Tab reached) must sit under the drawer's footer (got: ${covered ?? "clear"})`);
  await page.evaluate(() => document.querySelector<HTMLElement>("[data-drawer-scroll]")?.style.removeProperty("scroll-padding"));
  // Positive control: the padding back, the same control reached the same way is clear of both bars.
  await tabOnto();
  const clear = await clearOfDrawerBars(page, lowest);
  assert.equal(clear, null, `${l} ${w}: WITH the scroll-padding (${vars.pb}), the last day's closing time focused must be clear of the drawer's bars (got: ${clear})`);
  ok(`${l} ${w}: presence: without the drawer's scroll-padding, « ${name} » (the lowest control Tab reached) is under the ${covered}; with it (${vars.pb} = the footer's height) it is clear`);
  await reset();
}

// ── The centre drawer's times fit at 390 (VP 15/12: « 09:0 », the last digit under the clock icon) ──
// Every visible time input of the drawer: its value's text, in its own computed
// font (canvas measureText, suite 93's selectFit way), + the native clock icon
// + HOURS_FIT_HEADROOM must fit its content box (clientWidth - padding). The
// fix (centres-section.tsx): min-w-[6.5rem] and, below sm, the two times on
// their own row. Presence (the presence combo, fail fast): a planted
// `width: 60px !important` on the time inputs → RED.
/** Chromium's clock icon and its gap before the text (the old 55 px box showed 4 of « 09:00 »'s 5 glyphs: ~26 px). */
const HOURS_PICKER_ALLOWANCE = 28;
/** Spare room for font differences (Linux fonts measure wider than macOS). */
const HOURS_FIT_HEADROOM = 24;
const DRAWER_TIMES = '[role="dialog"][aria-modal="true"] input[type="time"]';

type TimeFit = { label: string; value: string; textW: number; roomW: number; fits: boolean };
async function timeFits(page: Page): Promise<TimeFit[]> {
  return page.evaluate(({ sel, icon, head }) => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    return [...document.querySelectorAll<HTMLInputElement>(sel)]
      .filter((i) => i.getBoundingClientRect().width > 0)
      .map((i) => {
        const cs = getComputedStyle(i);
        ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const textW = Math.ceil(ctx.measureText(i.value).width);
        const roomW = i.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        return { label: i.getAttribute("aria-label") ?? "", value: i.value, textW, roomW, fits: textW + icon + head <= roomW };
      });
  }, { sel: DRAWER_TIMES, icon: HOURS_PICKER_ALLOWANCE, head: HOURS_FIT_HEADROOM });
}

async function hoursFit(page: Page, l: Locale, w: Width, probe: boolean, failures: string[]): Promise<void> {
  // --captures only: the drawer's weekly hours as the owner sees them at this width (VP 15/12: « 09:0 »).
  if (process.env.BROWSER_CAPTURES_DIR) {
    await page.evaluate(() => document.querySelector('[role="dialog"][aria-modal="true"] input[type="time"]')?.scrollIntoView({ block: "start", behavior: "instant" }));
    await captureForReview(page, `vp${w}-${l}-centre-drawer-hours`);
  }
  const fits = await timeFits(page);
  if (fits.length < 14) await fail(page, failures, `${l} ${w} centre drawer: ${fits.length} visible time input(s), want 14 (7 days × 2)`);
  for (const f of fits.filter((x) => !x.fits)) {
    await fail(page, failures, `${l} ${w} centre drawer « ${f.label} »: « ${f.value} » does not fit (${f.textW} + ${HOURS_PICKER_ALLOWANCE} icon + ${HOURS_FIT_HEADROOM} px in ${f.roomW} px)`);
  }
  const tight = fits.reduce((m, f) => (f.roomW - f.textW < m.roomW - m.textW ? f : m), fits[0]);
  if (tight && fits.every((f) => f.fits)) ok(`${l} ${w} centre drawer: ${fits.length} time inputs, each value fits with the icon + ${HOURS_FIT_HEADROOM} px to spare (tightest: « ${tight.value} » ${tight.textW} + ${HOURS_PICKER_ALLOWANCE} + ${HOURS_FIT_HEADROOM} px in ${tight.roomW} px)`);
  if (!probe) return;
  // The plant: 60 px wide (min-width and flex released too, or the fix's min-w / flex-1 would win over `width`).
  await page.evaluate((css) => {
    const st = document.createElement("style");
    st.id = "planted-time-w";
    st.textContent = css;
    document.head.append(st);
  }, `${DRAWER_TIMES}{width:60px !important;min-width:0 !important;flex:none !important}`);
  const cut = await timeFits(page);
  await page.evaluate(() => document.getElementById("planted-time-w")?.remove());
  assert.ok(cut.length > 0 && cut.every((f) => !f.fits), `${l} ${w}: presence: a planted 60 px width on the time inputs must fail the fit check (${cut.filter((f) => f.fits).length}/${cut.length} still fit)`);
  ok(`${l} ${w}: presence: a planted 60 px width → every time input cut → RED (« ${cut[0].value} » ${cut[0].textW} px in ${cut[0].roomW} px)`);
  const back = await timeFits(page);
  assert.ok(back.every((f) => f.fits), `${l} ${w}: the planted width removed, the times fit again`);
}

/** The VP's 390 captures: the notifs tile's first switch focused by Tab, before (the old cyan ring) / after. */
async function vpCaptures(page: Page, l: Locale): Promise<void> {
  if (!process.env.BROWSER_CAPTURES_DIR) return;
  try {
    // VP 18/12: the deletion box with its retention sentences (payment / number records, the e-mail
    // fingerprint) at 390, to judge it isn't a wall of text.
    {
      await page.goto(`${BASE()}/${l}/dashboard/settings`);
      await pageReady(page, `${l} 390 settings (VP capture)`);
      const box = page.locator("div.border-red-200").filter({ has: page.locator("h2") }).last();
      if (await box.count()) {
        await box.evaluate((e) => e.scrollIntoView({ block: "center" }));
        await frames(page);
        await captureForReview(page, `vp390-${l}-deletion-box`);
      } else console.log(`note: VP capture ${l}: no deletion box on settings; not captured`);
    }
    await page.goto(`${BASE()}/${l}/dashboard/my-agent?tile=notifs`);
    await pageReady(page, `${l} 390 notifs (VP capture)`);
    // #762: the transfer number's country-prefix select (« +972 ») with its room at 390.
    {
      const prefix = page.locator("select").filter({ hasText: "+972" }).first();
      if (await prefix.count()) {
        await prefix.evaluate((e) => e.scrollIntoView({ block: "center" }));
        await frames(page);
        await captureForReview(page, `vp390-${l}-transfer-prefix`);
      } else console.log(`note: VP capture ${l}: no « +972 » prefix select on the notifs tile; not captured`);
    }
    await page.addStyleTag({ content: OLD_CYAN });
    const it = tabToSwitches(page);
    const sw = (await it.next()).value as ElementHandle<Element> | undefined;
    await it.return(undefined);
    if (!sw) return void console.log(`note: VP capture ${l}: no switch reached by Tab; not captured`);
    await sw.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await frames(page);
    await captureForReview(page, `vp390-switch-${l}-after`);
    const cls = (await sw.getAttribute("class")) ?? "";
    await sw.evaluate((e, c) => {
      e.setAttribute("class", c.replace(/\bfocus-visible:focus-ring\b/, "outline-none"));
      e.setAttribute("data-sw-before", "");
    }, cls);
    await keyboardFocus(page, sw);
    await captureForReview(page, `vp390-switch-${l}-before`);
    await sw.evaluate((e, c) => (e.setAttribute("class", c), e.removeAttribute("data-sw-before")), cls);
    console.log(`VP capture: vp390-switch-${l}-{before,after} (390 × 844, « ${await nameOf(sw)} » focused by Tab; before = the old cyan ring re-created)`);
  } catch (e) {
    console.log(`note: VP capture ${l} failed: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
  }
}

/** One form switch saved twice through the dock (on, then back): the same writes, a boolean flipped. */
async function formSave(page: Page, l: Locale, failures: string[]): Promise<void> {
  const L = locale(l);
  await page.goto(`${BASE()}/${l}/dashboard/my-agent?tile=voice`);
  await pageReady(page, `${l} 390 voice (save)`);
  await openVoiceMoreSettings(page, L);
  const it = tabToSwitches(page);
  const sw = (await it.next()).value as ElementHandle<Element> | undefined;
  await it.return(undefined);
  if (!sw) return void await fail(page, failures, `${l} 390 voice: no switch reached by Tab for the save check`);
  const name = await nameOf(sw);
  const saves: Request[][] = [];
  for (let k = 0; k < 2; k++) {
    await keyboardFocus(page, sw);
    const [b, a] = await press(page, sw, "Space");
    if (a === b) return void await fail(page, failures, `${l} 390 voice « ${name} »: Space did not flip aria-checked before save ${k + 1}`);
    await until(`« ${L.DC.unsavedChanges} » in the dock`, saveDock(page).getByText(L.DC.unsavedChanges, { exact: true }).waitFor());
    saves.push(await writesDuring(page, `${l} voice save ${k + 1}`, () => saveButton(page).click()));
    await until("the dock to leave once saved", saveDock(page).getByText(L.DC.unsavedChanges, { exact: true }).waitFor({ state: "hidden" }));
  }
  const [a, b] = saves.map((rs) => rs.map(writeOf));
  const problem = saveProblem(a, b);
  const d = saveDiff(a, b);
  if (problem) await fail(page, failures, `${l} 390 voice « ${name} »: ${problem}`);
  else ok(`${l} 390 voice « ${name} »: saved on then off through the dock: the same writes (${a.map((w) => `${w.method} ${w.path}`).join(", ")}), flipped ${d.flipped.join("; ")}`);
  if (d.other.length) console.log(`note: ${l} voice saves also differ in: ${d.other.join("; ")}`);
}

void runSuite(async () => {
  const accounts = ACCOUNTS.switches;
  // The combos of this run's passes: he 1280 is `rtl-desktop`, one skip line when it does not run.
  const combos = COMBOS.filter(({ l, w, full }) => {
    if (switchesComboRuns(l, w)) return true;
    if (isRtlDesktop(l, w)) console.log(movedSkipLine("rtl-desktop", `switches · ${l} ${w} (${full ? "full" : "one pass"})`));
    return false;
  });
  const failures: string[] = [];
  const fitReport = new FitReport();
  const numbers: string[] = [];
  let reached = 0;
  for (const { l, w, full, presence: probe } of combos) {
    const i = l === "fr" ? 0 : 1;
    const L = locale(l);
    const combo = `${l} ${w} (${full ? "full" : "one pass"})`;
    const { context, page } = await newSession(l, w);
    const scratch = await context.newPage();
    await installSrgb(context, page, scratch);
    // Leaving a page with a pending edit (the centre drawer's form): the
    // browser's « leave the page? » is accepted (nothing here is saved).
    page.on("dialog", (d) => void (d.type() === "beforeunload" ? d.accept() : d.dismiss()));
    await signIn(page, l, accounts[i]);
    assert.ok(!/\/login(\/|$)/.test(new URL(page.url()).pathname), `${l} ${w}: FAILED-SIGN-IN as ${accountEmail(accounts[i])}`);
    timing(`${combo} · sign-in`);
    // ── Presence controls first: fail fast ──
    if (probe) {
      const p = await presence(page, scratch, l, w);
      numbers.push(`${l} ${w}: BEFORE (cyan) median ${p.before.median?.toFixed(2) ?? "–"}:1, share ${p.before.share.toFixed(2)} FAIL → AFTER (the definition) median ${p.after.median?.toFixed(2) ?? "–"}:1, share ${p.after.share.toFixed(2)} PASS`);
      timing(`${combo} · presence (cyan / no sign / as shipped)`);
    }
    // ── Every switch of every page: collected, then failed once ──
    // « Mon agent » loads ONCE per combo; its tiles open in turn by a click (business last: its drawer dirties the form).
    let onMyAgent = false;
    for (const where of WHERE) {
      if (where.tile) {
        if (!onMyAgent) {
          await page.goto(`${BASE()}/${l}/dashboard/my-agent`);
          await pageReady(page, `${l} ${w} my-agent`);
          onMyAgent = true;
        }
        await openTile(page, where.tile, `${l} ${w} ${where.name}`);
      } else {
        onMyAgent = false;
        await page.goto(`${BASE()}/${l}/${where.path}`);
        await pageReady(page, `${l} ${w} ${where.name}`);
      }
      if (where.open) await where.open(page, L);
      if (where.scope && w === 390) await hoursFit(page, l, w, probe, failures);
      // The Linux-font width check on this same page / tile (390 only; no extra load): offenders collected, asserted once at the end.
      if (w === 390) await fitReport.page(page, `${l} 390 ${where.name}`);
      if (where.scope && probe) await drawerPresence(page, l, w);
      let n = 0;
      for await (const sw of tabToSwitches(page, { fromHere: !!where.scope, scope: where.scope })) {
        n++;
        const name = await nameOf(sw);
        const at = `${l} ${w} ${where.name} « ${name} »`;
        // (a) the focus sign, and (drawer) the switch clear of its sticky bars
        if (where.scope) {
          const c = await clearOfDrawerBars(page, sw);
          if (c) await fail(page, failures, `${at}: focused by Tab, but under the drawer's ${c}`);
        }
        const s = await measureFocused(page, scratch, sw);
        if (!s) await fail(page, failures, `${at}: focused by Tab but not measurable (no box in the viewport)`);
        else if (!s.pass) await fail(page, failures, `${at}: focus sign below 3:1: ${fmtSign(s)}`);
        if (!full) {
          // ONE PASS: one Space flip of aria-checked; an immediate switch is flipped back (its save restores the account).
          const flip = await press(page, sw, "Space");
          if (flip[0] === flip[1]) await fail(page, failures, `${at}: Space did not flip aria-checked (${flip[0]})`);
          else if (where.save.kind === "immediate") {
            await waitUntil(`${at}: enabled again after its save`, () => sw.evaluate((e) => !(e as HTMLButtonElement).disabled));
            await keyboardFocus(page, sw);
            const back = await press(page, sw, "Space");
            if (back[1] !== flip[0]) await fail(page, failures, `${at}: Space again did not flip it back (${back[0]} → ${back[1]}, want ${flip[0]})`);
            await waitUntil(`${at}: enabled again`, () => sw.evaluate((e) => !(e as HTMLButtonElement).disabled));
          }
          if (!(await sw.evaluate((e) => e === document.activeElement))) await keyboardFocus(page, sw);
          continue;
        }
        // FULL: (b) + (c) Space (and Enter on the first), the request made, back again
        for (const key of n === 1 ? (["Space", "Enter"] as const) : (["Space"] as const)) {
          let flip: [string | null, string | null] = [null, null];
          let back: [string | null, string | null] = [null, null];
          const go = await writesDuring(page, `${at} ${key}`, async () => void (flip = await press(page, sw, key)));
          if (flip[0] === flip[1]) {
            await fail(page, failures, `${at}: ${key} did not flip aria-checked (${flip[0]})`);
            continue;
          }
          if (where.save.kind === "form") {
            if (go.length) await fail(page, failures, `${at}: a form switch made a request on ${key} (main makes none): ${go.map((r) => `${r.method()} ${r.url()}`).join(", ")}`);
            // The WhatsApp switch alone: turning it on sets notifs-panel's LOCAL
            // `whatsappOn` only (notifs-panel.tsx:71-86, the same on main); the form
            // changes when a number is typed or it is turned off. No dock check for it
            // (aria-checked and "no request" are still checked above).
            else if (!/WhatsApp/.test(name) && !(await saveDock(page).getByText(L.DC.unsavedChanges, { exact: true }).isVisible())) await fail(page, failures, `${at}: ${key} left the form clean (no « ${L.DC.unsavedChanges} »)`);
          } else {
            const mine = go.filter((r) => r.method() === (where.save as { method: string }).method && (where.save as { url: RegExp }).url.test(r.url()));
            const want = flip[1] === "true";
            if (mine.length !== 1) await fail(page, failures, `${at}: ${key} made ${mine.length} ${where.save.method} ${where.save.url} (want 1; all writes: ${go.map((r) => `${r.method()} ${new URL(r.url()).pathname}`).join(", ") || "none"})`);
            else if (![...leaves(bodyOf(mine[0])).values()].includes(want)) await fail(page, failures, `${at}: ${key}'s request body does not carry the new state ${want}: ${mine[0].postData()}`);
          }
          // Back to where it was (the account's state is restored), focus kept or given back.
          await waitUntil(`${at}: enabled again after its save`, () => sw.evaluate((e) => !(e as HTMLButtonElement).disabled));
          if (!(await sw.evaluate((e) => e === document.activeElement))) {
            console.log(`note: ${at}: the focus left the switch during its save (disabled while saving; the same on main)`);
            await keyboardFocus(page, sw);
          }
          await writesDuring(page, `${at} ${key} back`, async () => void (back = await press(page, sw, key)));
          if (back[1] !== flip[0]) await fail(page, failures, `${at}: ${key} again did not flip it back (${back[0]} → ${back[1]}, want ${flip[0]})`);
          await waitUntil(`${at}: enabled again`, () => sw.evaluate((e) => !(e as HTMLButtonElement).disabled));
          if (!(await sw.evaluate((e) => e === document.activeElement))) await keyboardFocus(page, sw);
        }
      }
      reached += n;
      if (n < where.min) await fail(page, failures, `${l} ${w} ${where.name}: ${n} switch(es) reached by Tab, want >= ${where.min}`);
      else if (full) ok(`${l} ${w} ${where.name}: ${n} switch(es) reached by Tab: focus sign measured, Space${n ? " (+ Enter on the first)" : ""} flips aria-checked and back, ${where.save.kind === "form" ? "no request (the form's dock)" : `its ${where.save.method} request`}${n === 0 ? " (REPORTED: none shown here)" : ""}`);
      else ok(`${l} ${w} ${where.name}: ${n} switch(es) reached by Tab: focus sign measured, one Space flips aria-checked (one pass)${n === 0 ? " (REPORTED: none shown here)" : ""}`);
      timing(`${combo} · ${where.name}`);
    }
    if (full) {
      await formSave(page, l, failures);
      timing(`${combo} · voice save on then off`);
    }
    if (w === 390) {
      await vpCaptures(page, l);
      timing(`${combo} · VP captures (--captures only)`);
    }
    await context.close();
  }
  console.log(`focus sign of the switches, before vs after (the notifs tile's first switch, on its own white card):\n  ${numbers.join("\n  ")}`);
  console.log("not reachable on the tenant pages (no tenant check here): the wow demo (admin only), agent-editor (premium / admin), ConnectorsList (CLIENT_AGENT unset)");
  assert.ok(reached >= combos.length * 14, `the sweep reaches the switches (${reached} over ${combos.length} locale × width runs)`);
  console.log(fitReport.timingLine("switches"));
  // The width check's offenders ride along with the switch failures: ONE run lists both.
  if (fitReport.lines.length) failures.push(fitReport.message());
  assert.deepEqual(failures, [], `switch failures (${failures.length}):\n${failures.join("\n")}`);
  ok(`${reached} switches reached by Tab (${combos.map((c) => `${c.l} ${c.w} ${c.full ? "full" : "one pass"}`).join(", ")}): every focus sign >= 3:1, aria-checked flips${combos.some((c) => c.full) ? ", the same requests as main (fr 390)" : ""}`);
});

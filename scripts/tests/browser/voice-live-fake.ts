// THE MIC TEST CARD'S LIVE STATES, on the FAKE-TRANSPORT app (run-browser-suites.mjs --voice-fake, or
// --voice-fake-base-url: BROWSER_VOICE_FAKE_BASE_URL), shared by suite 96 (vox) and suite 91 (reception).
// That app is built from a throwaway copy with the fake's door flipped on (scripts/lib/voice-fake-app.mjs), so
// the card's startTest is components/voice-module-adapters/test-fake-transport.ts: no room, no microphone, no
// call. The scenario is chosen per start through localStorage[FAKE_MARKER] (read only by the fake).
// Per (site, locale, width), ASSERTED in every fake pass (shots only with --captures):
//   asking       the card on « Autorisation du micro » (phase mic);
//   speaking     live, « Tamara parle » (data-vm-test-speaking="agent"), the remaining time (role=timer, m:ss
//                within the fake's 2 min limit), the fake's lines in the box;
//   ended-stopped  the user's stop on that live card → « Vous avez arrêté le test. »;
//   ended-limit / ended-remote  the session's end → its sentence (the limit names the session's 2 min);
//   ended-lost   « connection lost », METERED wording (the minutes sentence; presence: ≠ the unmetered one);
//   other-engine  (vox) live, the line « {engine} did not start: this test uses {other} », inside the card's width;
//                absent on the other live states;
//   agent-*       (vox) ended, what happened with the customer's agent (not asked / answered / answered some);
//                absent when the voice service said nothing;
//   mic-blocked  « Micro bloqué » + the help naming the browser: the run's Chromium, with headed Chrome's UA
//                (« HeadlessChrome » → « Chrome »), gets the Chrome sentence (data-vm-mic-help="desktopIcon").
// Absence: no request to the real transports' routes (/api/vox/mic-session, /api/live-test/token) on the fake
// app during the section; presence: the card reached « live », which only the fake can do without them.
// Shots: viewport, the card in view, `live-<state>-<site>-<width>[-he].png` in the captures folder.
// micBlockedUnderUa (VP 17/12, post-Q3): « Micro bloqué » ALONE under a given (Safari) UA, the help key the module's
// OWN detection returns for it (detectMicHelpTarget + micHelpKey, ../../../components/voice-module/mic-help.ts) and its
// sentence, asserted; shot `live-mic-blocked-<tag>-<site>-<width>`.
import { mkdirSync } from "node:fs";
import path from "node:path";

import type { Page } from "playwright-core";

import { FAKE_AGENT_COUNTS, FAKE_ENGINES_KEY, FAKE_LIMIT_MS, FAKE_LINES, FAKE_MARKER } from "../../../components/voice-module-adapters/test-fake-transport";
import { detectMicHelpTarget, MIC_HELP, micHelpKey, micHelpSentence, type MicHelpKey } from "../../../components/voice-module/mic-help";
import { vmText } from "../../../components/voice-module/messages";
import { testAgentText } from "../../../components/voice-module/notes";
import { TEST_CARD_MESSAGES, voiceTestEndMessage, voiceTestErrorMessage } from "../../../components/voice-module/test-messages";
import { VOICE_FAKE_ENV } from "../../lib/voice-fake-app.mjs";
import { assert, newSession, ok, until, type Locale, type Width } from "./helpers";

/** The fake app's origin, or "" when this run has none. */
export const voiceFakeBase = () => (process.env[VOICE_FAKE_ENV] ?? "").replace(/\/$/, "");
/** The ONE line a suite prints when the run has no fake app (never a silent skip). */
export const voiceFakeSkipLine = (suite: string) =>
  `skipped: ${suite} · live states (fake transport): no fake app in this run (npm run test:browser -- --port <web> --pg-port <pg> --voice-fake --voice-fake-port <port>)`;

/** The real transports' routes: the fake app must never be asked for them. */
export const REAL_TEST_ROUTES = ["/api/vox/mic-session", "/api/live-test/token", "/api/live-test/start"];

export const LIVE_STATES = ["asking", "speaking", "ended-stopped", "ended-limit", "ended-remote", "ended-lost", "other-engine", "agent-not-asked", "agent-answered", "agent-partial", "mic-blocked"] as const;

/** Headed Chrome's UA for this Chromium: its own UA with « HeadlessChrome » → « Chrome ». */
export async function headedChromeUa(): Promise<string> {
  const s = await newSession("fr", 1280);
  try {
    const ua = await s.page.evaluate(() => navigator.userAgent);
    return ua.replace("HeadlessChrome/", "Chrome/");
  } finally {
    await s.context.close();
  }
}

async function shot(page: Page, card: string, name: string): Promise<void> {
  const dir = process.env.BROWSER_CAPTURES_DIR;
  if (!dir) return;
  try {
    await page.locator(card).evaluate((el) => el.scrollIntoView({ block: "center" }));
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, `${name}.png`) });
  } catch (e) {
    console.log(`capture missing: ${name}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
  }
}

export type LiveCombo = {
  site: "vox" | "reception";
  l: Locale;
  w: Width;
  /** Signs in on the fake app (the page given). */
  signIn: (page: Page) => Promise<void>;
  /** Loads the page holding the card and waits for it. */
  open: (page: Page) => Promise<void>;
  /** The test card's root ([data-vm-test]) on that page. */
  card: string;
  userAgent: string;
};

/** One (site, locale, width): every live state, asserted; shots with --captures. */
export async function liveStates(c: LiveCombo): Promise<void> {
  const tag = `${c.site} ${c.l} ${c.w}`;
  const name = (state: string) => `live-${state}-${c.site}-${c.w}${c.l === "he" ? "-he" : ""}`;
  const M = TEST_CARD_MESSAGES[c.l];
  const { context, page } = await newSession(c.l, c.w, { userAgent: c.userAgent });
  const realRoutes: string[] = [];
  page.on("request", (r) => {
    const p = new URL(r.url()).pathname;
    if (REAL_TEST_ROUTES.includes(p)) realRoutes.push(`${r.method()} ${p}`);
  });
  const card = c.card;
  const button = `${card} [data-vm-test-button]`;
  const pill = `${card} [data-vm-test-state]`;
  const text = (sel: string) => page.locator(sel).first().evaluate((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim());
  const phase = () => page.locator(card).getAttribute("data-vm-test");
  /** Picks the fake's scenario, clicks the card's button, waits for `sel` (a selector of the page). */
  const start = async (scenario: string, sel: string) => {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [FAKE_MARKER, scenario] as const);
    await page.locator(button).click();
    await until(`${tag}: ${scenario} → ${sel}`, page.locator(sel).first().waitFor());
  };
  try {
    await c.signIn(page);
    await c.open(page);

    // asking: the browser's microphone prompt (the fake never answers it).
    await start("asking", `${card}[data-vm-test="mic"]`);
    assert.equal(await text(pill), M.status.mic, `${tag} asking: the pill`);
    ok(`${tag} asking: the card on « ${M.status.mic} »`);
    await shot(page, card, name("asking"));
    // The prompt holds the card (its button is busy): a fresh load leaves it.
    await c.open(page);

    // speaking: live, Tamara speaking, the remaining time, the fake's lines.
    await start("speaking", `${card}[data-vm-test="live"]`);
    await until(`${tag}: « Tamara parle »`, page.locator(`${pill}[data-vm-test-speaking="agent"]`).waitFor());
    assert.equal(await text(pill), M.status.speaking, `${tag} speaking: the pill`);
    const clock = await text(`${card} [data-vm-test-countdown]`);
    const mm = /^(\d+):(\d{2})$/.exec(clock);
    assert.ok(mm, `${tag} speaking: the countdown reads m:ss (${clock})`);
    const left = Number(mm[1]) * 60 + Number(mm[2]);
    assert.ok(left > 0 && left <= FAKE_LIMIT_MS / 1000, `${tag} speaking: ${left} s left within the session's ${FAKE_LIMIT_MS / 1000} s`);
    assert.equal(await page.locator(`${card} [role="timer"]`).first().getAttribute("aria-label"), M.remaining, `${tag} speaking: the timer's name`);
    const lines = await page.locator("[data-vm-line]").allTextContents();
    for (const l of FAKE_LINES[c.l]) assert.ok(lines.some((x) => x.includes(l.text)), `${tag} speaking: the line « ${l.text} » in the box (${JSON.stringify(lines)})`);
    ok(`${tag} speaking: « ${M.status.speaking} », ${clock} left (role=timer « ${M.remaining} »), ${FAKE_LINES[c.l].length} lines`);
    await shot(page, card, name("speaking"));

    // ended-stopped: the user's stop on the live card.
    await page.locator(button).click();
    await until(`${tag}: ended (stopped)`, page.locator(`${card} [data-vm-test-end="stopped"]`).waitFor());
    assert.equal(await text(`${card} [data-vm-test-end]`), M.ended.stopped, `${tag} ended-stopped: the sentence`);
    assert.equal(await phase(), "ended", `${tag} ended-stopped: the phase`);
    ok(`${tag} ended-stopped: « ${M.ended.stopped} »`);
    await shot(page, card, name("ended-stopped"));

    for (const [scenario, kind] of [["limit", "limit"], ["remote", "remote"]] as const) {
      await start(scenario, `${card} [data-vm-test-end="${kind}"]`);
      const want = voiceTestEndMessage(c.l, kind === "limit" ? { kind, limitMs: FAKE_LIMIT_MS } : { kind });
      assert.equal(await text(`${card} [data-vm-test-end]`), want, `${tag} ended-${kind}: the sentence`);
      ok(`${tag} ended-${kind}: « ${want} »`);
      await shot(page, card, name(`ended-${kind}`));
    }

    // ended-lost: metered (both adapters are), so the minutes sentence; presence: it differs from the unmetered one.
    await start("lost", `${card} [data-vm-test-error="connection_lost"]`);
    const metered = voiceTestErrorMessage(c.l, "connection_lost", null, true);
    const plain = voiceTestErrorMessage(c.l, "connection_lost", null, false);
    assert.notEqual(metered, plain, "presence: the metered sentence differs from the unmetered one");
    assert.equal(await text(`${card} [data-vm-test-error]`), metered, `${tag} ended-lost: the metered sentence`);
    ok(`${tag} ended-lost: « ${metered} » (metered)`);
    await shot(page, card, name("ended-lost"));

    // other-engine: the engine the test should run on did not start (vox: the site whose route names the engines).
    if (c.site === "vox") {
      const swapLine = `${card} [data-vm-test-engine-swap]`;
      assert.equal(await page.locator(swapLine).count(), 0, `${tag}: no line on a test that ran on its own engine`);
      const names = { requested: "OpenAI · GPT-Live", used: "OpenAI · GPT Realtime" };
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [FAKE_ENGINES_KEY, JSON.stringify(names)] as const);
      await start("other_engine", swapLine);
      const want = vmText(c.l, "testEngineSwap", { requested: names.requested, name: names.used }).replace(/<\/?engine>/g, "").replace(/\s+/g, " ");
      assert.equal(await text(swapLine), want, `${tag} other-engine: the sentence`);
      const over = await page.locator(swapLine).evaluate((el) => el.scrollWidth - el.clientWidth);
      assert.ok(over <= 0, `${tag} other-engine: the line fits its box (${over} px over)`);
      ok(`${tag} other-engine: « ${want} »`);
      await shot(page, card, name("other-engine"));
      await page.locator(button).click();
      await until(`${tag}: other-engine stopped`, page.locator(`${card} [data-vm-test-end="stopped"]`).waitFor());
    }

    // The customer's own agent (vox): what happened with it, kept once the test has ended.
    if (c.site === "vox") {
      const agentLine = `${card} [data-vm-test-agent]`;
      assert.equal(await page.locator(agentLine).count(), 0, `${tag}: no agent line when the voice service said nothing`);
      for (const scenario of ["agent_not_asked", "agent_answered", "agent_partial"] as const) {
        await start(scenario, `${card} [data-vm-test-end="remote"]`);
        const want = testAgentText(c.l, FAKE_AGENT_COUNTS[scenario]!, true)!;
        assert.equal(await text(agentLine), want, `${tag} ${scenario}: the sentence`);
        const over = await page.locator(agentLine).evaluate((el) => el.scrollWidth - el.clientWidth);
        assert.ok(over <= 0, `${tag} ${scenario}: the line fits its box (${over} px over)`);
        ok(`${tag} ${scenario}: « ${want} »`);
        await shot(page, card, name(scenario.replaceAll("_", "-")));
      }
    }

    // mic-blocked: « Micro bloqué » + the help naming the browser (Chrome, desktop).
    await start("mic_refused", `${card} [data-vm-test-error="mic_refused"]`);
    assert.equal(await text(pill), M.status.micBlocked, `${tag} mic-blocked: the pill`);
    const help = page.locator(`${card} [data-vm-mic-help]`);
    assert.equal(await help.getAttribute("data-vm-mic-help"), "desktopIcon", `${tag} mic-blocked: the desktop browser's help`);
    const sentence = micHelpSentence(c.l, { browser: "chrome", platform: "desktop" });
    assert.ok(sentence.includes("Chrome") && sentence !== MIC_HELP[c.l].neutral, "presence: the Chrome sentence names Chrome, not the neutral help");
    assert.equal(await text(`${card} [data-vm-mic-help]`), sentence, `${tag} mic-blocked: the Chrome sentence`);
    ok(`${tag} mic-blocked: « ${M.status.micBlocked} » + « ${sentence} »`);
    await shot(page, card, name("mic-blocked"));

    assert.deepEqual(realRoutes, [], `${tag}: the fake app was asked for a real transport's route: ${JSON.stringify(realRoutes)}`);
    ok(`${tag}: 0 requests to ${REAL_TEST_ROUTES.join(" / ")} (the card went live on the fake alone)`);
  } finally {
    await context.close();
  }
}

/** Real Safari UA strings (macOS Safari 17.5 / iOS Safari 17.5 on an iPhone). */
export const SAFARI_UA = {
  desktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  ios: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
} as const;

export type MicBlockedUaCombo = Omit<LiveCombo, "userAgent"> & {
  userAgent: string;
  /** navigator.maxTouchPoints in the page (iOS: 5). */
  touchPoints: number;
  /** The key the run must read (the Safari one): asserted equal to the module's own detection of this UA. */
  want: MicHelpKey;
  /** The shot's tag: live-mic-blocked-<tag>-<site>-<width>. */
  tag: string;
};

/**
 * ONLY the mic_refused scenario under `userAgent`, on the fake app. Chromium keeps navigator.userAgentData when the
 * UA string is overridden (a real Safari has none), so an init script makes it undefined (and maxTouchPoints
 * `touchPoints`), checked in the page: the page is what a Safari visitor's is. Asserted: the module's own detection of
 * that UA (no uaData) gives `want`, the card shows that key and its sentence. MEASURED (17/12): this headless
 * Chromium's brands are HeadlessChrome / Chromium (no « Google Chrome »), so even WITHOUT the init script the
 * detection falls through to the UA string and reads Safari (printed as a line, never assumed); the PRESENCE for
 * the key is therefore the same card under headed Chrome's UA reading « desktopIcon » (liveStates' mic-blocked).
 */
export async function micBlockedUnderUa(c: MicBlockedUaCombo): Promise<void> {
  const tag = `${c.site} ${c.l} ${c.w} ${c.tag}`;
  const target = detectMicHelpTarget(c.userAgent, null, c.touchPoints);
  const key = micHelpKey(target);
  assert.equal(key, c.want, `${tag}: the module's detection of this UA reads « ${c.want} » (got ${key})`);
  const sentence = micHelpSentence(c.l, target);
  assert.ok(sentence.includes("Safari") || c.want !== "safariDesktop", "presence: the desktop Safari sentence names Safari");
  assert.notEqual(sentence, MIC_HELP[c.l].desktopIcon, "presence: the Safari sentence is not the Chrome icon's");
  // The trap, measured (not assumed): the SAME UA without the init script — what this Chromium's userAgentData makes
  // the module's detection read (printed with its key; the Safari key below must come from the init script).
  {
    const bare = await newSession(c.l, c.w, { userAgent: c.userAgent });
    try {
      await c.signIn(bare.page);
      const n = await bare.page.evaluate(() => {
        const d = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[]; mobile?: boolean; platform?: string } }).userAgentData;
        return { uaData: d ? { brands: d.brands ?? [], mobile: d.mobile, platform: d.platform } : null, touch: navigator.maxTouchPoints };
      });
      const bareKey = micHelpKey(detectMicHelpTarget(c.userAgent, n.uaData, n.touch));
      console.log(`${tag}: without the init script this Chromium exposes userAgentData ${JSON.stringify(n.uaData)}, ${n.touch} touch points → the module would read « ${bareKey} »`);
    } finally {
      await bare.context.close();
    }
  }
  const { context, page } = await newSession(c.l, c.w, { userAgent: c.userAgent });
  await context.addInitScript(`(() => {
    try { Object.defineProperty(Navigator.prototype, "userAgentData", { get: () => undefined, configurable: true }); } catch {}
    try { Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => ${c.touchPoints}, configurable: true }); } catch {}
  })();`);
  const card = c.card;
  try {
    await c.signIn(page);
    await c.open(page);
    const nav = await page.evaluate(() => ({ uaData: (navigator as Navigator & { userAgentData?: unknown }).userAgentData === undefined, touch: navigator.maxTouchPoints, ua: navigator.userAgent }));
    assert.ok(nav.uaData && nav.touch === c.touchPoints && nav.ua === c.userAgent, `${tag}: the page is Safari-like (no userAgentData, ${c.touchPoints} touch points, the UA): ${JSON.stringify(nav)}`);
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [FAKE_MARKER, "mic_refused"] as const);
    await page.locator(`${card} [data-vm-test-button]`).click();
    await until(`${tag}: mic_refused`, page.locator(`${card} [data-vm-test-error="mic_refused"]`).waitFor());
    const help = page.locator(`${card} [data-vm-mic-help]`);
    assert.equal(await help.getAttribute("data-vm-mic-help"), c.want, `${tag}: the help key`);
    const shown = ((await help.textContent()) ?? "").replace(/\s+/g, " ").trim();
    assert.equal(shown, sentence, `${tag}: the Safari sentence`);
    ok(`${tag} mic-blocked: « ${TEST_CARD_MESSAGES[c.l].status.micBlocked} » + [${c.want}] « ${sentence} » (UA Safari, no userAgentData, ${c.touchPoints} touch points)`);
    await shot(page, card, `live-mic-blocked-${c.tag}-${c.site}-${c.w}`);
  } finally {
    await context.close();
  }
}

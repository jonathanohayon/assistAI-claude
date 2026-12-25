// THE VOX VOICE SECTION (« Voix et style » on /compte/agents/[id]): the ONE voice module
// (components/voice-module/) mounted by components/voice-module-adapters/VoxVoiceSection.tsx, saved by the
// agent editor's ONE bar (components/vox/AgentEditor.tsx, components/vox/voice-dirty.ts). Signed in on
// vox.localhost as the seeded vox OWNER (ACCOUNTS["vox-voice"]: browser-36, one mock agent, no number,
// the account's voice at its column default; the run's server has prod's switches, so VOX_MIC_TEST=on
// and VOX_ENGINE_CHOICE=on: the owner sees the mic card, never clicked here). fr, ONE sign-in, ONE page:
// 1280 first, then the same page resized to 390 and reloaded.
//   1. The module is there ([data-voice-site="vox"] [data-voice-module]) and wears VOX's theme: a card's
//      text colour = the resolved --vx-on-surface, its background = the resolved --vx-surface-raised (each
//      read through a probe in the card's own scope; the vox token must be defined there). PRESENCE: the
//      reception theme's values, read from its CSS file (--vm-text, --vm-female-bg, --vm-male-bg), DIFFER
//      from vox's, so an equality with vox's can't pass by sharing reception's colours.
//   2. The card radiogroup (Q2, VP « arrows move, space selects »): real Tab from the gender filter → exactly ONE
//      card radio is a Tab stop (the checked one) and at most ONE « Écouter » (that card's) before focus leaves the
//      cards; ArrowRight then ArrowDown MOVE THE FOCUS only (aria-checked unchanged); Space on the focused card
//      selects it, Enter on the next one too. PRESENCE: tabindex=0 planted on every card → the same walk counts
//      > 1 stop → RED. Owner capabilities: NO preset chips, NO
//      admin fields in the module. PRESENCE: a PLANTED element carrying every one of those attributes is
//      counted by the same selectors (reception's admin view shows the real ones in suite 91's --captures
//      only, so the plant is the every-run proof).
//   3. THE ONE SAVE BAR, by the page's own requests (page.on("request")); the run's DB is throwaway and the
//      agent's name and voice_config are put back in the finally.
//      (b) nothing edited → « Enregistrer les réglages » disabled, no « Modifications non enregistrées ».
//      (a) the voice untouched + the agent's name edited → save → the agent PATCH goes, the voice route
//          (/api/vox/connectors/:id/voice) gets NO request at all (the unit: no body → no PATCH).
//          PRESENCE: after the keyboard selections (Space, Enter) → save → the voice PATCH IS sent, its profile holds
//          ONLY voiceId, and no agent PATCH goes with it.
//   4. « Écouter »: mock samples planted (6 s of silence per recommended voice of each engine, fr/en/he,
//      only missing keys, removed after). The module's player is read through a play/pause hook (play's
//      own promise answered at once, so a headless audio sink can't flip the state): a card's listen →
//      ONE live audio, its toggle busy (Q2: data-state loading / playing, named « Arrêter … »; no aria-pressed),
//      its sample answered 200/206; another card's → still ONE, the first released and idle; the same again → none. PRESENCE: a planted second (muted) Audio
//      playing → the sensor counts 2 → RED.
//   5. 390 (same page, resized, reloaded): no horizontal scroll; the module's controls keep FIT_HEADROOM
//      px (width-fit.ts fitCheck, the Linux-font check); the test card sits UNDER the panel. PRESENCE:
//      at 1280 the same sensor reads the test card BESIDE the panel (lg grid).
//   6. --captures: vox-voice-1280-fr.png, vox-voice-390-fr.png (VP's side-by-side with reception).
//   7. #794 « Tamara prête sa voix »: the role select (live, no save) hides the voice controls, keeps the language row
//      + the mic test + the honest line, and draws NO summary line (Q2: it would only repeat the language row); back in « lead » the controls return. --captures: per-role viewport shots.
//   8. LIVE STATES (the fake-transport pass ONLY: run-browser-suites.mjs --voice-fake, BROWSER_VOICE_FAKE_BASE_URL):
//      on the fake app the suite runs THIS section alone (sections 1–7 are the default run's), fr × 1280 + 390:
//      the mic card's asking / « Tamara parle » + remaining time / ended × {stopped, limit, remote, lost metered} /
//      « Micro bloqué » + the Chrome help, asserted; --captures: live-<state>-vox-<width>.png
//      (./voice-live-fake.ts). Then « Micro bloqué » under SAFARI (VP 17/12): macOS Safari 1280 → safariDesktop, iOS
//      Safari 390 → iosSafari (navigator.userAgentData removed, 5 touch points on iOS), shots
//      live-mic-blocked-safari-vox-1280 / live-mic-blocked-safari-ios-vox-390. Without a fake app: one « skipped » line.
//   9. --captures ONLY (VP 17/12, Q2), each shot ASSERTED: q2-refusal-vox-{1280,390} (the voice PATCH answered
//      400 { error: "invalid_profile", fields: ["voice.voiceId"] } by a TEST-ONLY page.route, nothing reaches the
//      server: the cards' group aria-invalid + described by its sentence, the focus on its tab stop, no generic
//      status line); q2-filter-female-vox-{1280,390} (+ -expanded when the list is collapsed: « Voir les N voix
//      féminines »; vox lists its recommended voices only, all shown, so no count button there: asserted and said);
//      q2-playing-vox-1280 (a card PLAYING: data-state, the stop name, the progress ring; the audio paused by the
//      test to hold the shot); q2-lend-voice-summary-vox-1280 (lend-voice: no summary line).
//  10. Q3 (VP item 5d/e, post-#809 rework « my original instruction was wrong »): AN ENGINE CHANGE COLLAPSES a style
//      control the new engine does not set to JUST its sentence (no held height; ONE sentence per section, built from
//      the hidden set). 1280, the page reloaded, one voice save first (another card; voice_config put back in the
//      finally), « Plus de réglages » opened. Each engine option is chosen (a draft edit, never saved), the slots'
//      short transition waited out (bounded: no inline height left): the option showing warmth + emotion and the one
//      hiding them are found; on the hiding one, « Plus de réglages » holds the ONE combined sentence (« Ce moteur ne
//      règle ni la chaleur ni l'expressivité de la voix. ») and no scale; on both, NOTHING OVERLAPS (the boxes of the
//      style section's children and of the open region's children are pairwise disjoint). PRESENCE: a planted overlap
//      (« Plus de réglages », holding the sentence, pulled 60 px up onto the child before it) → RED. --captures: q3-hidden-sentence-vox-1280. The no-layout-shift-on-
//      MOUNT check is suite 91's (4b), unchanged. The original option is put back. The CASE IS SEEDED (VP 17/12 item 7:
//      seed.sql opens warmth + emotion on OpenAI only, so « Comme le compte » shows them and the Grok option does
//      not; pinned by scripts/tests/voice-module-q3-seed-premise.test.ts): no option hiding a control → RED (the
//      check may never run empty).
// « Tester » (the agent test) and the mic button are NEVER clicked; the mic route gets 0 requests. (sections 1–7: the real app;
// section 8 clicks it only on the fake app, whose transport opens nothing).
// `timing: vox-voice · <section> <s>` per section.
import { PROD_SWITCHES } from "../../lib/prod-switches.mjs";
import { readFileSync } from "node:fs";
import path from "node:path";

import type { Locator, Page, Request } from "playwright-core";

import { VOX_PATHS } from "../../../components/vox/routes";
import { VOICE_FIELD_SENTENCES } from "../../../components/voice-module/field-sentences";
import { VOICE_MODULE_MESSAGES } from "../../../components/voice-module/messages";
import { engineHiddenSentence } from "../../../components/voice-module/style-messages";
import { recommendedVoices } from "../../../lib/voice/catalogue";
import { VOICE_SAMPLE_VERSION } from "../../../lib/voice/samples";
import { FIT_HEADROOM, fitCheck, fitLine } from "./width-fit";
import { TEST_CARD_MESSAGES } from "../../../components/voice-module/test-messages";
import { headedChromeUa, liveStates, micBlockedUnderUa, SAFARI_UA, voiceFakeBase, voiceFakeSkipLine } from "./voice-live-fake";
import { ACCOUNTS, BASE, TAB_KEY, accountEmail, assert, captureForReview, networkQuiet, newSession, ok, psql, runSuite, setViewport, signInVox, until, waitUntil } from "./helpers";

const ROOT = path.join(__dirname, "..", "..", "..");
const secs = (t: number) => `${((Date.now() - t) / 1000).toFixed(1)}s`;
const timing = (what: string, t: number) => console.log(`timing: vox-voice · ${what} ${secs(t)}`);

const MODULE = '[data-voice-site="vox"] [data-voice-module]';
const CARD_GROUP = `${MODULE} [data-voice-cards] [role="radiogroup"]:has([data-voice-id])`;
const RADIOS = `${CARD_GROUP} [role="radio"][data-voice-id]`;
const LISTEN = `${MODULE} [data-voice-listen]`;

/** What the owner must NOT see in the module, by what it is. */
const OWNER_ABSENT: Record<string, readonly string[]> = {
  "preset chips": ["[data-vm-presets]"],
  // DECLARED (VP 18/12): the developer SECTION is now an owner's (the limits + the exact speed, section 11); its
  // ADMIN fields stay absent (below).
  "admin fields": ["[data-vm-dev-admin]", "[data-vm-admin-field]", "[data-vm-admin-described]", "[data-vm-admin-badge]"],
};

type AgentCopy = { name: string; save: string; unsaved: string };
/** The agent editor's words, read from the vox messages (never typed here). */
function agentCopy(): AgentCopy {
  const m = (JSON.parse(readFileSync(path.join(ROOT, "messages", "vox", "fr.json"), "utf8")) as { Vox: { account: { agent: AgentCopy } } }).Vox.account.agent;
  return { name: m.name, save: m.save, unsaved: m.unsaved };
}

/** Reception's theme value of a module token, read from its CSS file (the presence of the theme check). */
function receptionToken(name: string): string {
  const css = readFileSync(path.join(ROOT, "components", "bricks", "voice", "voice-module-theme.reception.css"), "utf8");
  const m = new RegExp(`${name}:\\s*([^;]+);`).exec(css);
  assert.ok(m, `reception's theme defines ${name}`);
  return m[1].trim();
}

// ── « Écouter »: the planted samples and the player hook ────────────────
const SAMPLE_LANGUAGES = ["fr", "en", "he"] as const;
/** 6 s of 16-bit silence at 24 kHz: long enough that no sample ends inside the check. */
const SAMPLE_BYTES = 24000 * 2 * 6;
/** The sample keys of every engine's recommended voices: OpenAI by name, Gemini / Grok by our id (connector-voice-samples.ts). */
const SAMPLE_KEYS = [...new Set((["openai", "gemini", "xai"] as const).flatMap((e) => recommendedVoices(e).map((v) => (e === "openai" ? v.name : v.id))))];

/** Plants the missing (voice, warm, language) samples; returns the ids of the rows IT inserted (removed after). */
function plantSamples(): string[] {
  const out = psql(
    `insert into voice_samples (voice_id, style, language, version, audio_pcm, sample_rate)
     select k.voice, 'warm', l.lang, :v, decode(repeat('00', :n), 'hex'), 24000
       from unnest(string_to_array(:'ids', ',')) as k(voice)
      cross join unnest(string_to_array(:'langs', ',')) as l(lang)
      where not exists (select 1 from voice_samples s where s.voice_id = k.voice and s.style = 'warm' and s.language = l.lang and s.version = :v)
     returning id;`,
    { v: VOICE_SAMPLE_VERSION, n: SAMPLE_BYTES, ids: SAMPLE_KEYS.join(","), langs: SAMPLE_LANGUAGES.join(",") },
  );
  return out ? out.split("\n").filter(Boolean) : [];
}
function removeSamples(rowIds: string[]): void {
  if (rowIds.length) psql(`delete from voice_samples where id::text = any(string_to_array(:'ids', ','));`, { ids: rowIds.join(",") });
}

/**
 * Every media element the page plays, and whether the PLAYER still holds it: play() marks it live (the real
 * play runs, its refusal swallowed, and the caller gets a resolved promise so a headless audio sink never flips
 * the player's state), pause() unmarks it. Live = marked, src attribute not cleared (the player's release), not ended.
 */
const PLAYER_HOOK = `(() => {
  const P = HTMLMediaElement.prototype;
  const play = P.play;
  const pause = P.pause;
  window.__vmAudios = [];
  P.play = function () {
    if (!window.__vmAudios.includes(this)) window.__vmAudios.push(this);
    this.__vmLive = true;
    try { const r = play.call(this); if (r && r.catch) r.catch(() => {}); } catch (e) {}
    return Promise.resolve();
  };
  P.pause = function () { this.__vmLive = false; return pause.call(this); };
})();`;

/** The live audios (see PLAYER_HOOK): count and their sample paths. */
function liveAudios(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    ((window as unknown as { __vmAudios?: (HTMLMediaElement & { __vmLive?: boolean })[] }).__vmAudios ?? [])
      .filter((a) => a.__vmLive && (a.getAttribute("src") ?? "") !== "" && !a.ended)
      .map((a) => new URL(a.getAttribute("src") ?? "", location.href).pathname),
  );
}

// ── The card radiogroup ─────────────────────────────────────────────────
type Radios = { ids: string[]; checked: string[]; focused: string | null };
function radios(page: Page): Promise<Radios> {
  return page.evaluate((sel) => {
    const r = [...document.querySelectorAll<HTMLElement>(sel)];
    const id = (x: Element | null) => x?.getAttribute("data-voice-id") ?? null;
    return {
      ids: r.map((x) => id(x) ?? ""),
      checked: r.filter((x) => x.getAttribute("aria-checked") === "true").map((x) => id(x) ?? ""),
      focused: r.includes(document.activeElement as HTMLElement) ? id(document.activeElement) : null,
    };
  }, RADIOS);
}

/** Real Tab presses from the gender filter's stop until focus leaves the cards: the card radios reached (and, in
 *  `listens`, the « Écouter » toggles reached: Q2, only the roving card's). */
async function radioTabStops(page: Page, listens: string[] = []): Promise<string[]> {
  await page.locator(`${MODULE} [data-voice-filter] [role="radio"][tabindex="0"]`).focus();
  const stops: string[] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press(TAB_KEY);
    const f = await page.evaluate(() => {
      const a = document.activeElement;
      return {
        inCards: !!a?.closest("[data-voice-cards]"),
        radio: a?.matches('[role="radio"][data-voice-id]') ? a.getAttribute("data-voice-id") : null,
        listen: a?.getAttribute("data-voice-listen") ?? null,
      };
    });
    if (!f.inCards) return stops;
    if (f.radio) stops.push(f.radio);
    if (f.listen) listens.push(f.listen);
  }
  throw new Error("40 Tab presses never left the voice cards");
}

/** An arrow key on the focused card (Q2): the NEXT card (DOM order, wrapping) becomes FOCUSED; the checked card stays. */
async function arrowStep(page: Page, key: "ArrowRight" | "ArrowDown"): Promise<string> {
  const s = await radios(page);
  assert.ok(s.focused, `${key}: the focus is on a card radio before the key`);
  const want = s.ids[(s.ids.indexOf(s.focused) + 1) % s.ids.length];
  await page.keyboard.press(key);
  await waitUntil(`${key}: « ${want} » focused, the selection unchanged (${s.checked.join(", ") || "none"})`, async () => {
    const n = await radios(page);
    return n.focused === want && JSON.stringify(n.checked) === JSON.stringify(s.checked);
  });
  return want;
}

/** The page's /api/ requests (method, path, JSON body), for the save-bar checks. */
type Sent = { method: string; path: string; body: unknown };
function recordApi(page: Page): Sent[] {
  const sent: Sent[] = [];
  page.on("request", (r: Request) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith("/api/")) return;
    let body: unknown = null;
    try {
      body = r.postData() ? JSON.parse(r.postData() ?? "") : null;
    } catch {
      body = r.postData();
    }
    sent.push({ method: r.method(), path: u.pathname, body });
  });
  return sent;
}

/** The test column's place against the panel. */
function testPlace(page: Page): Promise<{ panel: { left: number; right: number; bottom: number }; test: { left: number; top: number } } | null> {
  return page.evaluate((mod) => {
    const panel = document.querySelector(`${mod} [data-voice-panel]`)?.getBoundingClientRect();
    const test = document.querySelector(`${mod} [data-voice-test-column]`)?.getBoundingClientRect();
    return panel && test ? { panel: { left: panel.left, right: panel.right, bottom: panel.bottom }, test: { left: test.left, top: test.top } } : null;
  }, MODULE);
}
const under = (p: NonNullable<Awaited<ReturnType<typeof testPlace>>>) => p.test.top >= p.panel.bottom - 0.5;

/**
 * Test-only (VP 17/12): hold a PLAYING sample at a mid point for the shot: each live audio is paused at its first
 * timeupdate past 30 % of its duration (in the page, so no tick is missed; capped at 8 s, never hangs), then the
 * module's ring is read until it shows 20–80 %.
 */
async function holdAtForty(page: Page, audios: "__q2Audios" | "__vmAudios", ring: Locator): Promise<number> {
  await page.evaluate(async (key) => {
    const live = ((window as unknown as Record<string, HTMLMediaElement[] | undefined>)[key] ?? []).filter((a) => !a.paused && (a.getAttribute("src") ?? "") !== "");
    const held = live.map(
      (a) =>
        new Promise<void>((resolve) => {
          const check = () => {
            if (Number.isFinite(a.duration) && a.duration > 0 && a.currentTime / a.duration >= 0.3) {
              a.removeEventListener("timeupdate", check);
              a.pause();
              resolve();
            }
          };
          a.addEventListener("timeupdate", check);
          check();
        }),
    );
    await Promise.race([Promise.all(held), new Promise((r) => setTimeout(r, 8000))]);
  }, audios);
  return (await waitUntil("the ring between 20 and 80 %", async () => {
    const v = Number(await ring.getAttribute("data-vm-listen-progress"));
    return v >= 20 && v <= 80 ? v : null;
  }))!;
}

void runSuite(async () => {
  const tFlow = Date.now();
  const [owner] = ACCOUNTS["vox-voice"];
  const email = accountEmail(owner);
  // ── 8. The fake-transport pass: the live states, alone ─────────────────
  const fake = voiceFakeBase();
  if (fake) {
    const t8 = Date.now();
    const fakeVox = new URL(fake);
    fakeVox.hostname = "vox.localhost";
    const id = psql("select c.id from connectors c join users u on u.id = c.user_id where u.email = :'email' and c.deleted_at is null order by c.created_at limit 1;", { email }).trim();
    assert.ok(id, `${email} has its seeded mock agent (fixtures/seed.sql)`);
    const userAgent = await headedChromeUa();
    for (const w of [1280, 390] as const) {
      await liveStates({
        site: "vox",
        l: "fr",
        w,
        userAgent,
        card: `${MODULE} [data-vm-test]`,
        signIn: (page) => signInVox(page, "fr", owner, fakeVox.origin),
        open: async (page) => {
          await until(`fake app: the agent page ${w}`, page.goto(`${fakeVox.origin}/fr${VOX_PATHS.agents}/${encodeURIComponent(id)}`, { waitUntil: "load" }));
          await until(`fake app: the mic card ${w}`, page.locator(`${MODULE} [data-vm-test-button]`).waitFor());
        },
      });
    }
    // VP 17/12 (post-Q3): « Micro bloqué » under SAFARI, a real screen: macOS Safari 1280 (safariDesktop), iOS
    // Safari 390 (iosSafari), the module's own detection (voice-live-fake.ts micBlockedUnderUa).
    for (const [w, ua, touchPoints, want, tag] of [
      [1280, SAFARI_UA.desktop, 0, "safariDesktop", "safari"],
      [390, SAFARI_UA.ios, 5, "iosSafari", "safari-ios"],
    ] as const) {
      await micBlockedUnderUa({
        site: "vox",
        l: "fr",
        w,
        userAgent: ua,
        touchPoints,
        want,
        tag,
        card: `${MODULE} [data-vm-test]`,
        signIn: (page) => signInVox(page, "fr", owner, fakeVox.origin),
        open: async (page) => {
          await until(`fake app: the agent page ${w} (${tag})`, page.goto(`${fakeVox.origin}/fr${VOX_PATHS.agents}/${encodeURIComponent(id)}`, { waitUntil: "load" }));
          await until(`fake app: the mic card ${w} (${tag})`, page.locator(`${MODULE} [data-vm-test-button]`).waitFor());
        },
      });
    }
    timing("8. live states (fake transport)", t8);
    console.log("skipped: vox-voice · sections 1–7: the fake-transport pass runs only its live states (the default run runs them)");
    return;
  }
  console.log(voiceFakeSkipLine("vox-voice"));
  const vox = new URL(BASE());
  vox.hostname = "vox.localhost";
  const VOX = vox.origin;
  const C = agentCopy();
  const agentId = psql("select c.id from connectors c join users u on u.id = c.user_id where u.email = :'email' and c.deleted_at is null order by c.created_at limit 1;", { email }).trim();
  assert.ok(agentId, `${email} has its seeded mock agent (fixtures/seed.sql)`);
  const agentUrl = `${VOX}/fr${VOX_PATHS.agents}/${encodeURIComponent(agentId)}`;
  const VOICE_PATH = `/api/vox/connectors/${agentId}/voice`;
  const AGENT_PATH = `/api/dashboard/connectors/${agentId}`;
  const MIC_PATH = "/api/vox/mic-session";

  // What the saves will change, exactly as it is now (NULL kept as NULL): put back in the finally.
  const NULL_MARK = "<<NULL>>";
  // The seeded agent is in the « voice » role (seed.sql), where #794 hides the voice controls: this suite drives
  // them, so its agent runs in « lead » (the default role) and the role is put back in the finally.
  const modeBefore = psql("select mode from connectors where id = :'id';", { id: agentId }).trim();
  psql("update connectors set mode = 'lead' where id = :'id';", { id: agentId });
  const [nameBefore, voiceBefore] = psql("select name || E'\\t' || coalesce(voice_config::text, :'n') from connectors where id = :'id';", { id: agentId, n: NULL_MARK }).split("\t");
  let t = Date.now();
  const planted = plantSamples();
  timing(`samples planted (${planted.length} rows, ${SAMPLE_KEYS.length} voices × ${SAMPLE_LANGUAGES.length} languages, missing keys only)`, t);

  const { context, page } = await newSession("fr", 1280);
  try {
    await context.addInitScript(PLAYER_HOOK);
    // A leave warning (an unsaved section) must never hold a reload: accept it.
    page.on("dialog", (d) => void d.accept());
    const sent = recordApi(page);
    const sampleAnswers: { path: string; status: number }[] = [];
    page.on("response", (r) => {
      const p = new URL(r.url()).pathname;
      if (p.startsWith("/api/voice/samples/")) sampleAnswers.push({ path: p, status: r.status() });
    });

    t = Date.now();
    await signInVox(page, "fr", owner, VOX);
    await until("the agent page", page.goto(agentUrl, { waitUntil: "load" }));
    await until("the vox voice module", page.locator(MODULE).waitFor());
    await networkQuiet(page, "the agent page 1280", 300, 20_000);
    timing("sign-in + agent page 1280", t);

    // ── 1. The module + vox's theme ─────────────────────────────────────
    t = Date.now();
    assert.equal(await page.locator(MODULE).count(), 1, "ONE voice module inside the vox voice section");
    const engineRow = (await page.locator(`${MODULE} [data-voice-engine]`).count()) > 0;
    const micCard = (await page.locator(`${MODULE} [data-vm-test-button]`).count()) > 0;
    const rec = { text: receptionToken("--vm-text"), bgF: receptionToken("--vm-female-bg"), bgM: receptionToken("--vm-male-bg") };
    const theme = await page.evaluate(
      ([sel, r]) => {
        const card = document.querySelector<HTMLElement>(sel)!;
        const host = card.parentElement!;
        const probe = (prop: string, value: string) => {
          const s = document.createElement("span");
          s.style.setProperty(prop, value);
          host.appendChild(s);
          const v = getComputedStyle(s).getPropertyValue(prop);
          s.remove();
          return v;
        };
        const cs = getComputedStyle(card);
        return {
          text: cs.color,
          bg: cs.backgroundColor,
          tokenText: cs.getPropertyValue("--vx-on-surface").trim(),
          tokenBg: cs.getPropertyValue("--vx-surface-raised").trim(),
          voxText: probe("color", "var(--vx-on-surface)"),
          voxBg: probe("background-color", "var(--vx-surface-raised)"),
          recText: probe("color", r.text),
          recBgF: probe("background-color", r.bgF),
          recBgM: probe("background-color", r.bgM),
        };
      },
      [`${MODULE} [data-voice-card]`, rec] as const,
    );
    assert.ok(theme.tokenText && theme.tokenBg, `vox's tokens are defined in the card's scope (--vx-on-surface « ${theme.tokenText} », --vx-surface-raised « ${theme.tokenBg} »)`);
    assert.notEqual(theme.voxText, theme.recText, `presence: vox's text colour (${theme.voxText}) differs from reception's --vm-text (${rec.text} → ${theme.recText})`);
    assert.ok(theme.voxBg !== theme.recBgF && theme.voxBg !== theme.recBgM, `presence: vox's card background (${theme.voxBg}) differs from reception's (${theme.recBgF} / ${theme.recBgM})`);
    assert.equal(theme.text, theme.voxText, `a card's text colour is vox's --vx-on-surface (${theme.voxText}), got ${theme.text}`);
    assert.equal(theme.bg, theme.voxBg, `a card's background is vox's --vx-surface-raised (${theme.voxBg}), got ${theme.bg}`);
    ok(`1280: the module in [data-voice-site="vox"] (engine row ${engineRow ? "on" : "off"}, mic card ${micCard ? "on" : "off"}); a card's text ${theme.text} = --vx-on-surface, background ${theme.bg} = --vx-surface-raised; presence: reception's ${theme.recText} / ${theme.recBgF} / ${theme.recBgM} differ`);
    assert.ok(micCard, "the owner's page shows the mic card (VOX_MIC_TEST=on, prod's switch): the 390 y-order needs it");

    // Owner capabilities: none of the preset / developer / admin parts.
    const countAbsent = () =>
      page.evaluate(
        ([mod, groups]) => Object.fromEntries(Object.entries(groups).map(([k, sels]) => [k, sels.reduce((n, s) => n + document.querySelectorAll(`${mod} ${s}`).length, 0)])),
        [MODULE, OWNER_ABSENT] as const,
      );
    const absent = await countAbsent();
    for (const [k, n] of Object.entries(absent)) assert.equal(n, 0, `the owner's module shows no ${k} (found ${n})`);
    await page.evaluate((mod) => {
      const d = document.createElement("div");
      d.id = "planted-owner-absent";
      for (const a of ["data-vm-presets", "data-vm-dev-admin", "data-vm-admin-field", "data-vm-admin-described", "data-vm-admin-badge"]) d.setAttribute(a, "");
      document.querySelector(mod)!.appendChild(d);
    }, MODULE);
    const plantedSeen = await countAbsent();
    await page.evaluate(() => document.getElementById("planted-owner-absent")?.remove());
    for (const [k, n] of Object.entries(plantedSeen)) assert.ok(n > 0, `presence: a planted element is counted as ${k} by the same selectors (got ${n})`);
    ok(`1280: no preset chips, no admin fields for the owner (the developer section is the owner's since VP 18/12); presence: a planted element → ${Object.entries(plantedSeen).map(([k, n]) => `${k} ${n}`).join(", ")} → RED`);
    timing("1. module + theme + capabilities", t);

    // ── 3(b). Nothing edited: the ONE bar is disabled ───────────────────
    t = Date.now();
    const save = page.locator("main").getByRole("button", { name: C.save, exact: true });
    const unsaved = page.locator("main [data-unsaved]");
    assert.equal(await save.count(), 1, `ONE « ${C.save} » on the page`);
    assert.ok(await save.isDisabled(), `nothing edited → « ${C.save} » disabled`);
    assert.equal(await unsaved.count(), 0, `nothing edited → no « ${C.unsaved} »`);
    ok(`(b) nothing edited → « ${C.save} » disabled, no « ${C.unsaved} » (presence: the same reads flip with an edit, (a))`);

    // ── 3(a). The voice untouched + the agent's name edited → no voice request ──
    const nameField = page.locator('main input[id$="-name"]');
    const newName = `${nameBefore} (voix)`;
    await nameField.fill(newName);
    await waitUntil(`the name edit → « ${C.save} » enabled and « ${C.unsaved} » shown`, async () => (await save.isEnabled()) && (await unsaved.count()) === 1);
    ok(`presence of (b): a name edit → « ${C.save} » enabled, « ${C.unsaved} » shown`);
    const agentSave = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === AGENT_PATH);
    await save.click();
    const agentRes = await until("the agent PATCH's answer", agentSave);
    assert.equal(agentRes.status(), 200, `the agent PATCH answered ${agentRes.status()}`);
    await until("the agent saved", page.locator('main [data-status="saved"]').waitFor());
    // saveAll sends the voice right after the agent's answer (same click): a quiet network means nothing more is coming.
    await networkQuiet(page, "after the agent save", 500);
    const voiceAfterAgent = sent.filter((s) => s.path === VOICE_PATH);
    assert.deepEqual(voiceAfterAgent, [], `the voice untouched → NO request to ${VOICE_PATH} (got ${JSON.stringify(voiceAfterAgent)})`);
    const agentBody = sent.find((s) => s.method === "PATCH" && s.path === AGENT_PATH)?.body;
    ok(`(a) the voice untouched + a name edit → save: PATCH ${AGENT_PATH} ${JSON.stringify(agentBody)} → 200; 0 requests to the voice route`);
    timing("3. save bar (b) + (a)", t);

    // ── 4. « Écouter » ──────────────────────────────────────────────────
    t = Date.now();
    const listens = page.locator(LISTEN);
    const nListen = await listens.count();
    assert.ok(nListen >= 2, `« Écouter » on at least 2 cards with the planted samples (found ${nListen}; planted keys: ${SAMPLE_KEYS.join(", ")} × ${SAMPLE_LANGUAGES.join("/")})`);
    const [a, b] = [listens.nth(0), listens.nth(1)];
    const [aId, bId] = [await a.getAttribute("data-voice-listen"), await b.getAttribute("data-voice-listen")];
    assert.equal((await liveAudios(page)).length, 0, "no audio live before « Écouter »");
    await a.click();
    const firstLive = await waitUntil(`« Écouter » ${aId}: one live audio, pressed`, async () => {
      const live = await liveAudios(page);
      return live.length === 1 && (await a.getAttribute("data-state")) !== "idle" ? live : null;
    });
    const firstAnswer = await waitUntil(`${aId}'s sample answered`, () => sampleAnswers.find((x) => x.path === firstLive![0]) ?? null);
    assert.ok(firstAnswer!.status === 200 || firstAnswer!.status === 206, `${aId}'s sample ${firstAnswer!.path} answered ${firstAnswer!.status}`);
    await b.click();
    const secondLive = await waitUntil(`« Écouter » ${bId}: still ONE live audio, ${aId} released`, async () => {
      const live = await liveAudios(page);
      const state = [await a.getAttribute("data-state"), await b.getAttribute("data-state")];
      return live.length === 1 && live[0] !== firstLive![0] && state[0] === "idle" && state[1] !== "idle" ? live : null;
    });
    // Presence: a second audio playing beside the player's → the same sensor counts 2.
    await page.evaluate(async (src) => {
      const x = new Audio(src);
      x.muted = true;
      (window as unknown as { __vmPlanted?: HTMLAudioElement }).__vmPlanted = x;
      await x.play();
    }, secondLive![0]);
    const withPlant = (await liveAudios(page)).length;
    await page.evaluate(() => {
      const x = (window as unknown as { __vmPlanted?: HTMLAudioElement }).__vmPlanted;
      x?.pause();
      x?.removeAttribute("src");
    });
    assert.equal(withPlant, 2, `presence: a planted second audio playing must read as 2 live audios (got ${withPlant})`);
    await b.click();
    await waitUntil(`« Écouter » ${bId} again: nothing live, idle`, async () => (await liveAudios(page)).length === 0 && (await b.getAttribute("data-state")) === "idle");
    ok(`« Écouter »: ${aId} → 1 live audio (sample ${firstAnswer!.status}), busy; ${bId} → still 1, ${aId} released + idle; ${bId} again → 0; presence: a planted 2nd audio → 2 → RED`);
    timing("4. Écouter", t);

    // ── 2. The card radiogroup (keyboard) ───────────────────────────────
    t = Date.now();
    const initial = await radios(page);
    assert.ok(initial.ids.length >= 3, `at least 3 voice cards (got ${initial.ids.length})`);
    assert.ok(initial.checked.length <= 1, `at most one card checked (got ${initial.checked.join(", ")})`);
    const listenStops: string[] = [];
    const stops = await radioTabStops(page, listenStops);
    assert.equal(stops.length, 1, `ONE Tab stop among the card radios (got ${stops.length}: ${stops.join(", ")})`);
    assert.equal(stops[0], initial.checked[0] ?? initial.ids[0], "the Tab stop is the checked card (or the first)");
    assert.ok(listenStops.length <= 1 && listenStops.every((id) => id === stops[0]), `at most ONE « Écouter » Tab stop, the roving card's (got ${listenStops.join(", ") || "none"})`);
    // Presence: every card made a Tab stop → the same walk counts them all.
    const saved = await page.evaluate((sel) => [...document.querySelectorAll<HTMLElement>(sel)].map((r) => {
      const v = r.getAttribute("tabindex");
      r.setAttribute("tabindex", "0");
      return v;
    }), RADIOS);
    const plantedStops = await radioTabStops(page);
    await page.evaluate(([sel, vals]) => [...document.querySelectorAll<HTMLElement>(sel)].forEach((r, i) => (vals[i] === null ? r.removeAttribute("tabindex") : r.setAttribute("tabindex", vals[i]!))), [RADIOS, saved] as const);
    assert.ok(plantedStops.length > 1, `presence: tabindex=0 planted on every card → more than one stop (got ${plantedStops.length})`);
    // Back on the one stop, then the arrows.
    await page.locator(`${RADIOS}[tabindex="0"]`).focus();
    const right = await arrowStep(page, "ArrowRight");
    const down = await arrowStep(page, "ArrowDown");
    // Space selects the FOCUSED card (the arrows only moved the focus), Enter the next one.
    const spaceTarget = down;
    assert.notEqual(spaceTarget, initial.checked[0], "the focused card is not the checked one before Space");
    await page.keyboard.press("Space");
    await waitUntil(`Space: « ${spaceTarget} » checked`, async () => {
      const n = await radios(page);
      return n.checked.length === 1 && n.checked[0] === spaceTarget;
    });
    const enterTarget = await arrowStep(page, "ArrowRight");
    await page.keyboard.press("Enter");
    await waitUntil(`Enter: « ${enterTarget} » checked`, async () => {
      const n = await radios(page);
      return n.checked.length === 1 && n.checked[0] === enterTarget;
    });
    ok(`radiogroup: 1 Tab stop (« ${stops[0]} »; presence: tabindex planted → ${plantedStops.length} stops → RED), « Écouter » stops ${listenStops.length}; ArrowRight → focus « ${right} », ArrowDown → focus « ${down} » (selection unchanged), Space → « ${spaceTarget} », Enter → « ${enterTarget} », aria-checked following (exactly one)`);
    timing("2. radiogroup", t);

    // ── 3(a) presence: the voice edited → the voice PATCH carries ONLY voiceId ──
    t = Date.now();
    await waitUntil(`the voice edit → « ${C.save} » enabled and « ${C.unsaved} » shown`, async () => (await save.isEnabled()) && (await unsaved.count()) === 1);
    const agentPatches = sent.filter((s) => s.method === "PATCH" && s.path === AGENT_PATH).length;
    const voiceSave = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === VOICE_PATH);
    await save.click();
    const voiceRes = await until("the voice PATCH's answer", voiceSave);
    const voiceReqs = sent.filter((s) => s.path === VOICE_PATH);
    assert.equal(voiceReqs.length, 1, `ONE request to ${VOICE_PATH} (got ${voiceReqs.length})`);
    const body = voiceReqs[0].body as { profile?: Record<string, unknown> } | null;
    assert.deepEqual(Object.keys(body?.profile ?? {}), ["voiceId"], `the voice PATCH's profile holds ONLY voiceId (got ${JSON.stringify(body)})`);
    assert.equal(voiceRes.status(), 200, `the voice PATCH answered ${voiceRes.status()}`);
    await until("the voice saved", page.locator('[data-voice-site="vox"] [data-voice-status="saved"]').waitFor());
    await networkQuiet(page, "after the voice save", 300);
    assert.equal(sent.filter((s) => s.method === "PATCH" && s.path === AGENT_PATH).length, agentPatches, "the voice-only save sends no agent PATCH");
    ok(`presence of (a): the voice edited → save → PATCH ${VOICE_PATH} → ${voiceRes.status()}, profile ${JSON.stringify(body?.profile)} (only voiceId), no agent PATCH`);
    timing("3. save bar presence (voice)", t);

    // The 1280 layout: the test card BESIDE the panel (the presence of the 390 y-order sensor).
    const wide = await testPlace(page);
    assert.ok(wide, "1280: the panel and the test column are on the page");
    assert.ok(!under(wide) && wide.test.left >= wide.panel.right - 0.5, `presence: at 1280 the test card sits beside the panel (test top ${wide.test.top.toFixed(0)}, left ${wide.test.left.toFixed(0)}; panel bottom ${wide.panel.bottom.toFixed(0)}, right ${wide.panel.right.toFixed(0)})`);
    ok(`1280: the test card beside the panel (left ${wide.test.left.toFixed(0)} >= panel right ${wide.panel.right.toFixed(0)}): the y-order sensor reads « not under »`);
    if (process.env.BROWSER_CAPTURES_DIR) {
      await page.locator(MODULE).scrollIntoViewIfNeeded();
      await captureForReview(page, "1280-fr");
    }

    // ── 5. 390: the same page, resized and reloaded ─────────────────────
    t = Date.now();
    await setViewport(page, 390);
    await until("the agent page at 390", page.reload({ waitUntil: "load" }));
    await until("the vox voice module at 390", page.locator(MODULE).waitFor());
    await networkQuiet(page, "the agent page 390", 300, 20_000);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(over <= 0, `390: the page scrolls horizontally by ${over} px`);
    const fit = await fitCheck(page, MODULE, FIT_HEADROOM);
    const tight = fit.rows.filter((r) => !r.ok).map((r) => fitLine("390 vox voice module", r));
    assert.deepEqual(tight, [], `390: module controls without ${FIT_HEADROOM} px to spare (Linux fonts render wider):\n${tight.join("\n")}`);
    const narrow = await testPlace(page);
    assert.ok(narrow, "390: the panel and the test column are on the page");
    assert.ok(under(narrow), `390: the test card sits UNDER the panel (test top ${narrow.test.top.toFixed(0)} < panel bottom ${narrow.panel.bottom.toFixed(0)})`);
    ok(`390: no horizontal scroll; ${fit.rows.length} module control(s) keep ${FIT_HEADROOM} px to spare (${fit.iconOnly} icon-only); the test card under the panel (top ${narrow.test.top.toFixed(0)} >= ${narrow.panel.bottom.toFixed(0)})`);
    if (process.env.BROWSER_CAPTURES_DIR) await captureForReview(page, "390-fr", { fullPage: true });
    timing("5. 390", t);

    // ── 7. « Tamara prête sa voix » (#794, VP 16/12): the role select hides what changes nothing audible ──
    // Live in the editor (no save): role « voice » → no engine row, no voice cards / « Écouter », no pace, no
    // « Plus de réglages »; the honest line in place of the cards; the call-language row and the mic test kept.
    // Back to « lead » → the controls return with the STORED voice. --captures: viewport shots per role.
    t = Date.now();
    const role = page.locator('select[id$="-mode"]');
    const roleShots = async (tag: string) => {
      if (!process.env.BROWSER_CAPTURES_DIR) return;
      await page.locator(MODULE).scrollIntoViewIfNeeded();
      await captureForReview(page, tag);
    };
    const lendState = async () =>
      page.evaluate((m) => {
        const root = document.querySelector(m);
        return {
          cards: !!root?.querySelector("[data-voice-cards]"),
          listen: !!root?.querySelector("[data-voice-listen]"),
          engine: !!root?.querySelector('[data-voice-row="engine"]'),
          pace: !!root?.querySelector("[data-vm-pace]"),
          more: !!root?.querySelector('[data-vm-disclosure="more"]'),
          note: root?.querySelector('[data-voice-choice-note="lendVoice"]')?.textContent?.trim() ?? null,
          language: !!root?.querySelector("[data-voice-language], [data-voice-language-text]"),
          mic: !!root?.querySelector("[data-vm-test]"),
          summary: [...(root?.querySelectorAll("[data-vm-summary-part]") ?? [])].map((e) => e.textContent?.trim() ?? ""),
          summaryLine: !!root?.querySelector("[data-vm-summary]"),
          unsavedTag: !!root?.querySelector("[data-vm-summary-unsaved]"),
        };
      }, MODULE);
    for (const [w, l] of [[1280, "fr"], [1280, "en"], [390, "fr"]] as const) {
      await setViewport(page, w);
      await until(`#794 ${l} ${w}: the agent page`, page.goto(agentUrl.replace("/fr/", `/${l}/`), { waitUntil: "load" }));
      await until(`#794 ${l} ${w}: the module`, page.locator(MODULE).waitFor());
      // Presence first: in « lead » every control is there.
      const lead = await lendState();
      assert.ok(lead.cards && lead.pace && lead.mic && lead.note === null, `#794 ${l} ${w}: presence: lead shows the cards, pace and mic, no lend line (${JSON.stringify(lead)})`);
      await role.selectOption("voice");
      await until(`#794 ${l} ${w}: the lend line`, page.locator(`${MODULE} [data-voice-choice-note="lendVoice"]`).waitFor());
      const lend = await lendState();
      // DECLARED (VP 18/12): « Plus de réglages » now STAYS in lend-voice (the listening fields still matter).
      assert.deepEqual(
        { cards: lend.cards, listen: lend.listen, engine: lend.engine, pace: lend.pace, more: lend.more },
        { cards: false, listen: false, engine: false, pace: false, more: true },
        `#794 ${l} ${w}: lend-voice hides the cards, « Écouter », the engine row and pace; keeps « Plus de réglages » (${JSON.stringify(lend)})`,
      );
      assert.ok(lend.note && lend.language && lend.mic, `#794 ${l} ${w}: lend-voice keeps the line, the language row and the mic test (${JSON.stringify(lend)})`);
      // Q2 (VP 17/12, « each fact once »): every part the line would say is on its own row (lead: the cards, the pace,
      // the language row; lend-voice: the language row) and the editor's bar says unsaved, so the module draws NO
      // summary line and NO « Non enregistré » tag in either role (presence: those rows ARE drawn, asserted above;
      // the role switch made the editor dirty, so a tag would show if it still existed).
      assert.ok(!lead.summaryLine && lead.summary.length === 0, `#794 ${l} ${w}: no summary line in lead (${JSON.stringify(lead.summary)})`);
      assert.ok(!lend.summaryLine && lend.summary.length === 0, `#794 ${l} ${w}: no summary line in lend-voice (${JSON.stringify(lend.summary)})`);
      assert.ok(!lend.unsavedTag && !lead.unsavedTag, `#794 ${l} ${w}: no « Non enregistré » tag in the module (the editor's bar says it)`);
      ok(`#794 ${l} ${w}: « Tamara prête sa voix » → the voice controls gone, « ${lend.note} », the language row + the mic test kept`);
      await roleShots(`lend-voice-${w}-${l}`);
      await role.selectOption("lead");
      await until(`#794 ${l} ${w}: the cards back`, page.locator(`${MODULE} [data-voice-cards]`).waitFor());
      assert.equal(await page.locator(`${MODULE} [data-voice-choice-note="lendVoice"]`).count(), 0, `#794 ${l} ${w}: back in lead, no lend line`);
      if (w === 1280 && l === "fr") await roleShots("lead-back-1280-fr");
    }
    timing("7. lend-voice role", t);

    // ── 11. VP 18/12: « Plus de réglages » + « Réglages développeur » on vox, per role, on the REAL page ──
    // Lead: every field (pronunciations included) + the limits + the exact speed. Lend-voice: the listening fields +
    // the limits; no pronunciations, no exact speed. Asserted on every run (default path); --captures: VP's shots.
    t = Date.now();
    const openSections = async () => {
      for (const name of ["more", "developer"]) {
        const btn = page.locator(`${MODULE} [data-vm-disclosure="${name}"] button[aria-expanded]`).first();
        if ((await btn.getAttribute("aria-expanded")) !== "true") await btn.click();
      }
      await until("the developer fields", page.locator(`${MODULE} [data-vm-dev="limit"]`).first().waitFor());
    };
    const fields = async () =>
      page.evaluate((m) => {
        const root = document.querySelector(m);
        return {
          patience: !!root?.querySelector('[data-vm-field="patience"]'),
          keyTerms: !!root?.querySelector('[data-vm-field="keyTerms"]'),
          pronunciations: !!root?.querySelector('[data-vm-field="pronunciations"]'),
          limits: root?.querySelectorAll('[data-vm-dev="limit"]').length ?? 0,
          speed: !!root?.querySelector('[data-vm-dev="speed"]'),
        };
      }, MODULE);
    for (const w of [1280, 390] as const) {
      await setViewport(page, w);
      await until(`vox more ${w}: the agent page`, page.goto(agentUrl, { waitUntil: "load" }));
      await until(`vox more ${w}: the module`, page.locator(MODULE).waitFor());
      await openSections();
      const lead = await fields();
      assert.deepEqual(lead, { patience: true, keyTerms: true, pronunciations: true, limits: 3, speed: true }, `vox more ${w}: lead shows every field (${JSON.stringify(lead)})`);
      if (process.env.BROWSER_CAPTURES_DIR) {
        await page.locator(`${MODULE} [data-vm-disclosure="more"]`).scrollIntoViewIfNeeded();
        await captureForReview(page, `vp-vox-more-lead-${w}`);
        await page.locator(`${MODULE} [data-vm-disclosure="developer"]`).scrollIntoViewIfNeeded();
        await captureForReview(page, `vp-vox-dev-lead-${w}`);
      }
      await role.selectOption("voice");
      await until(`vox more ${w}: the lend line`, page.locator(`${MODULE} [data-voice-choice-note="lendVoice"]`).waitFor());
      await openSections();
      const lend = await fields();
      assert.deepEqual(lend, { patience: true, keyTerms: true, pronunciations: false, limits: 3, speed: false }, `vox more ${w}: lend-voice: the listening fields + the limits, no pronunciations, no exact speed (${JSON.stringify(lend)})`);
      if (process.env.BROWSER_CAPTURES_DIR) {
        await page.locator(`${MODULE} [data-vm-disclosure="more"]`).scrollIntoViewIfNeeded();
        await captureForReview(page, `vp-vox-more-lend-${w}`);
        await page.locator(`${MODULE} [data-vm-disclosure="developer"]`).scrollIntoViewIfNeeded();
        await captureForReview(page, `vp-vox-dev-lend-${w}`);
      }
      await role.selectOption("lead");
      ok(`vox more ${w}: lead = every field + 3 limits + the exact speed; lend-voice = the listening fields + 3 limits (presence: lead's pronunciations / speed ARE drawn)`);
    }
    timing("11. vox « Plus de réglages » + developer per role", t);

    // ── 12. Gemini 4 Live: withdrawn from new choices, kept by the agent that stores it ──────────
    // Every run: the engine select does not offer Gemini (presence: Grok + GPT Realtime offered); an agent that stores
    // it (set by SQL) shows it as current, with its call languages, saves (200) and reads back as Gemini. --captures:
    // VP's shots with Gemini selected, lead + lend-voice × 1280 + 390 (the stored engine, lend shows its languages).
    t = Date.now();
    {
      await setViewport(page, 1280);
      await until("gemini: the agent page", page.goto(agentUrl, { waitUntil: "load" }));
      await until("gemini: the module", page.locator(MODULE).waitFor());
      const engine = page.locator(`${MODULE} select[data-voice-engine]`);
      await until("gemini: the engine row", engine.waitFor());
      const optionTexts = () => engine.locator("option").evaluateAll((os) => os.map((o) => o.textContent?.trim() ?? ""));
      const options = await optionTexts();
      const speedState = () =>
        page.evaluate((m) => {
          const field = document.querySelector<HTMLInputElement>(`${m} [data-vm-dev="speed"] input`);
          return { shown: !!field, disabled: field?.disabled ?? null, note: !!document.querySelector(`${m} [data-vm-pace-note]`) };
        }, MODULE);
      await openSections();
      assert.deepEqual(await speedState(), { shown: true, disabled: false, note: false }, "presence: before the change (OpenAI) the exact speed is enabled, no pace sentence");
      assert.ok(!options.some((o) => /Gemini/.test(o)), `gemini: not offered as a new choice (${JSON.stringify(options)})`);
      assert.ok(options.some((o) => /Grok/.test(o)) && options.some((o) => /GPT Realtime/.test(o)), "presence: Grok and GPT Realtime are offered");
      // The « in testing » line (tamaraVP 22/12): absent on another engine, said for an agent that stores Gemini.
      const inTest = page.locator(`${MODULE} [data-voice-engine-in-test]`);
      assert.equal(await inTest.textContent(), "", "presence: the line's region is there, empty, on another engine");
      psql("update connectors set voice_config = jsonb_set(voice_config || '{\"engine\":\"gemini\"}'::jsonb, '{advanced,model}', 'null'::jsonb) where id::text = :'id';", { id: agentId });
      await until("gemini: reload on the stored engine", page.reload({ waitUntil: "load" }));
      await until("gemini: the engine row, stored", engine.waitFor());
      assert.ok((await optionTexts()).some((o) => /Gemini/.test(o)), "gemini: listed for the agent that stores it");
      await waitUntil("gemini: the in-testing line", async () => (await inTest.textContent()) === "En test : cette voix peut mal rapporter la réponse de votre agent.");
      await networkQuiet(page, "gemini: on the stored engine", 300, 10_000);
      // A language for Gemini if the change cleared it (the module's « choose a language » rule).
      const lang = page.locator(`${MODULE} select[data-voice-language]`);
      if ((await lang.count()) && !(await lang.inputValue())) {
        const first = await lang.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter(Boolean)[0]);
        if (first) await lang.selectOption(first);
      }
      // Gemini has no speed setting: the exact speed is SHOWN but disabled, and the pace is said to be an instruction.
      await openSections();
      assert.deepEqual(await speedState(), { shown: true, disabled: true, note: true }, "gemini: exact speed shown and disabled, the pace's sentence under the notches");
      assert.match((await page.locator(`${MODULE} [data-vm-pace-note]`).textContent()) ?? "", /le rythme est une consigne/, "gemini: its pace sentence is unchanged");
      const languages = (await lang.count()) ? await lang.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter(Boolean)) : [];
      assert.ok(languages.length > 0, `gemini: its call languages are listed (${JSON.stringify(languages)})`);
      if (!(await save.isEnabled())) await page.locator(`${RADIOS}[aria-checked="false"]`).first().click();
      await waitUntil("gemini: « Enregistrer » enabled", () => save.isEnabled());
      const patched = page.waitForResponse((r) => new URL(r.url()).pathname === VOICE_PATH && r.request().method() === "PATCH");
      await save.click();
      assert.equal((await patched).status(), 200, "gemini: the save answered 200");
      await networkQuiet(page, "gemini: after the save", 300, 10_000);
      await until("gemini: reload", page.reload({ waitUntil: "load" }));
      await until("gemini: the engine row again", engine.waitFor());
      const savedText = await engine.evaluate((e) => (e as HTMLSelectElement).selectedOptions[0]?.textContent?.trim() ?? "");
      assert.match(savedText, /Gemini/, `gemini: the saved engine reads back as Gemini (« ${savedText} »)`);
      ok(`gemini: not a new choice (${options.length} options); kept by the agent that stores it, saved (200), read back « ${savedText} », languages ${languages.join(" / ")}`);
      if (process.env.BROWSER_CAPTURES_DIR) {
        for (const w of [1280, 390] as const) {
          await setViewport(page, w);
          await until(`gemini ${w}: reload`, page.reload({ waitUntil: "load" }));
          await until(`gemini ${w}: the module`, page.locator(MODULE).waitFor());
          await networkQuiet(page, `gemini ${w}`, 300, 10_000);
          await page.locator(MODULE).scrollIntoViewIfNeeded();
          await captureForReview(page, `vp-gemini-lead-${w}`);
          await inTest.evaluate((el) => el.scrollIntoView({ block: "center" }));
          await captureForReview(page, `gemini-in-test-${w}`);
          await openSections();
          await page.locator(`${MODULE} [data-vm-pace-note]`).scrollIntoViewIfNeeded();
          await captureForReview(page, `gemini-pace-note-${w}`);
          await page.locator(`${MODULE} [data-vm-dev="speed"]`).scrollIntoViewIfNeeded();
          await captureForReview(page, `gemini-exact-speed-${w}`);
          await role.selectOption("voice");
          await until(`gemini ${w}: the lend line`, page.locator(`${MODULE} [data-voice-choice-note="lendVoice"]`).waitFor());
          await captureForReview(page, `vp-gemini-lend-${w}`);
          await role.selectOption("lead");
        }
      }
    }
    timing("12. Gemini kept, not offered", t);

    // ── 13. GPT-Live (tamara-voice « openai_live », Jonathan 20/12): withdrawn from new choices, kept by the agent that stores it ──
    // Every run (the harness mirrors prod: the switch OFF): GPT-Live is NOT in the vox engine select. With the switch on
    // in scripts/lib/prod-switches.mjs (a LOCAL capture run): still not offered; an agent that stores it (set by SQL)
    // shows it as current, saves (200);
    // --captures: VP's shots, lead + lend-voice × 1280 + 390. (Both states are ALSO proven through the real save route
    // in scripts/tests/engine-choice-db.test.ts section L.)
    t = Date.now();
    {
      // The SAME switch value the run's server got (the harness mirrors prod: unset = off).
      const liveOn = String((PROD_SWITCHES as Record<string, string>).GPT_LIVE_SERVED ?? "").trim().toLowerCase() === "on";
      await setViewport(page, 1280);
      await until("gpt-live: the agent page", page.goto(agentUrl, { waitUntil: "load" }));
      await until("gpt-live: the module", page.locator(MODULE).waitFor());
      const engine = page.locator(`${MODULE} select[data-voice-engine]`);
      await until("gpt-live: the engine row", engine.waitFor());
      const options = await engine.locator("option").evaluateAll((os) => os.map((o) => o.textContent?.trim() ?? ""));
      assert.ok(options.some((o) => /GPT Realtime/.test(o)), "presence: the engine select is read (GPT Realtime listed)");
      assert.ok(!options.some((o) => /GPT-Live/.test(o)), `gpt-live: not offered as a new choice, switch ${liveOn ? "on" : "off"} (${JSON.stringify(options)})`);
      ok(`gpt-live: switch ${liveOn ? "on" : "off (prod's)"} → GPT-Live is not a new choice in the vox engine select`);
      if (liveOn) {
        psql("update connectors set voice_config = jsonb_set(voice_config || '{\"engine\":\"openai_live\",\"language\":{\"preferred\":\"fr\"}}'::jsonb, '{advanced,model}', 'null'::jsonb) where id::text = :'id';", { id: agentId });
        await until("gpt-live: reload on the stored engine", page.reload({ waitUntil: "load" }));
        await until("gpt-live: the engine row, stored", engine.waitFor());
        const current = await engine.evaluate((e) => (e as HTMLSelectElement).selectedOptions[0]?.textContent?.trim() ?? "");
        assert.match(current, /GPT-Live/, `gpt-live: current for the agent that stores it (« ${current} »)`);
        await networkQuiet(page, "gpt-live: on the stored engine", 300, 10_000);
        const lang = page.locator(`${MODULE} select[data-voice-language]`);
        const langs = (await lang.count()) ? await lang.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter(Boolean)) : [];
        // A saved engine keeps the account's fallback languages in the list (engine-change.ts viewForOption), so he is there too.
        assert.deepEqual([...langs].sort(), ["en", "fr", "he"], `gpt-live, saved: the call languages, the account's fallback included (${JSON.stringify(langs)})`);
        if (!(await lang.inputValue())) await lang.selectOption("fr");
        await waitUntil("gpt-live: its pace line, before the save", async () => (await page.locator(`${MODULE} [data-vm-pace-note]`).textContent()) === "Avec cette voix, le rythme ne change presque pas.");
        assert.equal(await page.locator(`${MODULE} [data-voice-engine-in-test]`).textContent(), "", "gpt-live: no in-testing line");
        if (!(await save.isEnabled())) await page.locator(`${RADIOS}[aria-checked="false"]`).first().click();
        await waitUntil("gpt-live: « Enregistrer » enabled", () => save.isEnabled());
        const patched = page.waitForResponse((r) => new URL(r.url()).pathname === VOICE_PATH && r.request().method() === "PATCH");
        await save.click();
        assert.equal((await patched).status(), 200, "gpt-live: the save answered 200");
        await networkQuiet(page, "gpt-live: after the save", 300, 10_000);
        // The mic test runs on GPT-Live too (fr / en): no « another engine » line on the test card.
        assert.equal(await page.locator(`${MODULE} [data-vm-test-engine]`).count(), 0, "gpt-live: no other-engine line on the test card");
        assert.equal(await page.locator(`${MODULE} [data-vm-test]`).count(), 1, "presence: the test card is there");
        ok(`gpt-live: kept by the agent that stores it « ${current} », languages ${langs.join(" / ")}, saved (200)`);
        // Saved language Hebrew (by SQL: the save refuses it): the test runs on the engine served instead, and the card says so.
        const setLanguage = (l: string) =>
          assert.equal(
            psql("update connectors set voice_config = voice_config || jsonb_build_object('language', jsonb_build_object('preferred', :'l'::text)) where id::text = :'id' returning voice_config->>'engine' || ' ' || (voice_config->'language'->>'preferred');", { l, id: agentId }).trim().split("\n")[0],
            `openai_live ${l}`,
            "the provoked agent: GPT-Live + that language",
          );
        setLanguage("he");
        for (const w of [1280, 390] as const) {
          await setViewport(page, w);
          await until(`gpt-live he ${w}: reload`, page.reload({ waitUntil: "load" }));
          const note = page.locator(`${MODULE} [data-vm-test-engine]`);
          await until(`gpt-live he ${w}: the line`, note.waitFor());
          assert.match((await note.textContent()) ?? "", /GPT Realtime.*ne parle pas la langue enregistrée/, `gpt-live he ${w}: the card names the engine and why`);
          await networkQuiet(page, `gpt-live he ${w}`, 300, 10_000);
          await note.evaluate((el) => el.scrollIntoView({ block: "center" }));
          await captureForReview(page, `mic-gpt-live-he-vox-${w}`);
        }
        setLanguage("fr");
        await setViewport(page, 1280);
        await until("gpt-live: back to fr", page.reload({ waitUntil: "load" }));
        await until("gpt-live: back to fr, the module", page.locator(MODULE).waitFor());
        await networkQuiet(page, "gpt-live: back to fr", 300, 10_000);
        ok("gpt-live: a Hebrew agent → the test card says which engine the test uses, and why (1280 + 390)");
        if (process.env.BROWSER_CAPTURES_DIR) {
          for (const w of [1280, 390] as const) {
            await setViewport(page, w);
            await until(`gpt-live ${w}: reload`, page.reload({ waitUntil: "load" }));
            await until(`gpt-live ${w}: the module`, page.locator(MODULE).waitFor());
            await networkQuiet(page, `gpt-live ${w}`, 300, 10_000);
            await page.locator(MODULE).scrollIntoViewIfNeeded();
            await captureForReview(page, `vp-gpt-live-lead-${w}`);
            await page.locator(`${MODULE} [data-vm-pace-note]`).evaluate((el) => el.scrollIntoView({ block: "center" }));
            await captureForReview(page, `gpt-live-pace-note-${w}`);
            await page.locator(`${MODULE} [data-vm-test]`).evaluate((el) => el.scrollIntoView({ block: "center" }));
            await captureForReview(page, `mic-gpt-live-card-vox-${w}`);
            await role.selectOption("voice");
            await until(`gpt-live ${w}: the lend line`, page.locator(`${MODULE} [data-voice-choice-note="lendVoice"]`).waitFor());
            await captureForReview(page, `vp-gpt-live-lend-${w}`);
            await role.selectOption("lead");
          }
        }
      }
    }
    timing("13. GPT-Live kept, not offered (switch off by default)", t);

    // ── 10. Q3 (post-#809 rework): an engine change collapses a control the engine does not set to its sentence ──
    t = Date.now();
    {
      await setViewport(page, 1280);
      await until("q3 engine: the agent page", page.reload({ waitUntil: "load" }));
      await until("q3 engine: the module", page.locator(MODULE).waitFor());
      await networkQuiet(page, "q3 engine 1280", 300, 20_000);
      // The page's first render keeps the style rollout gate closed (account-source.ts: `opened` stays {} until its
      // switch lands); the voice route's answers honour it (connector-voice-deps.ts getStyleOpened). So ONE voice save
      // (another card, put back in the finally with the rest of voice_config) brings the seeded switch on screen.
      await page.locator(`${RADIOS}[aria-checked="false"]`).first().click();
      await waitUntil("q3 engine: « Enregistrer » enabled", () => save.isEnabled());
      const patched = page.waitForResponse((r) => new URL(r.url()).pathname === VOICE_PATH && r.request().method() === "PATCH");
      await save.click();
      assert.equal((await patched).status(), 200, "q3 engine: the voice save answered 200 (its view carries the opened controls)");
      await networkQuiet(page, "q3 engine: after the save", 300, 10_000);
      const engine = page.locator(`${MODULE} [data-voice-engine]`);
      assert.ok((await engine.count()) > 0, "q3 engine: the engine row (VOX_ENGINE_CHOICE=on, prod's switch)");
      {
        const more = page.locator(`${MODULE} [data-vm-disclosure="more"] button[aria-expanded]`);
        type Geo = { scales: string[]; hidden: string[]; overlaps: string[] };
        // The style section's children and the open « Plus de réglages » region's children: their boxes, pairwise
        // DISJOINT (nothing overlaps); the scales shown; the module's engine sentences.
        const geo = () =>
          page.evaluate((mod): Geo => {
            const root = document.querySelector(mod)!;
            const style = root.querySelector("[data-vm-style]")!;
            const region = root.querySelector('[data-vm-disclosure="more"] [role="region"]:not([hidden])');
            const overlaps: string[] = [];
            for (const parent of [style, region]) {
              if (!parent) continue;
              const boxes = [...parent.children].map((c) => ({ c, r: c.getBoundingClientRect() })).filter((x) => x.r.height > 0);
              for (let i = 0; i < boxes.length; i++)
                for (let j = i + 1; j < boxes.length; j++) {
                  const a = boxes[i].r;
                  const b = boxes[j].r;
                  const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                  const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                  if (y > 0.5 && x > 0.5) overlaps.push(`${boxes[i].c.tagName}[${i}] ∩ ${boxes[j].c.tagName}[${j}] ${y.toFixed(1)} px`);
                }
            }
            return {
              scales: [...root.querySelectorAll("[data-vm-scale]")].map((e) => e.getAttribute("data-vm-scale")!),
              hidden: [...root.querySelectorAll("[data-vm-engine-hidden]")].map((e) => `${e.getAttribute("data-vm-engine-hidden")}: ${e.textContent}`),
              overlaps,
            };
          }, MODULE);
        // The collapse's short transition over (bounded, no sleep): no slot carries an inline height any more.
        const settled = () =>
          waitUntil("q3 engine: the slots' transition over", () => page.evaluate((mod) => [...document.querySelectorAll<HTMLElement>(`${mod} [data-vm-slot]`)].every((s) => !s.style.height), MODULE));
        const original = await engine.inputValue();
        const all = (await engine.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).filter(Boolean);
        // Each option once (draft edits, never saved), « Plus de réglages » opened each time (it may remount closed).
        const read = async (o: string): Promise<Geo> => {
          if ((await engine.inputValue()) !== o) await engine.selectOption(o);
          await networkQuiet(page, `q3 engine → ${o}`, 300, 10_000);
          if ((await more.count()) > 0 && (await more.getAttribute("aria-expanded")) === "false") await more.click();
          await settled();
          return geo();
        };
        const hidesFine = (g: Geo) => g.hidden.some((h) => /^(warmth|emotion)/.test(h));
        let show: string | null = null;
        let hide: string | null = null;
        const seen: string[] = [];
        for (const o of all) {
          const g = await read(o);
          seen.push(`${o}: scales [${g.scales.join(",")}] hidden [${g.hidden.length}]`);
          if (!show && g.scales.includes("warmth") && g.scales.includes("emotion")) show = o;
          if (!hide && hidesFine(g)) hide = o;
        }
        assert.ok(show, `q3 engine: the seeded switch shows warmth + emotion on one option (${seen.join(" | ")})`);
        assert.ok(hide, `q3 engine: one option hides warmth / emotion (the seed's premise): none did (${seen.join(" | ")})`);
        const before = await read(show);
        assert.deepEqual(before.overlaps, [], `q3 engine → ${show}: nothing overlaps (${before.overlaps.join("; ")})`);
        const after = await read(hide);
        {
          // Both scales hidden by that engine → the ONE combined sentence (built from the set), the module's own words.
          const combined = engineHiddenSentence("fr", ["warmth", "emotion"]);
          const fine = after.hidden.filter((h) => /^(warmth|emotion)/.test(h));
          assert.deepEqual(fine, [`warmth emotion: ${combined}`], `q3 engine → ${hide}: ONE combined sentence for « Plus de réglages » (${after.hidden.join(" | ")})`);
          assert.deepEqual(after.scales, [], `q3 engine → ${hide}: the scales themselves are gone`);
          assert.deepEqual(after.overlaps, [], `q3 engine → ${hide}: nothing overlaps (${after.overlaps.join("; ")})`);
          // VP's post-merge capture: the hidden sentence (renamed q3-hidden-sentence), BEFORE the presence plant.
          if (process.env.BROWSER_CAPTURES_DIR) {
            await page.locator(`${MODULE} [data-vm-engine-hidden]`).last().scrollIntoViewIfNeeded();
            await captureForReview(page, "q3-hidden-sentence-vox-1280");
          }
          // Presence: a planted overlap (« Plus de réglages », the box holding the sentence, pulled 60 px up onto the
          // style section's child before it) → the same read → RED.
          await page.evaluate((mod) => {
            const s = document.querySelector<HTMLElement>(`${mod} [data-vm-disclosure="more"]`);
            if (s) s.style.marginTop = "-60px";
          }, MODULE);
          const planted = (await geo()).overlaps;
          await page.evaluate((mod) => {
            const s = document.querySelector<HTMLElement>(`${mod} [data-vm-disclosure="more"]`);
            if (s) s.style.marginTop = "";
          }, MODULE);
          assert.ok(planted.length > 0, "presence: a planted overlap → the overlap read is RED");
          ok(`q3 engine: ${show} (scales ${before.scales.join(", ")}) → ${hide}: « ${combined} » (ONE sentence for the section), the scales gone, nothing overlaps in the style section or « Plus de réglages »; presence: a planted overlap → ${planted.join("; ")} → RED`);
        }
        await engine.selectOption(original);
        await networkQuiet(page, "q3 engine: back to the original option", 300, 10_000);
      }
    }
    timing("10. Q3 engine change: the hidden controls' sentence", t);

    // ── 9. --captures only: Q2 (VP 17/12), each shot ASSERTED ──
    if (process.env.BROWSER_CAPTURES_DIR) {
      t = Date.now();
      const M = VOICE_MODULE_MESSAGES.fr;
      const reload = async (w: 1280 | 390, what: string) => {
        await setViewport(page, w);
        await until(`q2 ${what} ${w}: the agent page`, page.goto(agentUrl, { waitUntil: "load" }));
        await until(`q2 ${what} ${w}: the module`, page.locator(`${MODULE} [data-voice-cards]`).waitFor());
        await networkQuiet(page, `q2 ${what} ${w}`, 300, 20_000);
      };
      const ROUTE = `**${VOICE_PATH}`;
      for (const w of [1280, 390] as const) {
        // The refusal, ON the control, focused.
        await reload(w, "refusal");
        let intercepted = 0;
        await page.route(ROUTE, (route) => {
          if (route.request().method() !== "PATCH") return route.continue();
          intercepted++;
          return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "invalid_profile", fields: ["voice.voiceId"] }) });
        });
        await page.locator(`${RADIOS}[aria-checked="false"]`).first().click();
        await waitUntil(`q2 refusal ${w}: « ${C.save} » enabled`, () => save.isEnabled());
        await save.click();
        const line = page.locator(`${MODULE} [data-vm-field-error="voiceId"]`);
        await until(`q2 refusal ${w}: the voice sentence`, line.waitFor());
        await waitUntil(`q2 refusal ${w}: the cards' tab stop focused`, () => page.evaluate((sel) => !!(document.activeElement as Element | null)?.matches(`${sel} [role="radio"][tabindex="0"]`), CARD_GROUP));
        const group = await page.locator(CARD_GROUP).evaluate((el) => {
          const probe = document.createElement("span");
          probe.style.color = "var(--vm-danger)";
          el.appendChild(probe);
          const danger = getComputedStyle(probe).color;
          probe.remove();
          const focused = document.activeElement;
          return {
            invalid: el.getAttribute("aria-invalid"),
            describedBy: el.getAttribute("aria-describedby") ?? "",
            vmInvalid: el.getAttribute("data-vm-invalid"),
            border: getComputedStyle(el).borderTopColor,
            danger,
            forceRing: focused?.getAttribute("data-vm-force-ring") ?? null,
            outline: focused ? getComputedStyle(focused).outlineStyle : "",
          };
        });
        const lineId = await line.getAttribute("id");
        assert.equal(intercepted, 1, `q2 refusal ${w}: the PATCH answered by the test's route (nothing reached the server)`);
        assert.equal(group.invalid, "true", `q2 refusal ${w}: the cards' group is aria-invalid`);
        assert.ok(lineId && group.describedBy.split(" ").includes(lineId), `q2 refusal ${w}: described by its sentence (${group.describedBy})`);
        assert.equal((await line.textContent())?.trim(), VOICE_FIELD_SENTENCES.voiceId.fr, `q2 refusal ${w}: the module's sentence`);
        assert.equal(group.vmInvalid, "", `q2 refusal ${w}: data-vm-invalid on the cards' group`);
        assert.equal(group.border, group.danger, `q2 refusal ${w}: the group's border is the danger token (${group.border} vs ${group.danger})`);
        assert.equal(group.forceRing, "", `q2 refusal ${w}: the focused card carries data-vm-force-ring`);
        assert.equal(group.outline, "solid", `q2 refusal ${w}: the forced ring is drawn`);
        assert.equal(((await page.locator('[data-voice-site="vox"] [data-voice-status]').textContent()) ?? "").trim(), "", `q2 refusal ${w}: every id placed → no generic status line`);
        await page.mouse.move(0, 0);
        await captureForReview(page, `q2-refusal-vox-${w}`);
        await page.unroute(ROUTE);
        ok(`q2-refusal-vox-${w}: PATCH intercepted (400 voice.voiceId) → the cards' group aria-invalid, « ${VOICE_FIELD_SENTENCES.voiceId.fr} », the tab stop focused, no generic`);

        // The list filtered to « Féminine ».
        await reload(w, "filter");
        await page.locator(`${MODULE} [data-voice-filter] [role="radio"][data-id="female"]`).click();
        await waitUntil(`q2 filter ${w}: « ${M.genderFemale} » selected`, async () => (await page.locator(`${MODULE} [data-voice-filter] [role="radio"][data-id="female"]`).getAttribute("aria-checked")) === "true");
        const labels = () => page.locator(RADIOS).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
        const more = page.locator(`${MODULE} [data-voice-show-all]`);
        const top = page.locator(`${MODULE} [data-voice-cards]`);
        await top.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
        await page.mouse.move(0, 0);
        const shown = await labels();
        assert.ok(shown.length > 0 && shown.every((x) => x.endsWith(`, ${M.genderFemale}`)), `q2 filter ${w}: every card shown is female (${shown.join(" | ")})`);
        await captureForReview(page, `q2-filter-female-vox-${w}`);
        if ((await more.count()) > 0) {
          const label = ((await more.textContent()) ?? "").trim();
          const m = new RegExp(`^${M.allVoicesFemale.replace("{count}", "(\\d+)")}$`).exec(label);
          assert.ok(m, `q2 filter ${w}: the button reads « ${M.allVoicesFemale} » (got « ${label} »)`);
          await more.click();
          const all = await labels();
          assert.equal(all.length, Number(m![1]), `q2 filter ${w}: expanded to ${m![1]} cards (got ${all.length})`);
          await top.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
          await captureForReview(page, `q2-filter-female-vox-${w}-expanded`);
          ok(`q2-filter-female-vox-${w}: « ${label} » → ${all.length} female cards`);
        } else ok(`q2-filter-female-vox-${w}: ${shown.length} female card(s), all shown (vox lists its recommended voices only: no « Voir les N voix féminines »)`);
      }

      // A card PLAYING.
      await reload(1280, "playing");
      const listen = page.locator(LISTEN).first();
      await listen.click();
      await waitUntil("q2 playing: data-state « playing » with its ring", async () => (await listen.getAttribute("data-state")) === "playing" && (await listen.locator("[data-vm-listen-progress]").count()) === 1);
      const at = await holdAtForty(page, "__vmAudios", listen.locator("[data-vm-listen-progress]"));
      assert.equal(await listen.getAttribute("data-state"), "playing", "q2 playing: still « playing » for the shot");
      const stopName = (await listen.getAttribute("aria-label")) ?? "";
      assert.ok(stopName.startsWith(M.stopListen.split("{name}")[0]), `q2 playing: named « ${M.stopListen} » (got « ${stopName} »)`);
      await listen.evaluate((el) => el.closest("[data-voice-card]")?.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.mouse.move(0, 0);
      await captureForReview(page, "q2-playing-vox-1280");
      ok(`q2-playing-vox-1280: « ${stopName} », playing, the ring at ${at} % (held 20–80)`);
      await listen.click();

      // Lend-voice: the summary line omitted.
      await role.selectOption("voice");
      await until("q2 lend-voice: the lend line", page.locator(`${MODULE} [data-voice-choice-note="lendVoice"]`).waitFor());
      assert.equal(await page.locator(`${MODULE} [data-vm-summary]`).count(), 0, "q2 lend-voice: no summary line");
      assert.equal(await page.locator(`${MODULE} [data-vm-summary-unsaved]`).count(), 0, "q2 lend-voice (dirty: the role changed): no « Non enregistré » tag in the module");
      await page.locator(MODULE).scrollIntoViewIfNeeded();
      await captureForReview(page, "q2-lend-voice-summary-vox-1280");
      ok("q2-lend-voice-summary-vox-1280: lend-voice, no summary line");
      await role.selectOption("lead");
      timing("9. Q2 captures", t);
    }

    // ── 14. A mic test refused for the ACCOUNT's state (22/12): the true cause, through the REAL route ──
    // The mock account's trial is over, then its subscription expired (put back in the finally): « Tester au micro »
    // asks the real route, which answers 403 BEFORE any count or token (no room, no call, no model). The microphone is
    // an empty stream (init script). Control: an outage (503, answered in-page) keeps the generic sentence, no link.
    t = Date.now();
    {
      const [status0, ends0, paid0] = psql("select subscription_status || E'\\t' || coalesce(trial_ends_at::text, :'n') || E'\\t' || coalesce(paid_until::text, :'n') from users where email = :'e';", { e: email, n: NULL_MARK }).split("\t");
      const open = String((PROD_SWITCHES as Record<string, string>).PRODUCT_ORDERS ?? "").trim().toLowerCase() === "on";
      const s14 = await newSession("fr", 1280);
      try {
        await s14.context.addInitScript(`navigator.mediaDevices && (navigator.mediaDevices.getUserMedia = async () => new MediaStream());`);
        const p14 = s14.page;
        await signInVox(p14, "fr", owner, VOX);
        const answers: number[] = [];
        p14.on("response", (r) => new URL(r.url()).pathname === MIC_PATH && answers.push(r.status()));
        const refusedText = async (l: "fr" | "en", w: 1280 | 390, tag: string) => {
          await setViewport(p14, w);
          await until(`${tag}: the agent page`, p14.goto(`${VOX}/${l}${VOX_PATHS.agents}/${encodeURIComponent(agentId)}`, { waitUntil: "load" }));
          const button = p14.locator(`${MODULE} [data-vm-test-button]`);
          await until(`${tag}: the mic card`, button.waitFor());
          await networkQuiet(p14, tag, 300, 20_000);
          await button.click();
          const line = p14.locator(`${MODULE} [data-vm-test] [role="alert"]`);
          await until(`${tag}: the callout`, line.waitFor());
          const links = await line.locator("a").evaluateAll((as) => as.map((x) => x.getAttribute("href") ?? ""));
          const fits = await p14.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
          assert.ok(fits, `${tag}: no sideways scroll`);
          await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
          return { text: ((await line.textContent()) ?? "").trim(), links };
        };
        for (const [reason, sql] of [
          ["trial_ended", "update users set subscription_status = 'trial_paused', trial_ends_at = now() - interval '2 days' where email = :'e';"],
          ["subscription_expired", "update users set subscription_status = 'expired', paid_until = now() - interval '30 days' where email = :'e';"],
        ] as const) {
          psql(sql, { e: email });
          for (const [l, w] of [["fr", 1280], ["fr", 390], ["en", 390]] as const) {
            const tag = `mic-${reason}-vox-${l}-${w}`;
            answers.length = 0;
            const r = await refusedText(l, w, tag);
            assert.deepEqual(answers, [403], `${tag}: the real route refused`);
            assert.ok(r.text.startsWith(TEST_CARD_MESSAGES[l].account[reason].fact), `${tag}: the true cause (« ${r.text} »)`);
            if (open) assert.ok(r.links.length === 1 && r.links[0].startsWith("/"), `${tag}: checkout open → the plans (${r.links})`);
            else assert.ok(r.links.every((h) => /^(https:\/\/wa\.me\/|mailto:)/.test(h)), `${tag}: checkout closed → the support contact or nothing, never the plans (${r.links})`);
            await captureForReview(p14, `${tag}${open ? "-open" : ""}`);
          }
        }
        await p14.route(`**${MIC_PATH}`, (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "unavailable" }) }));
        const outage = await refusedText("fr", 1280, "mic outage control");
        assert.match(outage.text, /Réessayez/, "control: an outage stays generic");
        assert.deepEqual(outage.links, [], "control: an outage has no link");
        ok("a mic test refused for the account's state: trial ended / subscription expired say so (fr, en, 1280, 390; the real route, 403); an outage stays generic");
      } finally {
        await s14.context.close();
        psql("update users set subscription_status = :'s', trial_ends_at = nullif(:'t', :'n')::timestamptz, paid_until = nullif(:'p', :'n')::timestamptz where email = :'e';", { e: email, s: status0, t: ends0, p: paid0, n: NULL_MARK });
      }
    }
    timing("14. the account's true cause", t);

    const mic = sent.filter((s) => s.path === MIC_PATH);
    assert.deepEqual(mic, [], `no mic session was asked (« Tester » never clicked): ${JSON.stringify(mic)}`);
    ok(`no request to ${MIC_PATH} (the mic card never clicked)`);
  } finally {
    await context.close();
    removeSamples(planted);
    psql(
      // nullif, not CASE: Postgres folds `(:'vc')::jsonb` on the literal at plan time, so a CASE still cast the
      // null marker and failed (« invalid input syntax for type json »).
      "update connectors set name = :'name', voice_config = nullif(:'vc', :'n')::jsonb where id = :'id';",
      { id: agentId, name: nameBefore, vc: voiceBefore, n: NULL_MARK },
    );
    psql("update connectors set mode = :'m' where id = :'id';", { id: agentId, m: modeBefore });
    const back = psql("select name || E'\\t' || coalesce(voice_config::text, :'n') from connectors where id = :'id';", { id: agentId, n: NULL_MARK });
    assert.equal(back, `${nameBefore}\t${voiceBefore}`, "the agent's name and voice_config put back exactly");
  }
  timing("flow", tFlow);
});

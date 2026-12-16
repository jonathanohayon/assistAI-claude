// FLOW 1 (VP order): NO ACCIDENTAL SAVE (#622: untyped buttons inside the
// settings <form> saved pending edits). fr × 1280.
// A pending edit (company name typed), then the scan dialog's « Scanner mon
// site » and its X: 0 PUT to /api/dashboard/config or /company-sheet, 0
// native submit, and the dock still says the edit is unsaved.
// Presence control: the same sensors then see the real Save (a submit + PUTs).
//
// Then, in the same suite (the cheapest that signs in a tenant), the
// « ÉCOUTER » RATE: the voice tile's preview plays the sample at the call's
// tempo. One load per account (ACCOUNTS["listen-rate"], seed.sql): an OpenAI
// account with pace « fast » → the played element's playbackRate = the
// server helper's value (≠ 1) and preservesPitch true; a Grok account with
// pace « fast » → 1. Mock samples (1 s of silence) are planted for the run
// and removed after. Presence: the rate forced to 1 in-page on the OpenAI
// account → RED. Whether it SOUNDS right is a listen by ear, not this check.
import type { Page } from "playwright-core";

import { receptionistListenRate } from "../../../lib/voice/choice-load";
import { engineVoices } from "../../../lib/voice/catalogue";
import { RECOMMENDED_VOICE_IDS } from "../../../lib/voice/stored-defaults";
import { VOICE_SAMPLE_VERSION } from "../../../lib/voice/samples";
import { currentInboundVoice } from "../../../lib/voice/store";

import {
  ACCOUNTS,
  BASE,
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
  psql,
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
  type L,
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

  await listenRateCheck();
});

// ── « Écouter » at the call's tempo ──────────────────────────────────────

/** What the brick played: the last <audio> whose play() ran (a page hook, no app code). */
type Played = { count: number; rate: number; pitch: boolean };

/** Records every played media element; with __forceRate1 set, forces its rate to 1 (the presence control). */
const PLAY_HOOK = `(() => {
  const orig = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (window.__forceRate1) this.playbackRate = 1;
    (window.__listenPlayed ??= []).push(this);
    return orig.call(this);
  };
})();`;

async function played(page: Page): Promise<Played> {
  return page.evaluate(() => {
    const list = ((window as unknown as { __listenPlayed?: HTMLMediaElement[] }).__listenPlayed ?? []);
    const a = list[list.length - 1];
    return { count: list.length, rate: a ? a.playbackRate : Number.NaN, pitch: a ? a.preservesPitch : false };
  });
}

/** null = the played element matches; else what is wrong. */
function rateProblem(p: Played, expected: number): string | null {
  if (Math.abs(p.rate - expected) > 1e-9) return `playbackRate ${p.rate}, expected ${expected}`;
  if (!p.pitch) return "preservesPitch is not true";
  return null;
}

/** The planted mock samples (warm, fr): the OpenAI recommended voices by name, every Grok voice by our id. */
const SAMPLE_IDS = [...RECOMMENDED_VOICE_IDS, ...engineVoices("xai").map((v) => v.id)];

/** Plants 1 s of silence per missing key; returns the ids of the rows IT inserted (removed after). */
function plantSamples(): string[] {
  const out = psql(
    `insert into voice_samples (voice_id, style, language, version, audio_pcm, sample_rate)
     select k.voice, 'warm', 'fr', :v, decode(repeat('00', 48000), 'hex'), 24000
       from unnest(string_to_array(:'ids', ',')) as k(voice)
      where not exists (select 1 from voice_samples s where s.voice_id = k.voice and s.style = 'warm' and s.language = 'fr' and s.version = :v)
     returning id;`,
    { v: VOICE_SAMPLE_VERSION, ids: SAMPLE_IDS.join(",") },
  );
  return out ? out.split("\n").filter(Boolean) : [];
}

function removeSamples(rowIds: string[]): void {
  if (rowIds.length) psql(`delete from voice_samples where id::text = any(string_to_array(:'ids', ','));`, { ids: rowIds.join(",") });
}

/** The server helper's rate for the seeded OpenAI account (seed.sql browser-30: legacy columns, pace fast, a tenant). */
function expectedOpenaiRate(): number {
  const row = { userId: "browser-30", voice: "marin", model: "gpt-realtime-2", speed: 1, realtimeProvider: null, voiceProfile: { pace: "fast" }, noiseReductionLevel: 8, primaryLanguage: "fr", voiceConfig: null };
  const r = receptionistListenRate(row, currentInboundVoice(null, row), "openai", false, {});
  assert.ok(r, "the helper gives the OpenAI account a rate");
  return r.stored;
}

/** Signs in, ONE load of the voice tile, a real click on « Écouter »: what played. */
async function listenOnce(n: number, L: L, opts: { presence?: boolean } = {}): Promise<{ first: Played; forced?: Played }> {
  const { context, page } = await newSession("fr", 1280);
  await context.addInitScript(PLAY_HOOK);
  await signIn(page, "fr", n);
  await page.goto(`${BASE()}/${L.code}/dashboard/my-agent?tile=voice`);
  // The voice module's « Écouter {name} » on a card (data-voice-listen; rendered only for a card with a sample).
  const listen = page.locator("[data-voice-module] [data-voice-listen]");
  await until(`« ${L.VB.listen} » on the voice tile (account ${n}; a planted sample)`, listen.first().waitFor());
  await listen.first().click();
  const first = (await waitUntil(`a played element after « ${L.VB.listen} » (account ${n})`, async () => {
    const p = await played(page);
    return p.count >= 1 ? p : null;
  })) as Played;
  let forced: Played | undefined;
  if (opts.presence) {
    // Presence: the same click with the rate forced to 1 in-page (as if the brick never set it).
    // First let the first playback finish (the 1 s sample ended, or play()
    // refused) and the button read « Écouter » again. Reading its state
    // while play() is still pending raced: the read said "false", play()
    // resolved before the click landed, and the click STOPPED the sample
    // instead of replaying it (CI run 49547056187: the forced replay never came).
    // The same card's toggle (Q2: its name flips « Écouter » / « Arrêter » and data-state idle / loading / playing;
    // no aria-pressed).
    const toggle = listen.first();
    await waitUntil(`the first playback over and « ${L.VB.listen} » idle (account ${n})`, async () => {
      const over = await page.evaluate(() => {
        const list = (window as unknown as { __listenPlayed?: HTMLMediaElement[] }).__listenPlayed ?? [];
        const a = list[list.length - 1];
        return !!a && (a.ended || a.paused);
      });
      return over && (await toggle.getAttribute("data-state")) === "idle";
    });
    await page.evaluate(() => void ((window as unknown as { __forceRate1?: boolean }).__forceRate1 = true));
    await toggle.click();
    forced = (await waitUntil("the forced replay", async () => {
      const p = await played(page);
      return p.count >= first.count + 1 ? p : null;
    })) as Played;
  }
  await context.close();
  return { first, forced };
}

async function listenRateCheck(): Promise<void> {
  const L = locale("fr");
  const [openaiAccount, grokAccount] = ACCOUNTS["listen-rate"];
  const expected = expectedOpenaiRate();
  assert.notEqual(expected, 1, "the OpenAI account's pace « fast » must give a rate ≠ 1 (else the check proves nothing)");
  const planted = plantSamples();
  try {
    const openai = await listenOnce(openaiAccount, L, { presence: true });
    const problem = rateProblem(openai.first, expected);
    assert.equal(problem, null, `OpenAI account (pace fast): ${problem}`);
    ok(`« ${L.VB.listen} », OpenAI account, pace fast: playbackRate ${openai.first.rate} (helper ${expected}), preservesPitch ${openai.first.pitch}`);
    const forced = rateProblem(openai.forced!, expected);
    assert.notEqual(forced, null, "presence: the rate forced to 1 in-page must be RED");
    ok(`presence: the rate forced to 1 in-page → RED (${forced})`);

    const grok = await listenOnce(grokAccount, L);
    const g = rateProblem(grok.first, 1);
    assert.equal(g, null, `Grok account (pace fast): ${g}`);
    ok(`« ${L.VB.listen} », Grok account, pace fast: playbackRate ${grok.first.rate} (expected 1), preservesPitch ${grok.first.pitch}`);
  } finally {
    removeSamples(planted);
  }
}

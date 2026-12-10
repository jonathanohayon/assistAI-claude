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
//
// Then the VOX « Voix et style » « Écouter » (the same planted samples; no
// suite signed into vox before): one load per account
// (ACCOUNTS["vox-listen-rate"], seed.sql, each with one agent): the OpenAI
// agent's speed scale moved to « rapide » ON SCREEN (unsaved) → the played
// warm sample's playbackRate = the server rule's value (≠ 1, printed) and
// preservesPitch true; the Grok agent (saved at « rapide », no scale on
// screen) → 1. Presence: the rate forced to 1 in-page on the OpenAI agent →
// RED.
import { readFileSync } from "node:fs";
import path from "node:path";

import type { Page } from "playwright-core";
import { applyTenantVoiceEdit, toVoiceV1, voiceV1ToV2 } from "tamara-voice";

import { receptionistListenRate } from "../../../lib/voice/choice-load";
import { engineVoices } from "../../../lib/voice/catalogue";
import { RECOMMENDED_VOICE_IDS } from "../../../lib/voice/public";
import { VOICE_SAMPLE_VERSION } from "../../../lib/voice/samples";
import { currentInboundVoice } from "../../../lib/voice/store";
import { LISTEN_STYLE } from "../../../lib/voice/connector-voice-samples";
import { DEFAULT_VOICE, parseVoice } from "../../../lib/voice/contract";
import { servedCallSpeedOpenai } from "../../../lib/voice/engine";
import { previewPlaybackRate } from "../../../lib/voice/preview-rate";
import { sampleRendering } from "../../../lib/voice/samples-store";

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
  VOX,
  VOX_LISTEN_AGENT,
  voxSignIn,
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

/** The server helper's rate for the seeded OpenAI account (seed.sql browser-29: legacy columns, pace fast, a tenant). */
function expectedOpenaiRate(): number {
  const row = { userId: "browser-29", voice: "marin", model: "gpt-realtime-2", speed: 1, realtimeProvider: null, voiceProfile: { pace: "fast" }, noiseReductionLevel: 8, primaryLanguage: "fr", voiceConfig: null };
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
  const listen = page.getByRole("button", { name: L.VB.listen, exact: true });
  await until(`« ${L.VB.listen} » on the voice tile (account ${n}; a planted sample)`, listen.first().waitFor());
  await listen.first().click();
  const first = (await waitUntil(`a played element after « ${L.VB.listen} » (account ${n})`, async () => {
    const p = await played(page);
    return p.count >= 1 ? p : null;
  })) as Played;
  let forced: Played | undefined;
  if (opts.presence) {
    // Presence: the same click with the rate forced to 1 in-page (as if the brick never set it).
    const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const toggle = page.getByRole("button", { name: new RegExp(`^(${esc(L.VB.listen)}|${esc(L.VB.stop)})$`) }).first();
    if ((await toggle.getAttribute("aria-pressed")) === "true") {
      await toggle.click();
      await waitUntil("« Écouter » back to not playing", async () => (await toggle.getAttribute("aria-pressed")) === "false");
    }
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

    await voxListenRateCheck();
  } finally {
    removeSamples(planted);
  }
}

// ── VOX « Voix et style »: « Écouter » at the vox call's tempo ────────────

/** The two seeded vox agents' stored voices (seed.sql), read back from the seed file. */
function seededVoxVoices(): unknown[] {
  const seed = readFileSync(path.join(__dirname, "fixtures", "seed.sql"), "utf8");
  const out = [...seed.matchAll(/'0{8}-0{4}-4000-8000-0000000b003\d', 'browser-\d+@example\.com',\s*'(\{[^']*\})'/g)].map((m) => JSON.parse(m[1]) as unknown);
  assert.equal(out.length, 2, "seed.sql: the two vox agents' voices");
  return out;
}

/**
 * The server's rate for the OpenAI vox agent moved to « rapide » (stop 4) on
 * screen: lib/voice/connector-voice-view.ts connectorListenRate's pieces, on
 * the seeded voice: the save's own edit (applyTenantVoiceEdit), the call's
 * OpenAI speed (servedCallSpeedOpenai with the stored v2, as the inbound
 * route), ÷ the warm sample's rendered speed, through previewPlaybackRate.
 */
function expectedVoxRate(seeded: unknown): number {
  const edited = applyTenantVoiceEdit(seeded, { language: { preferred: "fr" }, style: { speed: 4 } }, { visibleControls: ["speed"] });
  assert.ok(edited.ok, "the seeded vox voice takes « rapide »");
  const v1 = parseVoice(toVoiceV1(edited.value));
  assert.ok(v1.ok, "the edited voice reads as v1");
  const callSpeed = servedCallSpeedOpenai({ ...v1.value, engine: "openai" }, edited.value);
  const sampleSpeed = sampleRendering({ voiceId: v1.value.voiceId, style: LISTEN_STYLE, language: "fr" }).speed ?? 1;
  return previewPlaybackRate({ engine: "openai", callSpeed, sampleSpeed });
}

/**
 * Signs a vox account in, ONE load of its agent page, optionally moves the
 * speed scale to « rapide » (unsaved), a real click on the first « Écouter »
 * of « Voix et style »: what played. `presence`: stop, force the rate to 1
 * in-page, play again.
 */
async function voxListenOnce(n: number, opts: { rapide: boolean; presence?: boolean }): Promise<{ first: Played; forced?: Played; scale: boolean }> {
  const { context, page } = await newSession("fr", 1280);
  await context.addInitScript(PLAY_HOOK);
  await voxSignIn(page, "fr", n);
  await page.goto(`${VOX()}/fr/compte/agents/${VOX_LISTEN_AGENT[n]}`);
  const block = page.locator("[data-voice-style]");
  const listen = block.locator("button[data-listen]").first();
  await until(`« Écouter » in « Voix et style » (vox account ${n}; a planted sample)`, listen.waitFor());
  const speed = block.locator('[data-scale$="-speed"]');
  const scale = (await speed.count()) > 0;
  if (opts.rapide) {
    assert.ok(scale, `vox account ${n}: the speed scale shows (an OpenAI-served agent)`);
    await speed.locator('label[data-stop="4"]').click();
    await waitUntil("« rapide » checked on screen", async () => speed.locator('input[value="4"]').isChecked());
    await until("« Modifications non enregistrées » (the choice is unsaved)", block.locator("[data-unsaved]").waitFor());
  }
  await listen.click();
  const first = (await waitUntil(`a played element after « Écouter » (vox account ${n})`, async () => {
    const p = await played(page);
    return p.count >= 1 ? p : null;
  })) as Played;
  let forced: Played | undefined;
  if (opts.presence) {
    if ((await listen.getAttribute("aria-pressed")) === "true") {
      await listen.click();
      await waitUntil("« Écouter » back to not playing", async () => (await listen.getAttribute("aria-pressed")) === "false");
    }
    await page.evaluate(() => void ((window as unknown as { __forceRate1?: boolean }).__forceRate1 = true));
    await listen.click();
    forced = (await waitUntil("the forced replay", async () => {
      const p = await played(page);
      return p.count >= first.count + 1 ? p : null;
    })) as Played;
  }
  await context.close();
  return { first, forced, scale };
}

async function voxListenRateCheck(): Promise<void> {
  const [openaiAccount, grokAccount] = ACCOUNTS["vox-listen-rate"];
  const [openaiVoice, grokVoice] = seededVoxVoices();
  // The seeds are tamara-voice's own default voice (+ « rapide » saved on the Grok one), never hand-made.
  const base = voiceV1ToV2(DEFAULT_VOICE as Parameters<typeof voiceV1ToV2>[0]);
  assert.deepEqual(openaiVoice, base, "seed.sql: the OpenAI vox agent's voice = the default v2 voice");
  const rapide = applyTenantVoiceEdit(base, { style: { speed: 4 } }, { visibleControls: ["speed"] });
  assert.ok(rapide.ok);
  assert.deepEqual(grokVoice, rapide.value, "seed.sql: the Grok vox agent's voice = the default saved at « rapide »");
  const expected = expectedVoxRate(openaiVoice);
  assert.notEqual(expected, 1, "« rapide » on an OpenAI-served vox agent must give a rate ≠ 1 (else the check proves nothing)");

  const openai = await voxListenOnce(openaiAccount, { rapide: true, presence: true });
  const problem = rateProblem(openai.first, expected);
  assert.equal(problem, null, `vox, OpenAI agent at « rapide » (unsaved): ${problem}`);
  ok(`vox « Écouter », OpenAI agent at « rapide » (unsaved): playbackRate ${openai.first.rate} (helper ${expected}), preservesPitch ${openai.first.pitch}`);
  const forced = rateProblem(openai.forced!, expected);
  assert.notEqual(forced, null, "presence: the vox rate forced to 1 in-page must be RED");
  ok(`presence: the vox rate forced to 1 in-page → RED (${forced})`);

  const grok = await voxListenOnce(grokAccount, { rapide: false });
  assert.equal(grok.scale, false, "vox, Grok agent: no speed scale on screen");
  const g = rateProblem(grok.first, 1);
  assert.equal(g, null, `vox, Grok agent saved at « rapide »: ${g}`);
  ok(`vox « Écouter », Grok agent saved at « rapide »: playbackRate ${grok.first.rate} (expected 1), preservesPitch ${grok.first.pitch}`);
}

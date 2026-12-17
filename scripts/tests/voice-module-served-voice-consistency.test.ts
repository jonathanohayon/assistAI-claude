// THE SERVED VOICE, NAMED ONCE AND THE SAME EVERYWHERE (VP 17/12: « an assertion that only runs in captures mode is
// a photograph, not a guard »): suite 91's q2-grok capture as a UNIT in the default `npm test` path, no browser, no DB.
// A RECEPTION account whose engine is Grok (realtime_provider xai), then Gemini, and whose STORED voice is « liat »
// (OpenAI's voice-101, column voice = 'marin', voice_config NULL), through the REAL functions, in the page's order:
//   1. the server: the stored voice (lib/voice/store.ts currentInboundVoice over the row), the receptionist's served
//      (voice, engine) (lib/voice/choice-load.ts receptionistChoiceVoice, the call-path decision absent = the
//      account's engine), the tenant choice on that engine (lib/voice/choice.ts tenantVoiceChoice: what voiceChoiceOn
//      returns, minus the DB sample lookup), the served voiceConfig by slug (voiceForViewer → browserVoice);
//   2. the client: the form's value (voice-ui.ts hydrateVoice), the module's props (reception.ts receptionModuleProps:
//      the cards + receptionDraft, whose voiceId falls back to choice.current through selectedChoice);
//   3. the CHECKED card = the card whose id is draft.voiceId (VoiceCards: selected = value.voiceId);
//   4. the summary STRING (reception.ts receptionSummaryText → components/voice-module/summary.ts) that config-form
//      hands to BOTH the tile subtitle (`summary`) and the hero line (`voiceLabel`) — asserted on its source too.
// ASSERTED: checked card's name === the subtitle's voice part === the hero's voice part; it is the served engine's
// voice (the catalogue's display name of catalogueIdFor(engine, effectiveEngineVoiceName(stored, engine)), and that
// mapping is asserted: Grok « eve », Gemini « Sulafat » for marin); « Liat » in NONE of them.
// PRESENCE: a planted subtitle that reads the STORED name (the summary without the served choice) → RED; a planted
// draft that does not fall back to choice.current (voiceId = the stored slug) → RED (no card checked).
// Mock account values only. Run with:  npx tsx scripts/tests/voice-module-served-voice-consistency.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { hydrateVoice, type ServedVoice } from "../../components/bricks/voice/voice-ui";
import { receptionModuleProps, receptionSummaryText } from "../../components/voice-module-adapters/reception";
import type { VoiceModuleDraft, VoiceOption } from "../../components/voice-module/types";
import { effectiveRealtimeProvider, type RealtimeProvider } from "../../lib/realtime-provider";
import { catalogueIdFor } from "../../lib/voice/catalogue";
import { effectiveEngineVoiceName, tenantVoiceChoice } from "../../lib/voice/choice";
import { receptionistChoiceVoice } from "../../lib/voice/choice-load";
import { currentInboundVoice, voiceForViewer } from "../../lib/voice/store";
import { voiceName } from "../../lib/voice/voice-label";
import { browserVoice } from "../../lib/voice/voice-slugs";

const ROOT = new URL("../../", import.meta.url).pathname;

type Screen = { card: string | null; subtitle: string; hero: string };

/** null = consistent; else why not (the sensor every case and every plant goes through). */
function problem(s: Screen, served: string): string | null {
  if (!s.card) return "no card is checked";
  const sub = s.subtitle.split(" · ")[0];
  const hero = s.hero.split(" · ")[0];
  if (s.card !== sub || s.card !== hero) return `the three differ: card « ${s.card} », subtitle « ${s.subtitle} », hero « ${s.hero} »`;
  if (s.card !== served) return `the checked card « ${s.card} » is not the served voice « ${served} »`;
  const liat = [s.card, s.subtitle, s.hero].filter((x) => /\bLiat\b/.test(x));
  if (liat.length) return `« Liat » shows: ${liat.join(" | ")}`;
  return null;
}

const checked = (voices: readonly VoiceOption[], draft: VoiceModuleDraft) => voices.find((v) => v.id === draft.voiceId)?.name ?? null;

async function main() {
  console.log("served voice × reception: the checked card, the tile subtitle and the hero name the same served voice");

  // The subtitle and the hero read the SAME string in config-form (so one computed value stands for both below).
  const form = readFileSync(join(ROOT, "app/[locale]/dashboard/config-form.tsx"), "utf8");
  assert.match(form, /const voiceSummary = receptionSummaryText\(/, "config-form computes the summary with receptionSummaryText");
  assert.match(form, /summary: voiceSummary/, "the tile subtitle reads it");
  assert.match(form, /voiceLabel=\{voiceSummary\}/, "the hero line reads it");

  // The worker map's served names for the stored « marin » (lib/voice/choice.ts WORKER_MAP, asserted, not assumed).
  const EXPECT_ENGINE_NAME: Record<"xai" | "gemini", string> = { xai: "eve", gemini: "Sulafat" };

  for (const provider of ["xai", "gemini"] as const) {
    // 1. The server, over the account row (stored voice « liat » = OpenAI's marin = voice-101).
    const row = { voice: "marin", model: null, speed: null, realtimeProvider: provider, voiceProfile: null, noiseReductionLevel: null };
    const stored = currentInboundVoice(null, row);
    assert.equal(stored.voiceId, "marin", `${provider}: the stored voice is marin (« liat »)`);
    const accountEngine: RealtimeProvider = effectiveRealtimeProvider(row.realtimeProvider);
    assert.equal(accountEngine, provider);
    const { voice, engine } = receptionistChoiceVoice(stored, accountEngine, null);
    const choice = tenantVoiceChoice(voice, engine);
    const engineName = effectiveEngineVoiceName(voice, engine);
    assert.equal(engineName, EXPECT_ENGINE_NAME[provider], `${provider}: the worker map serves « ${EXPECT_ENGINE_NAME[provider]} » for marin`);
    const servedId = catalogueIdFor(engine, engineName);
    assert.ok(servedId && choice.current === servedId, `${provider}: choice.current is the served voice's id (${choice.current} vs ${servedId})`);
    const served = voiceName(servedId);
    assert.ok(served && served !== "Liat", `${provider}: the served voice has its own display name (« ${served} »)`);
    assert.equal(voiceName("voice-101"), "Liat", "the stored voice-101 is « Liat » (the name that must not show)");

    // 2. The client: the served voiceConfig (tenant view, by slug) → the form's value → the module's props.
    const value = hydrateVoice(browserVoice(voiceForViewer(stored, false)) as unknown as ServedVoice);
    assert.equal(value.voiceId, "liat", `${provider}: the form holds the STORED slug « liat »`);
    const input = { value, isAdmin: false, developerMode: false, showPace: true, choice };
    const props = receptionModuleProps(input);

    // 3 + 4. The checked card; the summary (subtitle = hero).
    const summary = receptionSummaryText("fr", { value, isAdmin: false, choice });
    const screen: Screen = { card: checked(props.voices, props.value), subtitle: summary, hero: summary };
    assert.equal(problem(screen, served!), null, `${provider}: ${problem(screen, served!)}`);
    console.log(`  ✓ ${provider}: stored « Liat » → served « ${served} » (${engineName}); checked card « ${screen.card} », subtitle = hero « ${summary} »`);

    // PRESENCE 1: a subtitle that reads the STORED name (the summary without the served choice) → RED.
    const storedSummary = receptionSummaryText("fr", { value, isAdmin: false, choice: null });
    const p1 = problem({ ...screen, subtitle: storedSummary, hero: storedSummary }, served!);
    assert.ok(p1, `${provider}: presence: a subtitle reading the stored name (« ${storedSummary} ») must be RED`);
    // PRESENCE 2: a draft that does not fall back to choice.current (voiceId = the stored slug) → no card checked.
    const p2 = problem({ ...screen, card: checked(props.voices, { ...props.value, voiceId: value.voiceId }) }, served!);
    assert.equal(p2, "no card is checked", `${provider}: presence: a draft without the choice.current fallback must be RED (no card checked), got ${p2}`);
    console.log(`  ✓ ${provider}: presence — stored-name subtitle → RED (${p1}); no fallback → RED (${p2})`);
  }
  console.log("\nvoice-module-served-voice-consistency: all passed");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof assert.AssertionError ? e.message : e);
    process.exit(1);
  },
);

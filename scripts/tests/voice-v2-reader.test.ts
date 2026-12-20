// The web reads a v2 voice and applies its style and language (lib/voice/read.ts,
// lib/voice/engine.ts toEngineSettings). Behavioural, mock data only, no DB.
//   1. every v1 voice: byte-identical to the v1 reference below (voice v2:
//      the pace STOP served as is, the base speed, the preset's openai text);
//   2. VP's rule on the RESOLVED payload: a setting changes on a call only when
//      its own control was edited (the 12 stop sentences, presetSpeed /
//      presetTone, one speed form only);
//   3. language: ONE language per call = effectiveLanguage (the connector
//      agent's stored preferred when a start language, else the account's
//      primaryLanguage, else "fr"), named by the directive, the served
//      primaryLanguage (the worker's lock line) and the v2 sentence alike
//      (agent preferred × account primaryLanguage × languageLock × spoken
//      languages × engine); no v1 voice ever has an agent language;
//   4. fail soft: unreadable / version 3 / a throw → today's v1 + ONE event;
//   5. every v1 write path over a stored v2 voice: kept or refused, never downgraded.
// Run with:  npx tsx scripts/tests/voice-v2-reader.test.ts

import assert from "node:assert/strict";

import {
  CALL_LANGUAGES,
  DEFAULT_VOICE_V2,
  parseVoiceV2,
  STYLE_SETTINGS,
  STYLE_STOPS,
  toVoiceV1,
  voiceV1ToV2,
  type VoiceV2,
} from "tamara-voice";
import {
  ADMIN_STYLE_MAX,
  callStyle,
  LANGUAGE_NAMES,
  mapGemini,
  mapOpenAI,
  profileInstructions,
  resolveVoiceProfile,
  SPEAKING_STYLE_MAX,
  STYLE_SENTENCES,
} from "tamara-voice/engine";

import { connectorServing, type ConnectorRouteRow } from "../../lib/connectors/route";
import { connectorVoicesAfterEngineSwitch } from "../../lib/connectors/voice-engine-switch";
import { connectorVoiceToStore, CONNECTOR_KEEP_STORED_VOICE } from "../../lib/connectors/write";
import { inboundTodayVoice } from "../../lib/voice/inbound-call-voice";
import { callSpokenLanguages, inboundLanguageDirective } from "../../lib/persona/languages";
import type { RealtimeProvider } from "../../lib/realtime-provider";
import { DEFAULT_VOICE, parseVoice, VOICE_STYLE_PRESETS, VOICE_STYLES, type Voice } from "../../lib/voice/contract";
import {
  effectiveCallLanguage,
  languageSentenceForCall,
  withCallLanguageHint,
  servedStyleLine,
  toEngineSettings,
  type EngineContext,
  type EngineSettings,
} from "../../lib/voice/engine";
import { SPEED_STOP_TO_PACE, STYLE_PRESET_STOPS } from "tamara-voice";
import {
  readStoredVoice,
  setVoiceContractFallbackSink,
  voiceModule,
  type VoiceContractFallback,
} from "../../lib/voice/read";
import {
  inboundLegacyVoiceUpdates,
  inboundVoiceConfigUpdates,
  outboundLegacyVoiceFields,
  outboundVoiceConfigUpdates,
} from "../../lib/voice/route-writes";
import { DEFAULT_VOICE_PROFILE, PACES } from "../../lib/voice-profile";
import { languageStatements } from "./fixtures/call-language-statements";

// ── The event sink: every fallback recorded here (no DB) ────────────────
const events: VoiceContractFallback[] = [];
setVoiceContractFallbackSink((e) => events.push(e));
const take = () => events.splice(0, events.length);

// ── The v1 reference (voice v2 serving, written out independently) ─────
// The pace stop is served as is (5 values, no end-pace fold); the speed is the
// base speed (the legacy custom speed, else 1); a style preset's text is its
// openai column on every engine, and its speed its stop when the voice's pace
// is "normal" (a kept custom speed stays the base speed).
function mainToEngineSettings(v: Voice, ctx: { defaultModel: string; applyStyle?: boolean }): EngineSettings {
  const a = v.advanced;
  const provider: RealtimeProvider = v.engine === "auto" || v.engine === "openai_live" ? "openai" : v.engine;
  const applyStyle = ctx.applyStyle !== false;
  const preset = applyStyle ? VOICE_STYLE_PRESETS[v.style].openai : VOICE_STYLE_PRESETS.warm.openai;
  const speakingStyle = preset.instruction
    ? [preset.instruction, a.speakingStyle.trim()].filter(Boolean).join(" ")
    : a.speakingStyle;
  const pace = applyStyle && v.pace === "normal" ? SPEED_STOP_TO_PACE[STYLE_PRESET_STOPS[v.style].speed] : v.pace;
  return {
    realtimeProvider: provider,
    model: a.model ?? ctx.defaultModel,
    voice: v.voiceId,
    speed: a.speed ?? 1,
    noiseReductionLevel: v.noiseReduction,
    voiceProfile: {
      ...DEFAULT_VOICE_PROFILE,
      turnSensitivity: v.patience,
      bargeIn: v.bargeIn,
      keyTerms: v.keyTerms,
      languageHint: a.languageHint,
      voiceOverrides: a.voiceOverrides,
      minInterruptionMs: a.minInterruptionMs,
      idleHangupSec: a.idleHangupSec,
      maxDurationMin: a.maxDurationMin,
      pace,
      pronunciations: v.pronunciations,
      fillers: a.fillers,
      speakingStyle,
      languageLock: v.languageLock,
      openaiTurnMode: a.openaiTurnMode,
      openaiEagerness: a.openaiEagerness,
      openaiNoiseReduction: a.openaiNoiseReduction,
      openaiReasoning: a.openaiReasoning,
      grokReasoning: a.grokReasoning,
    },
  };
}

const ENGINES = ["auto", "openai", "gemini", "xai"] as const;
const PROVIDERS = ["openai", "gemini", "xai"] as const;
const MODEL = "gpt-realtime-2";
const J = (x: unknown) => JSON.stringify(x);
const CALL_LANGS = [{ primary: "fr", spoken: [] }, { primary: "he", spoken: ["he", "en"] }];

// ── 1. Every v1 voice: byte-identical ──────────────────────────────────
let v1Cases = 0;
for (const style of VOICE_STYLES)
  for (const pace of PACES)
    for (const engine of ENGINES)
      for (const speakingStyle of ["", "  ", "Brief, mock salon tone."])
        for (const speed of [null, 1.13])
          for (const languageLock of [false, true]) {
            const v: Voice = { ...DEFAULT_VOICE, style, pace, engine, languageLock, advanced: { ...DEFAULT_VOICE.advanced, speakingStyle, speed } };
            // The reader: a v1 row gives today's parseVoice value, byte for byte.
            const read = readStoredVoice(v, "test");
            const today = parseVoice(v);
            assert.ok(today.ok);
            assert.equal(J(read.v1), J(today.value), "reader v1 view = today's parseVoice");
            assert.equal(read.version, 1);
            assert.equal(J(read.v2), J(voiceV1ToV2(v)));
            // No v1 voice carries an agent language: the account's language, today's.
            for (const p of ["fr", "he", "en", null]) {
              assert.deepEqual(effectiveCallLanguage(read.v2, p), { language: p ?? "fr", fromAgent: false }, "v1: the account's language");
            }
            for (const applyStyle of [undefined, true, false]) {
              const ref = J(mainToEngineSettings(v, { defaultModel: MODEL, applyStyle }));
              assert.equal(J(toEngineSettings(v, { defaultModel: MODEL, applyStyle })), ref, "no stored voice = main");
              for (const callLanguage of [undefined, ...CALL_LANGS]) {
                const ctx: EngineContext = { defaultModel: MODEL, applyStyle, stored: read.v2, callLanguage };
                assert.equal(J(toEngineSettings(v, ctx)), ref, `v1 ${style}/${pace}/${engine}/${applyStyle}/${J(speakingStyle)}/${speed}`);
                v1Cases++;
              }
            }
          }
assert.deepEqual(take(), [], "no event for any v1 voice");
console.log(`ok: 1. ${v1Cases} v1 shapes byte-identical to main (reader + applier)`);

// ── helpers: a stored v2 voice → the RESOLVED payload of a connector call ─
const v2 = (o: Partial<VoiceV2>): VoiceV2 => {
  const r = parseVoiceV2({ ...DEFAULT_VOICE_V2, ...o });
  assert.ok(r.ok, r.ok ? "" : r.error);
  return r.value;
};
const CONFIG = { voice: "marin", model: MODEL, speed: 1, realtimeProvider: null, voiceProfile: null, noiseReductionLevel: 8, primaryLanguage: "fr" };
const row = (voiceConfig: unknown): ConnectorRouteRow =>
  ({ id: "c1", url: "https://agent.example.com/hook", mode: "voice", secret: null, voiceConfig, enabled: true, phoneNumberId: "p1" }) as ConnectorRouteRow;

/** inbound.ts's steps for a connector call: connectorServing → inboundTodayVoice → toEngineSettings. */
function resolved(stored: unknown, callLanguage: EngineContext["callLanguage"] = { primary: "fr", spoken: [] }, config = CONFIG) {
  const serving = connectorServing(row(stored));
  const voice = inboundTodayVoice(config, serving.voice);
  return toEngineSettings(voice, { defaultModel: MODEL, stored: serving.voiceV2 ?? null, callLanguage });
}
/** The worker's prompt lines built from the served profile (tamara-voice profileInstructions, what the worker runs). */
const workerLines = (e: EngineSettings, primaryLanguage: string | null = "fr") =>
  profileInstructions(resolveVoiceProfile(e.voiceProfile), e.realtimeProvider, { model: MODEL, speed: e.speed, primaryLanguage, webhookMode: false });

const ALL_SENTENCES = STYLE_SETTINGS.flatMap((s) => [0, 1, 3, 4].map((stop) => ({ setting: s, stop, text: STYLE_SENTENCES[s][stop as 0 | 1 | 3 | 4] })));
assert.equal(ALL_SENTENCES.length, 12);
const PACE_FORMS = ["- Speak slowly and clearly.", "- Speak at a brisk, efficient pace."];
const SPEED_SENTENCES = ALL_SENTENCES.filter((s) => s.setting === "speed").map((s) => s.text);
function oneSpeedForm(e: EngineSettings, label: string) {
  const prompt = workerLines(e);
  const pace = PACE_FORMS.some((p) => prompt.includes(p));
  const sentence = SPEED_SENTENCES.some((s) => prompt.includes(s));
  assert.ok(!(pace && sentence), `${label}: never pace words AND a speed sentence`);
}

// ── 2. VP's rule: each sentence exactly when its own stop is stored ─────
let rule = 0;
for (const engine of PROVIDERS) {
  // Every single stop, and every (speed, warmth, emotion) combination.
  for (const sp of [undefined, ...STYLE_STOPS])
    for (const wa of [undefined, ...STYLE_STOPS])
      for (const em of [undefined, ...STYLE_STOPS]) {
        const style = Object.fromEntries(Object.entries({ speed: sp, warmth: wa, emotion: em }).filter(([, x]) => x !== undefined));
        const stored = v2({ engine, style });
        const e = resolved(stored);
        const label = `${engine} ${J(style)}`;
        for (const s of ALL_SENTENCES) {
          const storedStop = stored.style?.[s.setting] === s.stop;
          // v0.6.0: the speed is never in the text (it travels as the pace stop).
          const expected = storedStop && s.setting !== "speed";
          assert.equal(e.voiceProfile.speakingStyle.includes(s.text), expected, `${label}: "${s.text}"`);
        }
        const speedStop = stored.style?.speed;
        // v0.6.0: the base speed on every engine; the slider's stop served as the pace.
        assert.equal(e.speed, 1, `${label}: speed`);
        assert.equal(e.voiceProfile.pace, SPEED_STOP_TO_PACE[speedStop ?? 2], `${label}: served pace = the slider's stop`);
        assert.equal(e.voiceProfile.pace, callStyle(stored, engine).pace, `${label}: callStyle's pace`);
        // Byte-equal to the module's own callStyle (sentences verbatim, never re-typed).
        assert.equal(e.voiceProfile.speakingStyle, callStyle(stored, engine).instruction, `${label}: callStyle's text`);
        oneSpeedForm(e, label);
        rule++;
      }
  // A v2 voice with nothing set = today's default voice, byte for byte.
  assert.equal(J(resolved(v2({ engine }))), J(mainToEngineSettings(inboundTodayVoice(CONFIG, toVoiceV1(v2({ engine }))), { defaultModel: MODEL })), `${engine}: empty v2 = today`);
}
// presetSpeed / presetTone (kept markers) and a kept v1 pace.
for (const engine of PROVIDERS) {
  for (const presetSpeed of ["dynamic", "calm"] as const) {
    const stored = v2({ engine, presetSpeed, style: { warmth: 3, emotion: 1 } });
    const e = resolved(stored);
    const cs = callStyle(stored, engine);
    assert.equal(e.voiceProfile.speakingStyle, cs.instruction, `${engine} presetSpeed ${presetSpeed}: text`);
    // v0.6.0: a kept preset speed is its stop (dynamic fast, calm slow), the base speed, no speed words.
    assert.equal(e.speed, 1, `${engine} presetSpeed ${presetSpeed}: the base speed`);
    assert.equal(cs.speedFactor, 1, `${engine} presetSpeed ${presetSpeed}: no factor`);
    assert.equal(e.voiceProfile.pace, presetSpeed === "dynamic" ? "fast" : "slow", `${engine} presetSpeed ${presetSpeed}: its stop`);
    for (const words of ["Speak at a brisk pace.", "Speak slowly."]) assert.ok(!e.voiceProfile.speakingStyle.includes(words), `${engine} presetSpeed ${presetSpeed}: no speed words`);
    oneSpeedForm(e, `presetSpeed ${presetSpeed}`);
  }
  for (const presetTone of ["professional", "dynamic", "calm"] as const) {
    const stored = v2({ engine, presetTone, style: { speed: 3 } });
    const e = resolved(stored);
    assert.equal(e.voiceProfile.speakingStyle, callStyle(stored, engine).instruction, `${engine} presetTone ${presetTone}`);
    assert.ok(e.voiceProfile.speakingStyle.includes(VOICE_STYLE_PRESETS[presetTone].openai.instruction), `${engine} presetTone ${presetTone}: the tone words`);
    for (const w of ["warmth", "emotion"] as const) for (const st of [0, 1, 3, 4] as const) assert.ok(!e.voiceProfile.speakingStyle.includes(STYLE_SENTENCES[w][st]));
    oneSpeedForm(e, `presetTone ${presetTone}`);
  }
  // A kept v1 pace: the stop served as is (no fold, no pace words), plus the warmth sentence.
  for (const pace of ["very_slow", "slow", "fast", "very_fast"] as const) {
    const stored = v2({ engine, pace, style: { warmth: 4 } });
    const e = resolved(stored);
    const today = mainToEngineSettings(inboundTodayVoice(CONFIG, toVoiceV1(stored)), { defaultModel: MODEL });
    assert.equal(e.speed, today.speed, `${engine} kept ${pace}: the base speed`);
    assert.equal(e.voiceProfile.pace, pace, `${engine} kept ${pace}: the stop served`);
    assert.equal(e.voiceProfile.pace, today.voiceProfile.pace, `${engine} kept ${pace}: = the v1 reference`);
    assert.equal(e.voiceProfile.speakingStyle, STYLE_SENTENCES.warmth[4], `${engine} kept ${pace}`);
    oneSpeedForm(e, `kept ${pace}`);
  }
  // The ADMIN's own speakingStyle stays last.
  const withAdmin = resolved(v2({ engine, style: { warmth: 0 }, advanced: { ...DEFAULT_VOICE_V2.advanced, speakingStyle: "Mock admin text." } }));
  assert.equal(withAdmin.voiceProfile.speakingStyle, `${STYLE_SENTENCES.warmth[0]} Mock admin text.`);
}
assert.deepEqual(take(), [], "no event for readable v2 voices");
console.log(`ok: 2. ${rule} stop combinations × engines: each of the 12 sentences exactly when its stop is stored; presetSpeed / presetTone / kept pace; one speed form`);

// ── 2b. The ADMIN's own text capped at 300 characters; module sentences never cut ─
{
  const admin400 = Array.from({ length: 40 }, (_, i) => `Mock${String(i).padStart(2, "0")} ok.`).join("").padEnd(400, "x");
  assert.equal(admin400.length, 400);
  const maxima: Array<[string, Partial<VoiceV2>]> = [
    ["three ends (slow)", { style: { speed: 0, warmth: 4, emotion: 4 } }],
    ["three ends (fast)", { style: { speed: 4, warmth: 0, emotion: 0 } }],
    ["presetSpeed + tone ends", { presetSpeed: "calm", style: { warmth: 4, emotion: 4 } }],
    ["presetTone + speed end", { presetTone: "dynamic", style: { speed: 0 } }],
  ];
  let capped = 0;
  for (const engine of PROVIDERS)
    for (const [label, o] of maxima) {
      const stored = v2({ engine, language: { preferred: "fr" }, ...o });
      const cs = callStyle(stored, engine);
      const lang = languageSentenceForCall(stored, { primary: "fr", spoken: [] });
      assert.ok(cs.instruction, `${engine} ${label}: module text present`);
      // v0.6.0: the language rule lives in the prompt's language block, never in the style line.
      assert.equal(lang, "", `${engine} ${label}: no language sentence in the style line`);
      const line = servedStyleLine(cs.instruction, lang, admin400);
      assert.equal(line, `${cs.instruction} ${admin400.slice(0, ADMIN_STYLE_MAX)}`, `${engine} ${label}: every module sentence whole, the admin part = its first 300 characters`);
      for (const s of ALL_SENTENCES) if (cs.instruction.includes(s.text)) assert.ok(line.includes(s.text));
      // End to end at the stored maximum (the contract keeps 300 characters of admin text): nothing cut.
      const admin300 = admin400.slice(0, 300);
      const full = v2({ engine, language: { preferred: "fr" }, ...o, advanced: { ...DEFAULT_VOICE_V2.advanced, speakingStyle: admin300 } });
      const e = resolved(full);
      assert.equal(e.voiceProfile.speakingStyle, `${cs.instruction} ${admin300}`, `${engine} ${label}: served whole`);
      capped++;
    }
  // No module text: the admin's text verbatim, as today (v1 byte-identical).
  assert.equal(servedStyleLine("", "", "  Mock admin.  "), "  Mock admin.  ");
  // One source: the web's cap IS the module's ADMIN_STYLE_MAX (a 1-char-longer text is cut to it).
  assert.equal(ADMIN_STYLE_MAX, 300);
  assert.equal(servedStyleLine("x", "", "a".repeat(ADMIN_STYLE_MAX + 1)), `x ${"a".repeat(ADMIN_STYLE_MAX)}`, "the web's admin cap === ADMIN_STYLE_MAX");
  // The served line never exceeds what the worker keeps (SPEAKING_STYLE_MAX): every stored
  // shape at its maximum (end stops, presetSpeed / presetTone, a kept v1 pace and its fold
  // words, a language), with a 400-char admin text through servedStyleLine and the
  // stored maximum (300) end to end; the worker then keeps the whole line.
  let longestServed = 0;
  const ends = [0, 4] as const;
  for (const engine of PROVIDERS) {
    const shapes: Array<Partial<VoiceV2>> = [];
    for (const sp of [undefined, ...ends]) for (const wa of [undefined, ...ends]) for (const em of [undefined, ...ends]) {
      const style = Object.fromEntries(Object.entries({ speed: sp, warmth: wa, emotion: em }).filter(([, x]) => x !== undefined));
      shapes.push({ style });
      if (sp === undefined) {
        for (const pace of ["very_slow", "very_fast", "slow", "fast"] as const) {
          shapes.push({ style, pace });
          for (const presetSpeed of ["dynamic", "calm"] as const) shapes.push({ style, pace, presetSpeed });
        }
        for (const presetSpeed of ["dynamic", "calm"] as const) shapes.push({ style, presetSpeed });
      }
      if (wa === undefined && em === undefined) for (const presetTone of ["professional", "dynamic", "calm"] as const) shapes.push({ style, presetTone });
    }
    for (const sampleStyle of VOICE_STYLES) for (const pace of [undefined, "very_slow", "very_fast"] as const) shapes.push({ sampleStyle, ...(pace ? { pace } : {}) });
    for (const o of shapes) {
      const r = parseVoiceV2({ ...DEFAULT_VOICE_V2, engine, language: { preferred: "fr" }, ...o, advanced: { ...DEFAULT_VOICE_V2.advanced, speakingStyle: admin400.slice(0, 300) } });
      if (!r.ok) continue; // a shape the contract refuses is never stored
      const e = resolved(r.value);
      longestServed = Math.max(longestServed, e.voiceProfile.speakingStyle.length);
      assert.ok(e.voiceProfile.speakingStyle.length <= SPEAKING_STYLE_MAX, `${engine} ${J(o)}: ${e.voiceProfile.speakingStyle.length} > SPEAKING_STYLE_MAX ${SPEAKING_STYLE_MAX}`);
      assert.equal(resolveVoiceProfile(e.voiceProfile).speakingStyle, e.voiceProfile.speakingStyle.trim(), `${engine} ${J(o)}: the worker keeps the whole line`);
    }
  }
  console.log(`ok: 2b. ${capped} maxima: module sentences whole, the ADMIN's own text capped at ADMIN_STYLE_MAX (${ADMIN_STYLE_MAX}); longest served line ${longestServed} <= SPEAKING_STYLE_MAX (${SPEAKING_STYLE_MAX})`);
}

// ── 3. Language: ONE language per call, the effective one ──────────────
// effectiveLanguage = the agent's stored preferred (a CALL_START_LANGUAGES
// value) ?? the account's primaryLanguage ?? "fr". inbound.ts serves it as the
// call's primaryLanguage (the instructions' directive, lib/persona/languages.ts
// inboundLanguageDirective; the worker's primaryLanguage, read by its lock
// line "- Always answer in <L>", L = languageHint or primaryLanguage) and
// passes it to the v2 sentence. An agent without a preferred, or with one
// outside the start set (es / ar / ru) → the account's language, the payload
// exactly #582's. The admin languageHint (the worker's transcription
// language, Gemini's language and the lock line read it before
// primaryLanguage) is ignored when the agent's language wins
// (withCallLanguageHint); elsewhere it decides exactly as today.
const START = ["fr", "he", "en"];
const HINTS = ["auto", "fr", "he", "en"] as const;

/** inbound.ts's steps for a connector call (connectorServing → effectiveCallLanguage → the directive + toEngineSettings + the served primaryLanguage). */
function resolvedCall(stored: unknown, accountPrimary: string | null, personaList: string[]) {
  const config = { ...CONFIG, primaryLanguage: accountPrimary as string };
  const serving = connectorServing(row(stored));
  const call = effectiveCallLanguage(serving.voice ? serving.voiceV2 : null, accountPrimary);
  const servedPrimary = call.fromAgent ? call.language : accountPrimary;
  const spoken = callSpokenLanguages(personaList as never, accountPrimary ?? "fr", call.language);
  const voice = inboundTodayVoice(config, serving.voice);
  const e = withCallLanguageHint(toEngineSettings(voice, { defaultModel: MODEL, stored: serving.voiceV2 ?? null, callLanguage: { primary: call.language, spoken } }), call);
  // session-instructions.ts: inboundLanguageDirective(primaryLanguage ?? "fr", spoken).
  const directive = inboundLanguageDirective(servedPrimary ?? "fr", spoken as never);
  return { call, servedPrimary, e, directive };
}

let lang = 0;
for (const primaryLanguage of ["fr", "he", "en", null])
  for (const preferred of [...CALL_LANGUAGES, undefined])
    for (const languageLock of [false, true])
      for (const others of [false, true])
        for (const engine of PROVIDERS)
          for (const languageHint of HINTS) {
          const accountPrimary = primaryLanguage ?? "fr";
          // The account's spoken list (persona languages: never its own primary).
          const personaList = others ? [accountPrimary === "en" ? "he" : "en"] : [];
          const stored = v2({ engine, languageLock, advanced: { ...DEFAULT_VOICE_V2.advanced, languageHint }, ...(preferred ? { language: { preferred } } : {}) });
          const label = `account ${primaryLanguage} × agent ${preferred} × lock ${languageLock} × spoken ${others} × ${engine} × hint ${languageHint}`;
          // Computed here, not through the function under test.
          const fromAgent = preferred !== undefined && START.includes(preferred);
          const effective = fromAgent ? (preferred as string) : accountPrimary;
          const r = resolvedCall(stored, primaryLanguage, personaList);
          assert.deepEqual(r.call, { language: effective, fromAgent }, `${label}: effectiveLanguage`);
          // The worker reads the served primaryLanguage (absent / null → "fr").
          assert.equal(r.servedPrimary ?? "fr", effective, `${label}: served primaryLanguage`);
          const prompt = [r.directive, workerLines(r.e, r.servedPrimary)].join("\n\n");
          // A hint naming another language: today's behaviour, kept off the agent's calls only.
          const hintNamesOther = languageHint !== "auto" && languageHint !== effective;
          if (fromAgent || !hintNamesOther) {
            assert.deepEqual([...new Set(languageStatements(prompt))], [effective], `${label}: exactly one language, effectiveLanguage\n${prompt}`);
            // The worker's engine language (transcription / Gemini) is the same one.
            const ctx = { model: MODEL, speed: r.e.speed, primaryLanguage: r.servedPrimary ?? undefined, webhookMode: false };
            const prof = resolveVoiceProfile(r.e.voiceProfile);
            assert.equal(mapOpenAI(prof, ctx).transcriptionLanguage, effective, `${label}: transcription language`);
            assert.equal(mapGemini(prof, ctx).language, { fr: "fr-FR", he: "he-IL", en: "en-US" }[effective], `${label}: Gemini language`);
          }
          assert.equal(r.e.voiceProfile.languageHint, fromAgent && hintNamesOther ? "auto" : languageHint, `${label}: served hint`);
          const sentence = /Start the call in/.test(r.e.voiceProfile.speakingStyle);
          // v0.6.0: never a language sentence in the style line (the prompt's language block carries the ONE rule).
          assert.equal(sentence, false, `${label}: no language sentence in the style line`);
          if (others) {
            // The account's list never restricts the agent's language: the
            // directive allows effective + the account's language + its list.
            // Voice v2: the rule names them in the prompt's language (tamara-voice LANGUAGE_NAMES.fr).
            const allowed = /seulement vers : ([^.]+)\./.exec(r.directive)?.[1].split(", ") ?? [];
            for (const l of new Set([effective, accountPrimary, ...personaList])) assert.ok(allowed.includes(LANGUAGE_NAMES.fr[l as "fr"]), `${label}: ${l} allowed`);
          }
          if (!fromAgent) {
            // #582's path, unchanged: the account's language in every place.
            assert.equal(r.servedPrimary, primaryLanguage, `${label}: the stored primaryLanguage served as is`);
            assert.equal(J(r.e), J(resolved(stored, { primary: accountPrimary, spoken: personaList }, { ...CONFIG, primaryLanguage: primaryLanguage as string })), `${label}: #582's engine settings`);
            assert.equal(r.directive, inboundLanguageDirective(accountPrimary, personaList as never), `${label}: #582's directive`);
          }
          lang++;
          }
assert.equal(lang, 336 * HINTS.length);
assert.deepEqual(take(), []);
console.log(`ok: 3. ${lang} language combinations: one language per call, the effective one`);

// ── 4. Fail soft: today's v1 + exactly one event ───────────────────────
const v1Raw = { ...DEFAULT_VOICE, style: "calm" as const, engine: "gemini" as const };
const v2Raw = v2({ engine: "gemini", style: { warmth: 4 } });
for (const [raw, reason, version] of [
  [{ ...v2Raw, version: 3 }, "future_version", 3],
  [{ ...v2Raw, warmth: 9 }, "unreadable", 2],
  [{ hello: "mock" }, "unreadable", null],
  [{ ...DEFAULT_VOICE, patience: 99 }, "unreadable", 1],
] as const) {
  const r = readStoredVoice(raw, "test");
  assert.deepEqual(r, { version: 0, v1: null, v2: null }, `${reason}: today's parseVoice refuses it too`);
  assert.equal(parseVoice(raw).ok, false);
  assert.deepEqual(take(), [{ reason, version, where: "test" }], `${reason}: exactly one event`);
  // The call path: the route refuses the row exactly as today (its caller fails open, one admin alert).
  assert.throws(() => connectorServing(row(raw)), /bad voice_config/);
  assert.equal(take().length, 1);
}
assert.deepEqual(readStoredVoice(null, "test"), { version: 0, v1: null, v2: null });
assert.deepEqual(take(), [], "null (never written) is no anomaly");

// Throw injection inside the module.
function withThrow<K extends keyof typeof voiceModule>(k: K, run: () => void) {
  const real = voiceModule[k];
  (voiceModule as Record<string, unknown>)[k] = () => {
    throw new Error("injected");
  };
  try {
    run();
  } finally {
    (voiceModule as Record<string, unknown>)[k] = real;
  }
}
withThrow("parseVoiceV2", () => {
  assert.deepEqual(readStoredVoice(v2Raw, "test"), { version: 0, v1: null, v2: null }, "a v2 row → today's (refused)");
  assert.deepEqual(take(), [{ reason: "module_threw", version: 2, where: "test" }]);
});
withThrow("voiceV1ToV2", () => {
  const r = readStoredVoice(v1Raw, "test");
  assert.equal(J(r.v1), J((parseVoice(v1Raw) as { value: Voice }).value), "the v1 view is today's");
  assert.equal(r.v2, null);
  assert.deepEqual(take(), [{ reason: "module_threw", version: 1, where: "test" }]);
});
for (const k of ["callStyle", "toVoiceV1", "languageInstructions"] as const) {
  const storedForK = k === "languageInstructions" ? v2({ engine: "gemini", style: { warmth: 4 }, language: { preferred: "fr" } }) : v2Raw;
  const served = toVoiceV1(storedForK);
  withThrow(k, () => {
    const e = toEngineSettings(served, { defaultModel: MODEL, stored: storedForK, callLanguage: { primary: "fr", spoken: [] } });
    assert.equal(J(e), J(mainToEngineSettings(served, { defaultModel: MODEL })), `${k} throws → today's v1 computation`);
    assert.ok(e.voiceProfile.voiceOverrides && e.voice, "never a blank voice");
    assert.deepEqual(take(), [{ reason: "module_threw", version: 2, where: "engine_settings" }], `${k}: one event`);
  });
}
// A stored voice that is not the served one (a caller bug) → today's + one event.
{
  const served = { ...toVoiceV1(v2Raw), style: "calm" as const };
  assert.equal(J(toEngineSettings(served, { defaultModel: MODEL, stored: v2Raw })), J(mainToEngineSettings(served, { defaultModel: MODEL })));
  assert.deepEqual(take(), [{ reason: "stored_mismatch", version: 2, where: "engine_settings" }]);
}
// A failing sink never reaches the caller.
{
  const restore = setVoiceContractFallbackSink(() => {
    throw new Error("sink down");
  });
  assert.deepEqual(readStoredVoice({ version: 3 }, "test"), { version: 0, v1: null, v2: null });
  restore();
}
console.log("ok: 4. unreadable / version 3 / throws → today's v1 + exactly one event");

// ── 5. v1 write paths over a stored v2 voice ───────────────────────────
const stored2 = v2({ engine: "openai", style: { warmth: 3 }, language: { preferred: "fr" } });
const inRow = { ...CONFIG, voiceConfig: stored2 };
const allowAll = () => ["marin", "cedar", "coral", "sage", "alloy", "ash", "ballad", "echo", "shimmer", "verse"];
// voiceConfig writes (dashboard + admin config routes): no change → nothing written; a change →
// merged into the stored v2 voice (the receptionist panel writes v2: lib/voice/reception-v2-write.ts), its v2 keys kept.
assert.deepEqual(inboundVoiceConfigUpdates({ voiceConfig: {} }, inRow, true, allowAll), { updates: {}, voice: toVoiceV1(stored2) }, "inbound no-op: kept");
{
  const w = inboundVoiceConfigUpdates({ voiceConfig: { patience: 2 } }, inRow, true, allowAll);
  assert.ok(w && "updates" in w, "inbound change: written, no 409");
  assert.equal(J(w.updates.voiceConfig), J({ ...stored2, patience: 2 }), "inbound change: merged into v2, warmth / language kept");
}
const outRow = { voice: "marin", personality: null, noiseReductionLevel: 8, voiceConfig: stored2 };
assert.deepEqual(outboundVoiceConfigUpdates({ voiceConfig: { patience: 2 } }, outRow, true), { error: { status: 409, body: { error: "voice_v2_stored" } } }, "outbound change: refused");
assert.deepEqual(outboundVoiceConfigUpdates({ voiceConfig: {} }, outRow, true), { updates: {}, voice: toVoiceV1(stored2) }, "outbound no-op: kept");
// Legacy saves (any other config save): an inbound stored v2 voice MIRRORS the next columns
// (refreshReceptionVoiceV2), its v2 keys kept; the outbound one is never rewritten.
// (CONFIG's columns hold engine auto and the model column: mirrored too.)
assert.equal(
  J(inboundLegacyVoiceUpdates(inRow, { voice: "cedar" })),
  J({ voiceConfig: { ...stored2, voiceId: "cedar", engine: "auto", advanced: { ...stored2.advanced, model: MODEL } } }),
  "inbound legacy save: v2 mirrors the columns",
);
const sw = inboundLegacyVoiceUpdates(inRow, { realtimeProvider: "xai" });
assert.ok("voice" in sw && "voiceProfile" in sw, "inbound engine switch: the columns follow");
assert.equal((sw.voiceConfig as VoiceV2).engine, "xai", "inbound engine switch: v2 mirrors the engine");
assert.equal(J((sw.voiceConfig as VoiceV2).language), J(stored2.language), "inbound engine switch: v2 keys kept");
assert.deepEqual(outboundLegacyVoiceFields(outRow, { voice: "coral" }), {}, "outbound legacy save: voiceConfig untouched");
// A v1 row: today's behaviour (a voiceConfig refreshed).
assert.ok("voiceConfig" in inboundLegacyVoiceUpdates({ ...CONFIG, voiceConfig: DEFAULT_VOICE }, { voice: "cedar" }));
assert.ok("voiceConfig" in outboundLegacyVoiceFields({ ...outRow, voiceConfig: DEFAULT_VOICE }, { voice: "coral" }));
// Connector writes.
assert.equal(connectorVoiceToStore(stored2, {}, true, undefined, "openai"), CONNECTOR_KEEP_STORED_VOICE, "connector no-op: kept");
assert.throws(() => connectorVoiceToStore(stored2, { patience: 2 }, true, undefined, "openai"), (e: { outcome?: { status: number; body: { error: string } } }) => e.outcome?.status === 409 && e.outcome.body.error === "voice_v2_stored");
assert.equal(connectorVoiceToStore(stored2, null, true, undefined, "openai"), null, "an explicit 'use the account's voice' still clears it");
assert.equal(J(connectorVoiceToStore(DEFAULT_VOICE, { patience: 2 }, true, undefined, "openai")), J({ ...DEFAULT_VOICE, patience: 2 }), "v1: today's");
// The account engine switch skips a v2 connector voice (a fake transaction, no DB).
async function engineSwitchSkipsV2() {
  const updates: unknown[] = [];
  const rows = [
    { id: "a", voiceConfig: stored2 },
    { id: "b", voiceConfig: DEFAULT_VOICE },
  ];
  const tx = {
    select: () => ({ from: () => ({ where: async () => rows }) }),
    update: () => ({ set: (s: unknown) => ({ where: async () => void updates.push(s) }) }),
  };
  const moved = await connectorVoicesAfterEngineSwitch(tx as never, "u1", "openai", "xai");
  assert.equal(moved, 1, "only the v1 connector voice is moved");
  assert.equal(updates.length, 1);
}
engineSwitchSkipsV2().then(
  () => {
    assert.deepEqual(take(), []);
    console.log("ok: 5b. the account engine switch leaves a v2 connector voice as stored");
  },
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
assert.deepEqual(take(), []);
console.log("ok: 5. every write path over a stored v2 voice: reception merged into v2 (no 409), outbound / connector kept as stored or refused 409, never downgraded");

// ── The served speakingStyle's length (the worker keeps 300 characters) ─
let longest = 0;
for (const engine of PROVIDERS)
  for (const sp of [0, 1, 3, 4] as const)
    for (const wa of [0, 1, 3, 4] as const)
      for (const em of [0, 1, 3, 4] as const) {
        const e = resolved(v2({ engine, style: { speed: sp, warmth: wa, emotion: em }, language: { preferred: "fr" } }));
        longest = Math.max(longest, e.voiceProfile.speakingStyle.length);
      }
console.log(`info: longest served speakingStyle without the admin's text = ${longest} characters (the worker keeps SPEAKING_STYLE_MAX = ${SPEAKING_STYLE_MAX})`);

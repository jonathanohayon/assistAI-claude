// Voice release v2, the web's own part (spec 2026-12-16, VP decisions binding).
// Behavioural, mock data only, no DB:
//   1. the outbound payload's legacy engine fields (campaign + outbound test,
//      ONE builder): no `temperature`, no `reactivite` (VP Q3); `speed` still
//      served (presence control); the stored creativite / reactivite are
//      kept by the agent write;
//   2. the instruction builds of the three call paths run AFTER the engine
//      decision (so the language block can name the served engine's
//      languages); the builders are pure (same input → same text);
//   3. the « Recommandée » flag: `best` on OpenAI marin / cedar only, served
//      only when true (every other option byte-identical), the recommended
//      lists unchanged;
//   4. OpenAI reasoning « none » / « default »: their real meaning (low), 3 languages;
//   5. the default voice on every engine: the stop "normal", the base speed,
//      no style text (byte-identical to the default profile);
//   6. the ONE language rule: the supported languages of the SERVED engine
//      (GPT-Live included), the persona's list first, the lock; every call
//      path passes the served rule to its prompt builder;
//   7. Gemini 4 Live: the served model = the module's default, priced as 3.8.
// Run with:  npx tsx scripts/tests/voice-v2-web-quality.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { outboundEngineFields } from "../../lib/agent/session-config/outbound-engine-fields";
import { inboundSessionInstructions, outboundSessionInstructions } from "../../lib/agent/session-instructions";
import { normalizeAgentFields } from "../../lib/outbound-agents/validate";
import { fromOutboundColumns } from "../../lib/voice/adapters";
import { catalogueIdFor, equivalenceTable, recommendedVoices, VOICE_CATALOGUE } from "../../lib/voice/catalogue";
import { tenantVoiceChoice } from "../../lib/voice/choice";
import { DEFAULT_VOICE, type Voice } from "../../lib/voice/contract";
import { toEngineSettings } from "../../lib/voice/engine";
import { DEFAULT_VOICE_PROFILE } from "../../lib/voice-profile";
import { voxVoiceChoiceView } from "../../components/vox/voices";
import { DEFAULT_GEMINI_LIVE_MODEL } from "tamara-voice/catalogue";
import { languageRule } from "tamara-voice/engine";
import { servedLanguageRule } from "../../lib/agent/call-language-rule";
import { DEFAULT_ENGINE_LANGUAGES } from "../../lib/engine-languages";
import { GEMINI_4_LIVE_AUDIO_IN_PER_MIN, GEMINI_4_LIVE_AUDIO_OUT_PER_MIN, PER_MINUTE_CODE_FIGURES, perMinuteDisplay } from "../../lib/finance/rates";
import { engineCostLabel } from "../../lib/admin-engine-cost";
import { inboundLanguageDirective } from "../../lib/persona/languages";
import { REALTIME_PROVIDER_MODEL } from "../../lib/realtime-provider";
import { languageStatements } from "./fixtures/call-language-statements";

const ROOT = new URL("../../", import.meta.url).pathname;
const src = (p: string) => readFileSync(ROOT + p, "utf8");
let checks = 0;
const ok = (c: unknown, m: string) => {
  assert.ok(c, m);
  checks++;
};

// ── 1. Outbound: dead controls dropped from the payload ─────────────────
{
  const DEAD = ["temperature", "reactivite"];
  const deadKeys = (o: Record<string, unknown>) => Object.keys(o).filter((k) => DEAD.includes(k));
  // Sensor: it sees a dead key when one is there.
  assert.deepEqual(deadKeys({ speed: 1, temperature: 0.8, reactivite: 5 }), ["temperature", "reactivite"], "sensor sees the dead keys");
  for (const personality of [null, { vitesse: 7, creativite: 9, reactivite: 2 }, { vitesse: 1, creativite: 1, reactivite: 10 }]) {
    const voice = fromOutboundColumns({ voice: "echo", personality, noiseReductionLevel: 5 });
    const engine = toEngineSettings(voice, { defaultModel: "gpt-realtime-mini" });
    const f = outboundEngineFields(engine);
    assert.deepEqual(deadKeys(f), [], `${JSON.stringify(personality)}: no temperature / reactivite`);
    // Presence control + the order of today's payload, minus the two dead keys.
    assert.deepEqual(Object.keys(f), ["model", "voice", "speed", "maxResponseTokens", "noiseReductionLevel"]);
    assert.deepEqual(f, { model: engine.model, voice: engine.voice, speed: engine.speed, maxResponseTokens: 320, noiseReductionLevel: engine.noiseReductionLevel });
    checks += 3;
  }
  assert.equal(outboundEngineFields(toEngineSettings(fromOutboundColumns({ voice: "echo", personality: { vitesse: 7 }, noiseReductionLevel: 5 }), { defaultModel: "m" })).speed, 1.167, "vitesse still served as speed");
  // Both handlers build their legacy fields with it, and name no dead key.
  for (const p of ["lib/agent/session-config/campaign.ts", "lib/agent/session-config/outbound-test.ts"]) {
    const s = src(p);
    ok(/\.\.\.outboundEngineFields\(engine\)/.test(s), `${p}: spreads outboundEngineFields`);
    for (const k of DEAD) ok(!new RegExp(`\\b${k}\\s*:`).test(s), `${p}: no ${k} key`);
  }
  // Presence control for the source sensor: a planted key is seen.
  assert.ok(/\btemperature\s*:/.test("    temperature: tuning.temperature,"));
  // The stored values are kept by the agent write (outbound_agents.personality untouched).
  assert.deepEqual(normalizeAgentFields({ personality: { vitesse: 7, creativite: 9, reactivite: 2 } }).personality, { vitesse: 7, creativite: 9, reactivite: 2 });
  checks += 2;
  console.log("ok: 1. outbound payload: no temperature / reactivite, speed kept, the stored values kept");
}

// ── 2. Instruction builds after the engine decision; the builders are pure ─
{
  // The sensor: the build's call comes after every anchor, and only once.
  const builtAfter = (s: string, build: string, after: string[]) => {
    const b = s.indexOf(`${build}({`);
    return b > 0 && s.indexOf(`${build}({`, b + 1) < 0 && after.every((a) => {
      const i = s.indexOf(a);
      return i > 0 && i < b;
    });
  };
  // Inbound: the engine settings + GPT-Live run in lib/agent/inbound-served-engine.ts (shared with the prompt preview).
  // Its input is built once, then read by the receptionist's builder or the lead agent's (lib/agent/lead-agent.ts).
  {
    const s = src("lib/agent/session-config/inbound.ts");
    const input = s.indexOf("const instructionsInput: InboundInstructionsInput = {");
    ok(["await inboundServedVoice({", "inboundServedEngine(voiceConfig"].every((a) => s.indexOf(a) > 0 && s.indexOf(a) < input), "inbound: built after the engine decision");
    for (const build of ["inboundSessionInstructions(instructionsInput)", "leadAgentInstructions(instructionsInput,"]) ok(s.split(build).length === 2 && s.indexOf(build) > input, `inbound: one ${build}`);
  }
  ok(/const engine = toEngineSettings\(voice, [\s\S]*gptLiveServeDecision\(\{[\s\S]*servedLanguageRule\(\{/.test(src("lib/agent/inbound-served-engine.ts")), "inbound: the rule after the engine settings and GPT-Live");
  for (const p of ["lib/agent/session-config/campaign.ts", "lib/agent/session-config/outbound-test.ts"]) {
    ok(builtAfter(src(p), "outboundSessionInstructions", ["toEngineSettings(voiceConfig"]), `${p}: built after the engine decision`);
  }
  // Presence control: the sensor fails on the old order (the build first) and on a second build.
  assert.equal(builtAfter("x\n  outboundSessionInstructions({ a });\n  toEngineSettings(voiceConfig, {});", "outboundSessionInstructions", ["toEngineSettings(voiceConfig"]), false);
  assert.equal(builtAfter("x\n  toEngineSettings(voiceConfig, {});\n  outboundSessionInstructions({ a });\n  outboundSessionInstructions({ b });", "outboundSessionInstructions", ["toEngineSettings(voiceConfig"]), false);
  assert.equal(builtAfter("x\n  toEngineSettings(voiceConfig, {});\n  outboundSessionInstructions({ a });", "outboundSessionInstructions", ["toEngineSettings(voiceConfig"]), true);
  // Pure: the same input gives the same text, and the input is not written.
  const config = { inheritAdminGlobals: true, primaryLanguage: "fr", personaConfig: null, business: null, instructions: "Mock instructions.", knowledge: null };
  const input = {
    config,
    planKey: "basique",
    directives: { globalByPlan: { basique: "Mock global." }, spokenTimeByPlan: {}, spokenPhoneByPlan: {}, hangupByPlan: {}, configBlocksByPlan: {}, blockOrderByPlan: { basique: ["persona", "language", "admin_global"] }, capabilitiesByPlan: {} },
    capabilities: { calendar: true, crm: false, orders: false },
    callLanguage: { primary: "fr", spoken: [] },
  };
  const frozen = JSON.stringify(input);
  const a = inboundSessionInstructions(input);
  assert.equal(inboundSessionInstructions(JSON.parse(frozen)), a, "inbound: the same text for the same input");
  assert.equal(JSON.stringify(input), frozen, "inbound: the input is not written");
  const out = {
    campaign: { goalPreset: "sales", objective: "Mock objective.", persona: { agentName: "Mock", language: "fr" } },
    contact: { contactName: "Mock", phoneNumber: "+15550000000" },
    framings: {},
    primaryLanguage: "fr",
    spokenLanguages: [],
    baseGreeting: "Bonjour.",
    disclosure: { enabled: false, text: "" },
  } as unknown as Parameters<typeof outboundSessionInstructions>[0];
  const outFrozen = JSON.stringify(out);
  assert.equal(outboundSessionInstructions(JSON.parse(outFrozen)), outboundSessionInstructions(out), "outbound: the same text for the same input");
  assert.equal(JSON.stringify(out), outFrozen, "outbound: the input is not written");
  checks += 4;
  console.log("ok: 2. the three instruction builds run after the engine decision; the builders are pure");
}

// ── 3. The « Recommandée » flag ─────────────────────────────────────────
{
  const best = VOICE_CATALOGUE.filter((v) => v.best);
  assert.deepEqual(best.map((v) => `${v.engine}:${v.name}`).sort(), ["openai:cedar", "openai:marin"], "exactly marin and cedar, OpenAI");
  ok(best.every((v) => v.recommendedRank === 1 && v.available), "both are rank-1 recommended voices");
  // The recommended lists are unchanged (6 per engine, F/M by rank).
  assert.deepEqual(recommendedVoices("openai").map((v) => v.name), ["marin", "cedar", "coral", "ballad", "sage", "ash"]);
  for (const e of ["gemini", "xai"] as const) assert.equal(recommendedVoices(e).length, 6);
  const table = equivalenceTable();
  ok(table[catalogueIdFor("openai", "marin")!].xai === catalogueIdFor("xai", "eve"), "the equivalence table is unchanged (marin → eve)");
  // Served: `best` only when true; every other option byte-identical to its shape without the flag.
  const marinVoice: Voice = { ...DEFAULT_VOICE, voiceId: "marin" };
  const oa = tenantVoiceChoice(marinVoice, "openai");
  const flagged = oa.options.filter((o) => "best" in o);
  assert.deepEqual(flagged.map((o) => o.id).sort(), [catalogueIdFor("openai", "cedar"), catalogueIdFor("openai", "marin")].sort());
  ok(flagged.every((o) => o.best === true), "best is true when present");
  for (const o of oa.options.filter((x) => !("best" in x))) assert.deepEqual(Object.keys(o), ["id", "gender", "recommended"], `${o.id}: today's keys`);
  for (const e of ["gemini", "xai"] as const) ok(tenantVoiceChoice(marinVoice, e).options.every((o) => !("best" in o)), `${e}: no best`);
  // The vox page's projection carries it (by slug), only when true.
  const vox = voxVoiceChoiceView(oa)!;
  assert.equal(vox.options.filter((o) => o.best === true).length, 2, "vox: the two best voices");
  ok(vox.options.filter((o) => o.best !== true).every((o) => !("best" in o)), "vox: no best key on the others");
  // Mutant sensor: a projection that drops the flag is seen.
  const dropped = {
    ...oa,
    options: oa.options.map((o) => {
      const rest = { ...o };
      delete rest.best;
      return rest;
    }),
  };
  assert.equal(voxVoiceChoiceView(dropped)!.options.filter((o) => o.best).length, 0, "sensor: a dropped flag is seen");
  checks += 4;
  console.log("ok: 3. best on OpenAI marin / cedar only, served only when true; recommended lists and equivalence unchanged");
}

// ── 4. OpenAI reasoning labels: their real meaning ──────────────────────
{
  const want: Record<string, { none: string; default: string }> = {
    fr: { none: "Défaut du fournisseur (= bas)", default: "Selon le modèle (bas)" },
    en: { none: "Supplier default (= low)", default: "By model (low)" },
    he: { none: "ברירת המחדל של הספק (= נמוך)", default: "לפי המודל (נמוך)" },
  };
  for (const [l, w] of Object.entries(want)) {
    const m = JSON.parse(src(`messages/${l}.json`));
    const found: Array<{ none: string; default: string }> = [];
    const walk = (o: unknown) => {
      if (!o || typeof o !== "object") return;
      for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
        if (k === "openaiReasoning" && v && typeof v === "object" && "none" in v) found.push(v as { none: string; default: string });
        walk(v);
      }
    };
    walk(m);
    assert.equal(found.length, 1, `${l}: one option map`);
    assert.equal(found[0].none, w.none, `${l}: none`);
    assert.equal(found[0].default, w.default, `${l}: default`);
    ok(!JSON.stringify(m).includes("none on gpt-realtime-2") && !JSON.stringify(m).includes("aucun sur gpt-realtime-2"), `${l}: the old claim is gone`);
    checks += 2;
  }
  // Presence control: the old French claim is detected when present.
  assert.ok(JSON.stringify({ what: "« Selon le modèle » = aucun sur gpt-realtime-2" }).includes("aucun sur gpt-realtime-2"));
  console.log("ok: 4. OpenAI reasoning none / default labelled by their real meaning (low), fr / en / he");
}

// ── 5. The default voice: the stop "normal", the base speed, no style text ─
{
  for (const engine of ["auto", "openai", "gemini", "xai"] as const) {
    const e = toEngineSettings({ ...DEFAULT_VOICE, engine }, { defaultModel: "gpt-realtime-2" });
    assert.equal(e.speed, 1, engine);
    assert.deepEqual(e.voiceProfile, { ...DEFAULT_VOICE_PROFILE, voiceOverrides: DEFAULT_VOICE.advanced.voiceOverrides }, `${engine}: the default profile, byte for byte`);
    checks += 2;
  }
  console.log("ok: 5. the default voice on every engine: pace normal, speed 1, the default profile");
}

// ── 6. The ONE language rule, from what the call serves ─────────────────
{
  const rule = (engine: string, primary = "fr", spoken: string[] = [], lock = false, model: string | null = null, table = DEFAULT_ENGINE_LANGUAGES) =>
    servedLanguageRule({ primary, spoken, engine, model, table, lock });
  assert.deepEqual(rule("openai"), { supported: ["fr", "en", "he"], lock: false }, "OpenAI speaks hébreu");
  for (const e of ["xai", "gemini", "openai_live"]) assert.deepEqual(rule(e).supported, ["fr", "en"], `${e}: no hébreu`);
  assert.deepEqual(rule("openai", "he").supported, ["he", "fr", "en"], "the call's language first");
  assert.deepEqual(rule("xai", "fr", ["he"]).supported, ["fr", "he"], "the persona's list wins over the engine's");
  assert.equal(rule("gemini", "fr", [], true).lock, true, "the lock is carried");
  assert.deepEqual(rule("openai", "fr", [], false, "mock-model", { ...DEFAULT_ENGINE_LANGUAGES, openai: { "*": ["fr", "en", "he"], "mock-model": ["fr"] } }).supported, ["fr"], "a per-model row is honoured");
  assert.deepEqual(servedLanguageRule({ primary: "fr", spoken: [], engine: "xai", model: null, lock: false }).supported, ["fr", "en"], "no table (guard failed) → the defaults");
  // The rendered blocks: openai names hébreu, xai does not; the lock variant under the lock.
  ok(inboundLanguageDirective("fr", [], rule("openai")).includes("seulement vers : français, anglais, hébreu."), "openai: hébreu named");
  ok(!inboundLanguageDirective("fr", [], rule("xai")).includes("hébreu"), "xai: hébreu never named (presence control above)");
  assert.equal(inboundLanguageDirective("fr", [], rule("xai", "fr", [], true)), `LANGUE PAR DÉFAUT DU TENANT : français (code: fr).\n${languageRule({ call: "fr", supported: ["fr", "en"], lock: true, lang: "fr" })}`);
  // Every call path hands its builder the SERVED rule.
  const inbound = src("lib/agent/session-config/inbound.ts");
  const shared = src("lib/agent/inbound-served-engine.ts");
  ok(/const rule = servedLanguageRule\(\{[^}]*engine: servedEngine\.realtimeProvider,[^}]*table: i\.table,[^}]*lock: servedEngine\.voiceProfile\.languageLock,/.test(shared), "inbound: the served engine (GPT-Live included), the guard's table, the served lock");
  ok(/const servedEngine = onGptLive\(withCallLanguageHint\(engine, i\.callLanguage\), liveDecision\);/.test(shared) && /return \{ servedEngine, rule \};/.test(shared), "inbound: the rule's engine IS the returned engine");
  ok(/const \{ servedEngine, rule: callLanguageRule \} = inboundServedEngine\(voiceConfig, \{[\s\S]*?table: engineLanguageTable,/.test(inbound) && /rule: callLanguageRule,/.test(inbound) && /\.\.\.servedEngine,/.test(inbound), "inbound: the rule's engine IS the served payload's");
  for (const p of ["lib/agent/session-config/campaign.ts", "lib/agent/session-config/outbound-test.ts"]) {
    ok(/languageRule: servedLanguageRule\(\{[^}]*engine: voiceEngineOf\(voiceConfig\),[^}]*table: engineLanguageTable,/.test(src(p)), `${p}: the served rule`);
  }
  // Presence control for the source sensor: a rule built on the stored engine is not accepted.
  assert.equal(/const rule = servedLanguageRule\(\{[^}]*engine: servedEngine\.realtimeProvider,/.test("const rule = servedLanguageRule({ engine: i.config.realtimeProvider, })"), false);
  // The language-statement sensor (scripts/tests/fixtures/call-language-statements.ts) reads every rendering of the rule.
  for (const lang of ["fr", "en", "he"]) for (const call of ["fr", "en", "he"]) for (const lock of [false, true]) {
    assert.deepEqual([...new Set(languageStatements(languageRule({ call, supported: ["fr", "en", "he"], lock, lang })))], [call], `sensor: ${lang} block, ${call} call, lock ${lock}`);
  }
  checks += 6;
  console.log("ok: 6. the language rule names the served engine's languages (GPT-Live included), the persona list first, the lock; every call path passes it");
}

// ── 7. Gemini 4 Live ────────────────────────────────────────────────────
{
  assert.equal(REALTIME_PROVIDER_MODEL.gemini, DEFAULT_GEMINI_LIVE_MODEL, "the served Gemini model = the module's default");
  assert.equal(DEFAULT_GEMINI_LIVE_MODEL, "gemini-4-live");
  const g = PER_MINUTE_CODE_FIGURES.gemini;
  ok(g["gemini-4-live"] && g["gemini-3.8-live"], "a 4 Live row, the 3.8 row kept for older calls");
  // From Google's pricing page (gemini-4-live, read 2026-12-16): $0.005/min audio in, $0.018/min audio out.
  assert.deepEqual([GEMINI_4_LIVE_AUDIO_IN_PER_MIN, GEMINI_4_LIVE_AUDIO_OUT_PER_MIN], [0.005, 0.018], "the page's per-minute audio prices");
  const row = g["gemini-4-live"];
  assert.equal(row.usd, 0.014, "the floor: the whole minute in + half of it out = $0.005 + $0.009");
  assert.equal(row.kind, "floor");
  assert.equal(row.readOn, "2026-12-16");
  ok(row.source.includes("https://aistudio.google.com/docs/pricing"), "cites Google's pricing page");
  // The admin display: the code row of the SERVED model, shown as a floor « dès ≈ », like the other engines' floors.
  const shown = perMinuteDisplay(null, "gemini", REALTIME_PROVIDER_MODEL.gemini);
  assert.deepEqual(shown, { usdPerMinute: 0.014, source: "code", kind: "floor" });
  const sp = (x: string | null) => (x ?? "").replace(/[\s\u00a0\u202f]+/g, " "); // the formatter's narrow / no-break spaces
  assert.equal(sp(engineCostLabel(shown, "fr")), "dès ≈ 0,014 $US / min · audio seul, hors contexte");
  assert.equal(sp(engineCostLabel(shown, "fr", "compact")), "dès ≈ 0,014 $US / min");
  // The same rendering as the other floor rows (OpenAI's code floor).
  const openaiFloor = perMinuteDisplay(null, "openai", "gpt-realtime-2.1");
  assert.equal(openaiFloor?.source === "code" && openaiFloor.kind, "floor");
  ok(engineCostLabel(openaiFloor, "fr")!.startsWith("dès ≈ ") && engineCostLabel(shown, "fr")!.startsWith("dès ≈ "), "both floors render « dès ≈ »");
  checks += 4;
  console.log("ok: 7. Gemini 4 Live served and priced from Google's pricing page (a floor, « dès ≈ 0,014 »), the 3.8 row kept");
}

console.log(`ALL VOICE-V2-WEB-QUALITY TESTS PASSED (${checks} checks)`);

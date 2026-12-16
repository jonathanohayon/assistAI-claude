// Shared by the reception-voice-v2 golden generator
// (scripts/gen-reception-voice-v2-golden.ts) and its three merge-gate tests
// (scripts/tests/reception-voice-v2-*.test.ts). Pure: no DB, no env read
// apart from the RECEPTION_STORED_VOICE guard, mock data only.
//
//   - the GRID: stored rows (voice_config null / v1 / garbage + legacy
//     columns) × v1 panel patches × actor (tenant / admin);
//   - todayWrite: TODAY's v1 write of a reception voice save, i.e. what the
//     two PUT routes (app/api/dashboard/config/route.ts,
//     app/api/admin/configs/[userId]/route.ts) do with a `voiceConfig` body:
//     lib/voice/route-writes.ts inboundVoiceConfigUpdates(body, row, isAdmin,
//     voicesFor). That is the narrowest pure function holding the whole write
//     (slug → stored voice, planVoiceWrite's gate, the V8e engine switch, the
//     model un-pin, GPT-Live kept, the voice-by-model check, the v2 guard);
//   - resolveReceptionCall: the RECEPTION call's resolved voice with
//     RECEPTION_STORED_VOICE unset, the steps of
//     lib/agent/session-config/inbound.ts for an account call (no connector,
//     no microphone test, no engine override, the default engine × language
//     table): inboundCallVoice (lib/voice/inbound-call-voice.ts, steps 1-4:
//     inboundTodayVoice → receptionistServedVoice, inboundDecidedVoice,
//     languageGuardedVoice), then toEngineSettings + withCallLanguageHint +
//     onGptLive, exactly as the payload is built;
//   - the comparators the tests use, so their sensors can be proven on
//     in-memory data.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { ownerRefusal } from "../../../lib/api/refusal";
import { defaultEngineLanguages } from "../../../lib/engine-languages";
import { gptLiveServeDecision, onGptLive } from "../../../lib/gpt-live";
import { LEGACY_DEFAULT_OPENAI_MODEL } from "../../../lib/openai-latest-model";
import { callSpokenLanguages, effectiveSpokenLanguages } from "../../../lib/persona/languages";
import { voicesFor } from "../../../lib/realtime";
import { DEFAULT_VOICE, VOICE_STYLES, type Voice } from "../../../lib/voice/contract";
import { effectiveCallLanguage, toEngineSettings, withCallLanguageHint } from "../../../lib/voice/engine";
import { inboundCallVoice, inboundTodayModel, type InboundCallConfig } from "../../../lib/voice/inbound-call-voice";
import { VOICE_PACES } from "../../../lib/voice/public";
import { setVoiceContractFallbackSink } from "../../../lib/voice/read";
import { inboundVoiceConfigUpdates } from "../../../lib/voice/route-writes";
import { inboundColumnsFromVoice } from "../../../lib/voice/store";

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..", "..");
export const FIXTURE_DIR = path.join(ROOT, "scripts", "tests", "fixtures", "reception-voice-v2");
export const COLUMNS_GOLDEN = path.join(FIXTURE_DIR, "columns-golden.json");
export const RESOLVED_GOLDEN = path.join(FIXTURE_DIR, "resolved-golden.json");

/** The legacy agent_configs voice columns a reception save writes (InboundLegacyColumns' keys). */
export const COLUMN_KEYS = ["voice", "model", "speed", "realtimeProvider", "voiceProfile", "noiseReductionLevel"] as const;
export type Columns = Record<(typeof COLUMN_KEYS)[number], unknown>;

export type Actor = "tenant" | "admin";
export const ACTORS: readonly Actor[] = ["tenant", "admin"];

export type StoredCase = { voiceConfig: unknown; columns: Columns; primaryLanguage: string };
export type WriteResult = { ok: true; columns: Columns; voiceConfig: unknown } | { ok: false; status: number; body: unknown };
export type GoldenCase = { stored: string; patch: string; actor: Actor; result: WriteResult };
export type ColumnsGolden = {
  _meta: Record<string, unknown>;
  stored: Record<string, StoredCase>;
  patches: Record<string, unknown>;
  cases: Record<string, GoldenCase>;
};
export type ResolvedGolden = { _meta: Record<string, unknown>; cases: Record<string, unknown> };

/** Stable case id: `<stored id>|<patch id>|<actor>`. */
export const caseId = (stored: string, patch: string, actor: Actor) => `${stored}|${patch}|${actor}`;

/** JSON round trip: what a JSON column / response really holds (undefined keys dropped). */
export const json = <T>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x)));

/** Silences the stored-voice fallback event (a garbage row raises it; no DB here). */
export function muteFallbackEvents(): () => void {
  return setVoiceContractFallbackSink(() => undefined);
}

// ── The grid ────────────────────────────────────────────────────────────

const MODEL = LEGACY_DEFAULT_OPENAI_MODEL;
const cols = (over: Partial<Columns>): Columns => ({
  voice: "marin",
  model: MODEL,
  speed: 1,
  realtimeProvider: null,
  voiceProfile: null,
  noiseReductionLevel: 8,
  ...over,
});
const v1 = (over: Partial<Voice>, adv: Partial<Voice["advanced"]> = {}): Voice => ({
  ...DEFAULT_VOICE,
  ...over,
  advanced: { ...DEFAULT_VOICE.advanced, ...adv },
});
/** A stored v1 row as today's save leaves it: voice_config + the columns built from it. */
const v1Row = (voice: Voice, primaryLanguage = "fr", model = MODEL): StoredCase => ({
  voiceConfig: voice,
  columns: inboundColumnsFromVoice(voice, model) as unknown as Columns,
  primaryLanguage,
});

/** Every stored row of the grid, by stable id. Insertion order = the files' order. */
export function storedGrid(): Record<string, StoredCase> {
  const out: Record<string, StoredCase> = {};
  // voice_config NULL: today's voice is derived from the legacy columns.
  out["null-cols-default"] = { voiceConfig: null, columns: cols({}), primaryLanguage: "fr" };
  out["null-cols-custom"] = {
    voiceConfig: null,
    columns: cols({
      voice: "coral",
      model: "gpt-realtime-mini",
      speed: 1.13,
      realtimeProvider: "openai",
      voiceProfile: { pace: "fast", turnSensitivity: 4, keyTerms: ["Mockbrand"], fillers: false },
      noiseReductionLevel: 5,
    }),
    primaryLanguage: "fr",
  };
  out["null-cols-xai"] = { voiceConfig: null, columns: cols({ voice: "eve", model: "grok-voice-think-fast-1.0", realtimeProvider: "xai" }), primaryLanguage: "fr" };
  out["null-cols-gemini"] = { voiceConfig: null, columns: cols({ realtimeProvider: "gemini" }), primaryLanguage: "en" };
  out["null-cols-gptlive"] = { voiceConfig: null, columns: cols({ realtimeProvider: "openai_live" }), primaryLanguage: "fr" };
  out["null-cols-he"] = { voiceConfig: null, columns: cols({ voice: "sage", speed: 0.9 }), primaryLanguage: "he" };
  // Unreadable voice_config: today falls back to the columns.
  out["garbage-cfg"] = { voiceConfig: { version: 1, notAVoice: true }, columns: cols({ voice: "ash" }), primaryLanguage: "fr" };
  // v1: each style (preset) × each pace notch.
  for (const style of VOICE_STYLES) for (const pace of VOICE_PACES) out[`v1-${style}-${pace}`] = v1Row(v1({ style, pace }));
  // v1: a kept custom speed; every editable field set; per-engine admin settings.
  out["v1-custom-speed"] = v1Row(v1({ voiceId: "cedar" }, { speed: 1.13 }));
  out["v1-fields-edited"] = v1Row(
    v1(
      {
        voiceId: "coral",
        style: "calm",
        pace: "slow",
        patience: 2,
        bargeIn: false,
        keyTerms: ["Mockbrand", "Example Street"],
        pronunciations: [{ term: "Mockbrand", sayAs: "mock brand" }],
        noiseReduction: 4,
        languageLock: true,
      },
      { languageHint: "he", minInterruptionMs: 700, idleHangupSec: 45, maxDurationMin: 20, fillers: false, speakingStyle: "Short sentences." },
    ),
    "he",
  );
  out["v1-engine-openai-model"] = v1Row(v1({ engine: "openai", voiceId: "ballad" }, { model: "gpt-realtime-mini", openaiTurnMode: "semantic_vad", openaiEagerness: "high" }));
  out["v1-engine-gemini"] = v1Row(v1({ engine: "gemini" }, { voiceOverrides: { gemini: "Aoede" } }));
  out["v1-engine-gemini-he"] = v1Row(v1({ engine: "gemini", style: "dynamic" }), "he");
  out["v1-engine-xai"] = v1Row(v1({ engine: "xai", pace: "fast" }, { voiceOverrides: { xai: "ara" }, grokReasoning: "none" }));
  // v1 with columns drifted from it (the stored voice wins today).
  out["v1-drift"] = { voiceConfig: v1({ voiceId: "coral", pace: "fast" }), columns: cols({ voice: "marin", speed: 1.2 }), primaryLanguage: "fr" };
  // v1 on a GPT-Live account (the column says openai_live; the voice reads auto).
  out["v1-gptlive"] = { ...v1Row(v1({ style: "professional" })), columns: { ...v1Row(v1({ style: "professional" })).columns, realtimeProvider: "openai_live" } };
  return out;
}

/** Every v1 panel patch of the grid (the PUT body's `voiceConfig`), by stable id. */
export function patchGrid(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  out["noop-empty"] = {};
  // The voice, by slug (today's browser), by a stored name (an old tab), unknown.
  out["voiceId-slug-noam"] = { voiceId: "noam" };
  out["voiceId-slug-dana"] = { voiceId: "dana" };
  out["voiceId-stored-name"] = { voiceId: "coral" };
  out["voiceId-unknown"] = { voiceId: "no-such-voice" };
  // Style presets (admin-only for a tenant while STYLE_SELECTOR_TENANT_VISIBLE is false).
  for (const s of VOICE_STYLES) out[`style-${s}`] = { style: s };
  // Each pace notch.
  for (const p of VOICE_PACES) out[`pace-${p}`] = { pace: p };
  // Preset + pace in ONE save.
  for (const s of VOICE_STYLES) for (const p of ["very_slow", "fast"]) out[`style-${s}+pace-${p}`] = { style: s, pace: p };
  // Pace with an explicit custom speed in the same save.
  out["pace-fast+speed-1.1"] = { pace: "fast", advanced: { speed: 1.1 } };
  // Every other editable field, one at a time.
  out["patience-1"] = { patience: 1 };
  out["patience-5"] = { patience: 5 };
  out["bargeIn-false"] = { bargeIn: false };
  out["keyTerms-set"] = { keyTerms: ["Mockbrand", "Example Avenue"] };
  out["keyTerms-clear"] = { keyTerms: [] };
  out["pronunciations-set"] = { pronunciations: [{ term: "Mockbrand", sayAs: "mock brand" }] };
  out["noiseReduction-3"] = { noiseReduction: 3 };
  out["languageLock-true"] = { languageLock: true };
  out["adv-speed-1.2"] = { advanced: { speed: 1.2 } };
  out["adv-speed-null"] = { advanced: { speed: null } };
  out["adv-languageHint-he"] = { advanced: { languageHint: "he" } };
  out["adv-minInterruptionMs-800"] = { advanced: { minInterruptionMs: 800 } };
  out["adv-idleHangupSec-60"] = { advanced: { idleHangupSec: 60 } };
  out["adv-maxDurationMin-15"] = { advanced: { maxDurationMin: 15 } };
  out["adv-fillers-false"] = { advanced: { fillers: false } };
  out["adv-speakingStyle-set"] = { advanced: { speakingStyle: "Speak like a friendly front desk." } };
  out["multi-tenant-fields"] = { voiceId: "dana", pace: "slow", patience: 4, keyTerms: ["Mockbrand"], advanced: { fillers: false } };
  // Admin-only paths.
  out["engine-auto"] = { engine: "auto" };
  out["engine-openai"] = { engine: "openai" };
  out["engine-gemini"] = { engine: "gemini" };
  out["engine-xai"] = { engine: "xai" };
  out["engine-gemini+override"] = { engine: "gemini", advanced: { voiceOverrides: { gemini: "Puck" } } };
  out["adv-model-mini"] = { advanced: { model: "gpt-realtime-mini" } };
  out["adv-model-null"] = { advanced: { model: null } };
  out["adv-voiceOverrides-xai"] = { advanced: { voiceOverrides: { xai: "rex" } } };
  out["adv-openaiTurnMode-semantic"] = { advanced: { openaiTurnMode: "semantic_vad" } };
  out["adv-openaiEagerness-low"] = { advanced: { openaiEagerness: "low" } };
  out["adv-openaiNoiseReduction-far"] = { advanced: { openaiNoiseReduction: "far_field" } };
  out["adv-openaiReasoning-low"] = { advanced: { openaiReasoning: "low" } };
  out["adv-grokReasoning-none"] = { advanced: { grokReasoning: "none" } };
  // Refused by the contract (400).
  out["invalid-pace"] = { pace: "warp" };
  out["invalid-unknown-key"] = { loudness: 3 };
  out["invalid-null"] = null;
  return out;
}

// ── Today's write ───────────────────────────────────────────────────────

/** Mock identity of the row (the stored-voice reader's dedup key only). */
const ROW_IDS = { id: "cfg-mock-1", userId: "user-mock-1" };

/**
 * TODAY's reception voice save: what both PUT routes do with a body that
 * carries `voiceConfig` (lib/voice/route-writes.ts inboundVoiceConfigUpdates,
 * the routes' own `voicesFor`). ok → the legacy columns written + the
 * voice_config written; refused → the route's status + JSON body.
 */
export function todayWrite(stored: StoredCase, patch: unknown, actor: Actor): WriteResult {
  const row = { ...ROW_IDS, ...stored.columns, voiceConfig: stored.voiceConfig } as Parameters<typeof inboundVoiceConfigUpdates>[1];
  const r = inboundVoiceConfigUpdates({ voiceConfig: patch }, row, actor === "admin", voicesFor);
  if (r === null) throw new Error("today's write returned null for a body with voiceConfig");
  if ("error" in r) return { ok: false, status: r.error.status, body: json(r.error.body) };
  const columns = {} as Columns;
  for (const k of COLUMN_KEYS) columns[k] = (r.updates as Record<string, unknown>)[k];
  const extra = Object.keys(r.updates).filter((k) => k !== "voiceConfig" && !(COLUMN_KEYS as readonly string[]).includes(k));
  if (extra.length) throw new Error(`today's write has keys outside the grid's columns: ${extra.join(",")}`);
  return { ok: true, columns: json(columns), voiceConfig: json(r.updates.voiceConfig) };
}

// ── The reception call's resolver (RECEPTION_STORED_VOICE unset) ─────────

export type ReceptionRow = { columns: Columns; voiceConfig: unknown; primaryLanguage: string };

/**
 * The voice an account's RECEPTION call is served, as the payload carries it:
 * `voiceConfig` (the v1 voice served) and the engine fields (realtimeProvider,
 * model, voice, speed, noiseReductionLevel, voiceProfile), plus the language
 * guard's verdict kind. Refuses to run with RECEPTION_STORED_VOICE set: the
 * goldens are the switch-unset values.
 */
export function resolveReceptionCall(row: ReceptionRow): Record<string, unknown> {
  if (process.env.RECEPTION_STORED_VOICE !== undefined) throw new Error("RECEPTION_STORED_VOICE must be unset for the reception goldens");
  const config = { ...ROW_IDS, ...row.columns, voiceConfig: row.voiceConfig, primaryLanguage: row.primaryLanguage } as InboundCallConfig;
  // No userId on the composition's config: agentChoiceDecision is only for a
  // connector's voice (null here), so the decision passes through as on the call.
  const { userId: _u, ...pickerConfig } = config;
  void _u;
  const guarded = inboundCallVoice({
    config: pickerConfig,
    connectorVoice: null,
    connectorVoiceV2: null,
    decision: { apply: false, engine: "openai", servedModel: "" },
    languages: defaultEngineLanguages(),
  });
  const callLanguage = effectiveCallLanguage(null, config.primaryLanguage);
  const callSpoken = callSpokenLanguages(effectiveSpokenLanguages(null), config.primaryLanguage ?? "fr", callLanguage.language);
  const engine = toEngineSettings(guarded.voice, {
    defaultModel: inboundTodayModel(config),
    stored: null,
    callLanguage: { primary: callLanguage.language, spoken: callSpoken },
  });
  const live = gptLiveServeDecision({
    stored: config.realtimeProvider,
    route: "account",
    micTest: false,
    servedEngine: engine.realtimeProvider,
    language: callLanguage.language,
  });
  return json({ voiceConfig: guarded.voice, ...onGptLive(withCallLanguageHint(engine, callLanguage), live), guard: guarded.guard.kind });
}

// ── Files + comparators ─────────────────────────────────────────────────

// On disk, each distinct value is stored once (a table) and cases name it by
// its index: the grid repeats the same columns / voices many times.

/** The files' encoded form: `columnSets` / `voiceConfigs` / `values` tables, cases holding indexes. */
export type EncodedColumnsGolden = Omit<ColumnsGolden, "cases"> & {
  columnSets: unknown[];
  voiceConfigs: unknown[];
  cases: Record<string, { stored: string; patch: string; actor: Actor; result: { ok: true; columns: number; voiceConfig: number } | { ok: false; status: number; body: unknown } }>;
};
export type EncodedResolvedGolden = { _meta: Record<string, unknown>; values: unknown[]; cases: Record<string, number> };

/** Interns values: the same JSON → the same index, first seen first. */
export function interner(): { table: unknown[]; index: (v: unknown) => number } {
  const table: unknown[] = [];
  const seen = new Map<string, number>();
  return {
    table,
    index: (v) => {
      const k = JSON.stringify(v);
      let i = seen.get(k);
      if (i === undefined) {
        i = table.length;
        table.push(v);
        seen.set(k, i);
      }
      return i;
    },
  };
}

export function readColumnsGolden(): ColumnsGolden {
  const e = JSON.parse(readFileSync(COLUMNS_GOLDEN, "utf8")) as EncodedColumnsGolden;
  const cases: ColumnsGolden["cases"] = {};
  for (const [id, c] of Object.entries(e.cases)) {
    const r = c.result;
    cases[id] = { ...c, result: r.ok ? { ok: true, columns: e.columnSets[r.columns] as Columns, voiceConfig: e.voiceConfigs[r.voiceConfig] } : r };
  }
  return { _meta: e._meta, stored: e.stored, patches: e.patches, cases };
}
export function readResolvedGolden(): ResolvedGolden {
  const e = JSON.parse(readFileSync(RESOLVED_GOLDEN, "utf8")) as EncodedResolvedGolden;
  const cases: ResolvedGolden["cases"] = {};
  for (const [id, i] of Object.entries(e.cases)) cases[id] = e.values[i];
  return { _meta: e._meta, cases };
}

/** Byte comparison of two JSON values (key order included). */
export const sameBytes = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The differential's comparator: the new path's result for one case against
 * its golden. ok → the columns byte-identical; refused → the same status and
 * body. Returns the divergence lines ([] = identical).
 */
/**
 * Declared edit (neutral refusals): the golden records main's OLD behaviour, so a
 * TENANT's 400 invalid_voice_config / 403 admin_only body is reduced to the
 * neutral field ids (lib/api/refusal.ts) at compare time; an ADMIN's body
 * stays verbatim (admins keep the full detail). Every other body is verbatim.
 */
export function pathsOnly(body: unknown, actor: "admin" | "tenant" = "tenant"): unknown {
  const b = body as { error?: unknown; fields?: unknown } | null;
  if (actor === "admin" || !b || (b.error !== "invalid_voice_config" && b.error !== "admin_only")) return body;
  return ownerRefusal(b.error, b.fields, "tenant");
}

export function columnsDivergence(id: string, golden: WriteResult, actual: { ok: boolean; status?: number; body?: unknown; columns?: unknown }, actor: "admin" | "tenant" = "tenant"): string[] {
  if (golden.ok) {
    if (!actual.ok) return [`${id}: today wrote columns, the new path refused ${actual.status} ${JSON.stringify(actual.body)}`];
    const out: string[] = [];
    for (const k of COLUMN_KEYS) {
      const a = (actual.columns as Record<string, unknown> | undefined)?.[k];
      if (!sameBytes(json(a), golden.columns[k])) out.push(`${id}: column ${k}: golden ${JSON.stringify(golden.columns[k])} != new ${JSON.stringify(a)}`);
    }
    const extra = Object.keys((actual.columns as object) ?? {}).filter((k) => !(COLUMN_KEYS as readonly string[]).includes(k));
    if (extra.length) out.push(`${id}: the new path writes extra columns: ${extra.join(",")}`);
    return out;
  }
  if (actual.ok) return [`${id}: today refused ${golden.status}, the new path wrote`];
  const expected = pathsOnly(golden.body, actor);
  if (actual.status !== golden.status || !sameBytes(json(actual.body), expected)) {
    return [`${id}: refusal: golden ${golden.status} ${JSON.stringify(expected)} != new ${actual.status} ${JSON.stringify(actual.body)}`];
  }
  return [];
}

// ── The new module (sub-agent 1's), loaded only when present ────────────

export const RV2_MODULE_FILE = path.join(ROOT, "lib", "voice", "reception-v2-write.ts");
export const RV2_SKIP_LINE = "skip: reception-v2-write not present (run on the merged branch)";

/** The contract's API (scratchpad rv2-contract.md), typed locally: the module may not exist on this branch. */
export type ReceptionV2Module = {
  planReceptionVoiceV2Write(input: { storedVoiceConfig: unknown; storedColumns: Columns; v1Patch: unknown; actor: Actor }):
    | { ok: true; voiceConfig: unknown; columns: Columns; unchanged: boolean }
    | { ok: false; status: number; body: unknown };
  refreshReceptionVoiceV2(input: { storedVoiceConfig: unknown; nextColumns: Columns }): { voiceConfig: unknown };
};

/**
 * Proving the gates' own sensors before the real module exists: a stand-in
 * module file (outside the repo) named by this variable is loaded in place
 * of lib/voice/reception-v2-write.ts. Never set in CI.
 */
export const RV2_STAND_IN_ENV = "RV2_WRITE_STAND_IN";

/** null ONLY when the module file is absent; any other failure (a throw, a missing export) propagates. */
export async function loadReceptionV2(): Promise<ReceptionV2Module | null> {
  const file = process.env[RV2_STAND_IN_ENV] || RV2_MODULE_FILE;
  if (file !== RV2_MODULE_FILE) console.log(`(sensor proof) loading the stand-in ${path.basename(file)}`);
  if (!existsSync(file)) return null;
  const mod = (await import(pathToFileURL(file).href)) as Partial<ReceptionV2Module>;
  if (typeof mod.planReceptionVoiceV2Write !== "function") throw new Error("reception-v2-write: planReceptionVoiceV2Write is not exported");
  if (typeof mod.refreshReceptionVoiceV2 !== "function") throw new Error("reception-v2-write: refreshReceptionVoiceV2 is not exported");
  return mod as ReceptionV2Module;
}

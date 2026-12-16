// ADMIN-ONLY (VP 16/12, « described admin fields »): reception's admin engine block, as the voice module's
// DESCRIPTORS (components/voice-module/types.ts AdminField: select / text / toggle / action / note). It replaces what
// VoiceAdminFields + VoiceSamplesAdmin drew, from the SAME sources:
//   the engine options + their prices   loadReceptionEngineCosts (GET /api/admin/product-catalogue), withCostLabel,
//                                       engineCostLabel, measuredDetail, pricesNote (lib/admin-engine-cost);
//   GPT-Live's line + price row          loadReceptionGptLive (GET /api/admin/users/<id>/engine), gptLiveUnderSelect,
//                                       re-read after each save (refreshAfterSave: VoiceAdminFields' savedValue dep);
//   the OpenAI model list               loadRealtimeCatalog (lib/use-realtime-catalog.ts, the hook's own load);
//   the samples                          GET /api/voice/samples (admin keys), the shared samples store, and the SAME
//                                       generate loop (generateAllSamples + POST /api/admin/voice-samples/generate).
// Each `adminField` edit → the SAME patch VoiceAdminFields handed onPatch (so mergeClientVoice gives the same voice
// and the form the same PUT body); the « generate » `adminAction` → the SAME request loop, states and sentences.
// Reached ONLY through the dynamic import() inside the loader of ReceptionVoiceModule: its supplier words travel in that
// chunk alone, never in the module or in components/voice-module-adapters/reception.ts.
// The closed union's note carries ONE same-origin link (« Finance », GPT-Live's pointer) and aria-live; the samples
// go in the set's `tail` (drawn last). Accepted loss: the missing-key variable is plain text (no <code>).
// The language hint, fillers and speaking style are the module's own typed controls (adminLanguageHint, …).

import { createTranslator } from "next-intl";

import type { AdminField, AdminFieldSet } from "@/components/voice-module/types";
import { engineCostLabel, measuredDetail, pricesNote, withCostLabel, type AdminLocale, type EngineCost } from "@/lib/admin-engine-cost";
import { GPT_LIVE_ANCHOR, GPT_LIVE_COPY, gptLivePriceLabel, gptLiveUnderSelect, type GptLiveBanner } from "@/lib/gpt-live-copy";
import { loadRealtimeCatalog, type Catalog } from "@/lib/use-realtime-catalog";
import type { Voice } from "@/lib/voice/contract";
import { fieldIdOf } from "@/lib/voice/field-ids";
import { GROK_REASONING, OPENAI_EAGERNESS, OPENAI_NOISE, OPENAI_REASONING, OPENAI_TURN_MODES } from "@/lib/voice-profile";

import { generateAllSamples, type GenerateProgress, type GenerateResponse } from "./generate-samples";
import { ENGINE_SHORT_NAME, loadReceptionEngineCosts, loadReceptionGptLive } from "./reception-engine-costs";
import { ADMIN_ENGINE_OPTIONS, engineOptionOf, engineOptionPatch } from "./voice-admin";
import { SAMPLE_TOTALS, sampleEngineOf } from "./sample-engines";
import { getSamples, loadSamples, subscribeSamples } from "./voice-samples-store";
import type { ClientVoice } from "./voice-client";

const OPTION_KEY: Record<string, string> = {
  "openai-default": "optionOpenaiDefault",
  "openai-2.1": "optionOpenai21",
  gemini: "optionGemini",
  xai: "optionXai",
};

type SampleEngine = "openai" | "gemini" | "xai";
const SAMPLE_ENGINES: readonly SampleEngine[] = ["openai", "gemini", "xai"];
const OVERRIDE_ENGINES = ["openai", "gemini", "xai"] as const;
type EngineKeys = Partial<Record<SampleEngine, { keySet: boolean; env: string; total?: number }>>;
const sampleEngine = (e: string | undefined): SampleEngine => (e === "gemini" || e === "xai" ? e : "openai");

/** The enum selects VoiceAdminFields drew (field id → its values), in its order. */
const ENUMS = {
  openaiTurnMode: OPENAI_TURN_MODES,
  openaiEagerness: OPENAI_EAGERNESS,
  openaiNoiseReduction: OPENAI_NOISE,
  openaiReasoning: OPENAI_REASONING,
  grokReasoning: GROK_REASONING,
} as const;
type EnumField = keyof typeof ENUMS;

/** A loose translator over one namespace (keys are built at run time, as VoiceAdminFields did). */
interface T {
  (key: string, values?: Record<string, string | number>): string;
  has(key: string): boolean;
  markup(key: string, values: Record<string, string | number | ((chunks: string) => string)>): string;
}

/** Q2: an internal voice path → the neutral id a refused save names (lib/voice/field-ids.ts, the one map). */
const withFieldId = (internalPath: string): { fieldId?: string } => {
  const id = fieldIdOf(internalPath);
  return id ? { fieldId: id } : {};
};

export interface ReceptionAdminKitOptions {
  /** The app locale (VoiceAdminFields' useLocale): its words and the prices' format. */
  locale: string;
  /** The page's messages (next-intl useMessages): AdminEngine, AdminVoiceProfile, Voices. Admins are served them. */
  messages: Record<string, unknown>;
  /** The account an admin is viewing: GPT-Live's state is read for it. */
  asUserId: string | null;
  primaryLanguage: string | null;
  /** The voice the form opened with (VoiceAdminFields' openedOption, when no save happened yet). */
  opened: ClientVoice;
  /** Tests: the fetch used for every request (default: fetch). */
  fetchFn?: typeof fetch;
  /** Tests: the catalogue load (default: lib/use-realtime-catalog loadRealtimeCatalog). */
  loadCatalog?: (onCatalog: (c: Catalog) => void) => () => void;
}

export interface ReceptionAdminKit {
  /** The descriptors for the voice on screen and the voice as last saved (undefined = none since the form opened). */
  fields(voice: ClientVoice, saved?: ClientVoice): AdminFieldSet;
  /** One adminField edit → the patch VoiceAdminFields handed onPatch for it; null = no change. */
  patch(id: string, value: string | boolean, voice: ClientVoice): Record<string, unknown> | null;
  /** One adminAction (« Générer les extraits de voix » for an engine). Resolves when the run ends. */
  action(id: string): Promise<void>;
  /** Called on every change of the loaded data (prices, GPT-Live, catalogue, samples, a run's progress). */
  subscribe(listener: () => void): () => void;
  /** After a save (VoiceAdminFields re-read GPT-Live on each new savedValue). */
  refreshAfterSave(): void;
  dispose(): void;
}

export function createReceptionAdminKit(o: ReceptionAdminKitOptions): ReceptionAdminKit {
  const f = o.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const costLocale: AdminLocale = o.locale === "en" || o.locale === "he" ? o.locale : "fr";
  const tr = (namespace: string) => createTranslator({ locale: o.locale, messages: o.messages as never, namespace: namespace as never }) as unknown as T;
  const tE = tr("AdminEngine");
  const tP = tr("AdminVoiceProfile");
  const tVoices = tr("Voices");

  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  let alive = true;
  const set = (fn: () => void) => {
    if (!alive) return;
    fn();
    emit();
  };

  // The engine prices (#670), GPT-Live (#671), the catalogue: the same loads VoiceAdminFields ran on mount.
  let engineCosts: Partial<Record<string, EngineCost | null>> = {};
  void loadReceptionEngineCosts(f).then((c) => set(() => (engineCosts = c ?? {})));
  let gptLive: GptLiveBanner | null = null;
  const readGptLive = () => void loadReceptionGptLive(o.asUserId, f).then((g) => set(() => (gptLive = g)));
  readGptLive();
  let models: string[] = [];
  const stopCatalog = (o.loadCatalog ?? loadRealtimeCatalog)((c) => set(() => (models = c.models.filter((m) => m.provider === "openai").map((m) => m.id))));
  const openedOption = engineOptionOf(o.opened as unknown as Voice);

  // The samples (VoiceSamplesAdmin): the admin keys, the shared store, one run at a time.
  let keys: EngineKeys = {};
  void f("/api/voice/samples", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((b: { admin?: { engines?: EngineKeys } } | null) => {
      if (b?.admin?.engines) set(() => (keys = b.admin!.engines!));
    })
    .catch(() => {});
  const unsubSamples = subscribeSamples(emit);
  let busy: SampleEngine | null = null;
  const progress: Partial<Record<SampleEngine, GenerateProgress>> = {};
  const refusedEnv: Partial<Record<SampleEngine, string>> = {};
  const keysOf = (engine: SampleEngine, s: { byKey: ReadonlyMap<string, string>; stale: ReadonlySet<string> }) =>
    new Set([...s.byKey.keys()].filter((k) => sampleEngineOf(k.split("/")[0]) === engine && !s.stale.has(k)));
  const totalOf = (e: SampleEngine) => keys[e]?.total ?? SAMPLE_TOTALS[e];
  const missingKeyOf = (e: SampleEngine) => (keys[e] && !keys[e]!.keySet ? keys[e]!.env : (refusedEnv[e] ?? null));

  const sampleRows = (voice: ClientVoice): AdminField[] => {
    const first = sampleEngine((voice as { engine?: string }).engine);
    const order = [first, ...SAMPLE_ENGINES.filter((e) => e !== first)];
    const samples = getSamples();
    return order.flatMap((e): AdminField[] => {
      const p = progress[e];
      const total = totalOf(e);
      const existing = p?.done ?? keysOf(e, samples).size;
      const staleCount = [...samples.stale].filter((k) => sampleEngineOf(k.split("/")[0]) === e).length;
      const missingKey = missingKeyOf(e);
      let line = tP("samplesCount", { done: existing, total });
      if (staleCount > 0) line += ` · ${tP("samplesStale", { count: staleCount })}`;
      if (p?.status === "done") line += ` · ${tP("samplesDone")}`;
      if (p?.status === "stuck") line += ` · ${tP("samplesStuck")}`;
      if (p?.status === "error") line += ` · ${tP("samplesError", { error: p.error ?? "" })}`;
      // VoiceSamplesAdmin's button: disabled while a run goes (any engine), without the key, or all ready before any run.
      // The status: this engine running → busy; a finished run → its outcome; no key → error; all ready → done.
      const kind =
        busy === e ? "busy" : p?.status === "done" ? "done" : p?.status === "stuck" || p?.status === "error" || missingKey ? "error" : existing >= total ? "done" : "idle";
      // VoiceSamplesAdmin's button, EXACTLY: disabled={!!busy || !!missingKey || (existing >= total && !progress)}.
      const disabled = !!busy || !!missingKey || (existing >= total && !p);
      const out: AdminField[] = [
        { type: "note", id: `samples.${e}.title`, text: `${tP("samplesTitle")} · ${tP(`engine.${e}`)}` },
        { type: "action", id: `samples.${e}`, label: busy === e ? tP("samplesRunning") : tP("samplesGenerate"), status: { kind, text: line, live: "polite" }, disabled },
      ];
      if (missingKey) out.push({ type: "note", id: `samples.${e}.missingKey`, text: tP.markup("samplesMissingKey", { env: missingKey, k: (c) => c }), role: "note", tone: "warningStrong" });
      for (const fl of p?.failed ?? [])
        out.push({
          type: "note",
          id: `samples.${e}.failed.${fl.voiceId}/${fl.style}/${fl.language}`,
          text: `${fl.label ?? tVoices("custom")} · ${fl.style} · ${fl.language.toUpperCase()} — ${fl.error}`,
          // VoiceSamplesAdmin: the failures' list is role="status", red.
          role: "status",
          tone: "danger",
        });
      return out;
    });
  };

  const enumSelect = (field: EnumField, value: string): AdminField => ({
    type: "select",
    id: field,
    ...withFieldId(`advanced.${field}`),
    label: tP(`fields.${field}.label`),
    value,
    options: ENUMS[field].map((v) => ({ value: v, label: tP.has(`options.${field}.${v}`) ? tP(`options.${field}.${v}`) : v })),
  });

  const fields = (voice: ClientVoice, saved?: ClientVoice): AdminFieldSet => {
    const value = voice as unknown as Voice;
    const a: Voice["advanced"] & { servedModel?: string } = value.advanced;
    const onOpenai = value.engine === "auto" || value.engine === "openai";
    // VP 16/12: a stored retiring id is shown as « stored: <id> · served: <latest> » (the server's servedModel,
    // lib/voice/store.ts voiceForViewer). Only while the model on screen is still the one the server computed it
    // for (as opened / last saved): a model picked since then has no served value yet, so no stale pair is shown.
    const ref = ((saved ?? o.opened) as unknown as ClientVoice).advanced;
    const servedPair =
      onOpenai && typeof a.model === "string" && a.servedModel !== undefined && a.servedModel !== a.model && ref.model === a.model && ref.servedModel === a.servedModel
        ? tE("storedServed", { stored: a.model, served: a.servedModel })
        : null;
    const option = engineOptionOf(value);
    const savedOption = saved ? engineOptionOf(saved as unknown as Voice) : openedOption;
    const liveLine = gptLiveUnderSelect({ gptLive, asUserId: o.asUserId, option, savedOption });
    const costOf = (id: string) => (Object.prototype.hasOwnProperty.call(engineCosts, id) ? { cost: engineCosts[id] } : {});
    const engineOptions: Array<{ id: string; label: string; cost?: EngineCost | null }> = [
      ...ADMIN_ENGINE_OPTIONS.map((x) => ({ id: x.id as string, label: tE.has(OPTION_KEY[x.id]) ? tE(OPTION_KEY[x.id]) : x.label, ...costOf(x.id) })),
      ...(option === "custom" ? [{ id: "custom", label: servedPair ?? tE("optionCustom", { model: a.model ?? "" }), ...costOf("custom") }] : []),
    ];
    const priced = engineOptions.some((x) => "cost" in x && x.cost !== undefined);
    const note = pricesNote(engineOptions.map((x) => x.cost), costLocale);

    const out: AdminField[] = [
      {
        type: "select",
        id: "engine",
        // Q2: the neutral field id a refused save names (the module shows its sentence on this field).
        fieldId: "engine",
        label: tE("label"),
        value: option,
        options: engineOptions.map((x) => ({ value: x.id, label: withCostLabel(x.label, x.cost, costLocale, "short") })),
      },
    ];
    if (priced) {
      for (const x of engineOptions.filter((y) => "cost" in y && y.cost !== undefined && y.id in ENGINE_SHORT_NAME)) {
        const detail = measuredDetail(x.cost, costLocale);
        out.push({
          type: "note",
          id: `price.${x.id}`,
          text: `${ENGINE_SHORT_NAME[x.id as keyof typeof ENGINE_SHORT_NAME]} ${engineCostLabel(x.cost, costLocale, "compact")}${detail !== null ? ` · ${detail}` : ""}`,
        });
      }
      if (gptLive) out.push({ type: "note", id: "price.openai-live", text: `${GPT_LIVE_COPY.name} ${gptLivePriceLabel(gptLive.cost, costLocale)}` });
      // #670: « Finance » links to the viewed account's Finance page (plain without an account), as VoiceAdminFields.
      out.push(
        note.finance !== null && o.asUserId
          ? { type: "note", id: "prices-note", text: note.before, link: { href: `/admin/users/${encodeURIComponent(o.asUserId)}/finance`, label: note.finance }, after: note.after }
          : { type: "note", id: "prices-note", text: `${note.before}${note.finance ?? ""}${note.after}` },
      );
    }
    if (liveLine && o.asUserId) {
      // #671: ONE line, announced (aria-live polite); the pointer links to the account page's switch.
      out.push(
        liveLine === "pointer"
          ? { type: "note", id: "gpt-live.pointer", text: `${GPT_LIVE_COPY.pointer} `, link: { href: `/admin/users/${encodeURIComponent(o.asUserId)}#${GPT_LIVE_ANCHOR}`, label: GPT_LIVE_COPY.pointerLink }, live: "polite" }
          : { type: "note", id: `gpt-live.${liveLine}`, text: liveLine === "leaving" ? GPT_LIVE_COPY.leaving : GPT_LIVE_COPY.notice, live: "polite" },
      );
    }
    out.push({ type: "note", id: "changes-voice", text: tE("changesVoice") });
    if (value.engine === "xai" && o.primaryLanguage === "he") out.push({ type: "note", id: "xai-hebrew", text: tE("xaiHebrewWarning"), role: "note", tone: "warning" });
    if (onOpenai && models.length > 0) {
      out.push({
        type: "select",
        id: "model",
        fieldId: "advanced.model",
        label: tE("advancedModel"),
        value: a.model ?? "",
        // The stored retiring id stays selected (never rewritten): its option reads « stored · served », listed even
        // when the catalogue no longer offers it.
        options: [
          { value: "", label: tP("none") },
          ...(servedPair !== null && !models.includes(a.model as string) ? [{ value: a.model as string, label: servedPair }] : []),
          ...models.map((m) => ({ value: m, label: servedPair !== null && m === a.model ? servedPair : m })),
        ],
      });
    }
    for (const eng of OVERRIDE_ENGINES) {
      out.push({ type: "text", id: `voiceOverride.${eng}`, ...withFieldId("advanced.voiceOverrides"), label: `${tP("fields.voiceOverrides.label")} · ${tP(`engine.${eng}`)}`, value: a.voiceOverrides[eng] ?? "", maxLength: 40 });
    }
    if (onOpenai) {
      out.push(enumSelect("openaiTurnMode", a.openaiTurnMode));
      if (a.openaiTurnMode === "semantic_vad") out.push(enumSelect("openaiEagerness", a.openaiEagerness));
      out.push(enumSelect("openaiNoiseReduction", a.openaiNoiseReduction));
      out.push(enumSelect("openaiReasoning", a.openaiReasoning));
    }
    if (value.engine === "xai") out.push(enumSelect("grokReasoning", a.grokReasoning));
    // The samples: LAST in the developer panel (after our limits + speed), as VoiceBrick level 3 drew them.
    return { fields: out, tail: sampleRows(voice) };
  };

  const patch = (id: string, v: string | boolean, voice: ClientVoice): Record<string, unknown> | null => {
    const a = (voice as unknown as Voice).advanced;
    if (id === "engine") {
      // VoiceAdminFields: if (id !== "custom") onPatch(engineOptionPatch(id)).
      if (typeof v !== "string" || v === "custom" || !ADMIN_ENGINE_OPTIONS.some((x) => x.id === v)) return null;
      return engineOptionPatch(v as (typeof ADMIN_ENGINE_OPTIONS)[number]["id"]);
    }
    if (id === "model") return typeof v === "string" ? { advanced: { model: v || null } } : null;
    if (id.startsWith("voiceOverride.")) {
      const eng = id.slice("voiceOverride.".length) as (typeof OVERRIDE_ENGINES)[number];
      if (!OVERRIDE_ENGINES.includes(eng) || typeof v !== "string") return null;
      const next = { ...a.voiceOverrides };
      if (v.trim()) next[eng] = v.trim();
      else delete next[eng];
      return { advanced: { voiceOverrides: next } };
    }
    if (id in ENUMS) {
      const field = id as EnumField;
      return typeof v === "string" && (ENUMS[field] as readonly string[]).includes(v) ? { advanced: { [field]: v } } : null;
    }
    return null;
  };

  const action = async (id: string): Promise<void> => {
    const m = /^samples\.(openai|gemini|xai)$/.exec(id);
    if (!m) return;
    const engine = m[1] as SampleEngine;
    if (busy || missingKeyOf(engine)) return;
    set(() => (busy = engine));
    try {
      await generateAllSamples({
        total: totalOf(engine),
        existing: async () => {
          await loadSamples(f, true);
          return keysOf(engine, getSamples());
        },
        post: async () => {
          // OpenAI is the endpoint's default (no engine parameter).
          const qs = engine === "openai" ? "" : `&engine=${engine}`;
          const res = await f(`/api/admin/voice-samples/generate?limit=6${qs}`, { method: "POST" });
          const json = (await res.json().catch(() => null)) as (GenerateResponse & { error?: string; env?: string }) | null;
          if (res.status === 400 && json?.error === "missing_key" && json.env) set(() => (refusedEnv[engine] = json.env!));
          return { ok: res.ok, status: res.status, body: res.ok ? json : null };
        },
        onProgress: (p) => set(() => (progress[engine] = p)),
      });
    } finally {
      set(() => (busy = null));
    }
  };

  return {
    fields,
    patch,
    action,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    refreshAfterSave: readGptLive,
    dispose() {
      alive = false;
      stopCatalog();
      unsubSamples();
      listeners.clear();
    },
  };
}

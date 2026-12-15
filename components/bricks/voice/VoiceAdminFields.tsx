"use client";

/**
 * Voice brick — ADMIN-ONLY level-3 parts, loaded with next/dynamic from
 * VoiceBrick for admins only; copy in the admin namespaces (AdminEngine,
 * AdminVoiceProfile), so supplier names never reach a tenant's browser.
 *   VoiceAdminFields  — engine + model, then the engine-dependent settings
 *                       (shown FIRST in "Developer settings": most consequential);
 *   VoiceSamplesAdmin — the voice samples + "Generate" (shown LAST: maintenance).
 */

import { useEffect, useId, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import { AdminBadge } from "@/app/[locale]/dashboard/config/shared-ui";
import {
  GROK_REASONING,
  LANGUAGE_HINTS,
  OPENAI_EAGERNESS,
  OPENAI_NOISE,
  OPENAI_REASONING,
  OPENAI_TURN_MODES,
} from "@/lib/voice-profile";
import type { Voice } from "@/lib/voice/contract";
import { useRealtimeCatalog } from "@/lib/use-realtime-catalog";

import type { ClientVoice } from "./voice-client";

import { ADMIN_ENGINE_OPTIONS, engineOptionOf, engineOptionPatch } from "./voice-admin";
import { anyCostKey, pricesNote, engineCostLabel, measuredDetail, withCostLabel, type AdminLocale, type EngineCost } from "@/lib/admin-engine-cost";
import { ENGINE_SHORT_NAME, loadReceptionEngineCosts, loadReceptionGptLive } from "./reception-engine-costs";
import { GPT_LIVE_ANCHOR, GPT_LIVE_COPY, gptLivePriceLabel, gptLiveUnderSelect, type GptLiveBanner } from "@/lib/gpt-live-copy";
import { generateAllSamples, type GenerateProgress, type GenerateResponse } from "./generate-samples";
import { getSamples, loadSamples, subscribeSamples } from "./voice-samples-store";
import { ANY_MODEL, DEFAULT_ENGINE_LANGUAGES } from "@/lib/engine-languages";
import { defaultEngineSampleCount } from "@/lib/voice/sample-plans";
import { catalogueIdOfSlug } from "@/lib/voice/voice-label";

const OPTION_KEY: Record<string, string> = {
  "openai-default": "optionOpenaiDefault",
  "openai-2.1": "optionOpenai21",
  gemini: "optionGemini",
  xai: "optionXai",
};

const SELECT =
  "min-h-11 w-full rounded-xl border border-[#e2e8f0] bg-white px-3 text-sm text-[#18181b] focus:border-[#0e7490] focus:outline-none focus:ring-2 focus:ring-[#0e7490]/20";

export function VoiceAdminFields({
  value: served,
  onPatch,
  primaryLanguage,
  asUserId = null,
  engineCosts: givenCosts,
  gptLive: givenGptLive,
  savedValue,
  fetchFn,
}: {
  /** #671: the voice as last SAVED (VoiceBrick `savedValue`): the GPT-Live state is re-read after each save. */
  savedValue?: ClientVoice;
  /**
   * #671: the viewed account's GPT-Live state (switched on the account page).
   * Given (tests / captures) → used as is; else fetched HERE for `asUserId`
   * (admin branch only, ./reception-engine-costs.ts). null / no account →
   * nothing GPT-Live under the select.
   */
  gptLive?: GptLiveBanner | null;
  /** The account an admin is viewing (/admin/users/<id>/…): « Finance » under the select links to its Finance page. */
  asUserId?: string | null;
  /**
   * Issue #670: each engine option's per-minute cost (EngineCost), keyed by
   * option id. Given (tests / captures) → used as is; else fetched HERE, the
   * admin branch only (./reception-engine-costs.ts: the catalogue's reception
   * options' `cost`). A key absent → no price; null → « prix inconnu »; no
   * key / a failed fetch → no price and no line under the select.
   */
  engineCosts?: Partial<Record<string, EngineCost | null>>;
  /** Tests: the fetch used for the costs. */
  fetchFn?: typeof fetch;
  /** Admins are served the full voice (voiceForViewer). */
  value: ClientVoice;
  onPatch: (patch: Record<string, unknown>) => void;
  primaryLanguage: string | null;
}) {
  const value = served as Voice;
  // The live model catalog names suppliers: fetched here, admin-only code.
  const catalogModels = useRealtimeCatalog().models;
  const tE = useTranslations("AdminEngine");
  const tP = useTranslations("AdminVoiceProfile");
  const appLocale = useLocale();
  const costLocale: AdminLocale = appLocale === "en" || appLocale === "he" ? appLocale : "fr";
  // Admin-only component (VoiceBrick renders it for isAdmin only): the costs fetch lives here, never in shared code.
  const [fetchedCosts, setFetchedCosts] = useState<Partial<Record<string, EngineCost | null>> | null>(null);
  useEffect(() => {
    if (givenCosts) return;
    let live = true;
    void loadReceptionEngineCosts(fetchFn).then((c) => {
      if (live) setFetchedCosts(c);
    });
    return () => {
      live = false;
    };
  }, [givenCosts, fetchFn]);
  const engineCosts = givenCosts ?? fetchedCosts ?? {};
  const [fetchedLive, setFetchedLive] = useState<GptLiveBanner | null>(null);
  useEffect(() => {
    if (givenGptLive !== undefined) return;
    let live = true;
    void loadReceptionGptLive(asUserId, fetchFn).then((g) => {
      if (live) setFetchedLive(g);
    });
    return () => {
      live = false;
    };
    // savedValue: a new object after each save → re-read (the save may have left GPT-Live).
  }, [givenGptLive, asUserId, fetchFn, savedValue]);
  const gptLive = givenGptLive !== undefined ? givenGptLive : fetchedLive;
  const a = value.advanced;
  const option = engineOptionOf(value);
  // #671: the SAVED option (the last save, else the one the form opened with); the select differing = leaving GPT-Live on save.
  const [openedOption] = useState(option);
  const savedOption = savedValue ? engineOptionOf(savedValue as Voice) : openedOption;
  const liveLine = gptLiveUnderSelect({ gptLive, asUserId, option, savedOption });
  const costOf = (id: string) => (Object.prototype.hasOwnProperty.call(engineCosts, id) ? { cost: engineCosts[id] } : {});
  const engineOptions = [
    ...ADMIN_ENGINE_OPTIONS.map((o) => ({ id: o.id, label: tE.has(OPTION_KEY[o.id]) ? tE(OPTION_KEY[o.id]) : o.label, ...costOf(o.id) })),
    ...(option === "custom" ? [{ id: "custom", label: tE("optionCustom", { model: value.advanced.model ?? "" }), ...costOf("custom") }] : []),
  ];
  // #675: the CHOSEN option's measured sample (« 12 appels, 41,5 min ») at the end of the line; null for every other cost.
  // #691: the line under the select explains only the labels on screen (VP 15/12).
  const note = pricesNote(engineOptions.map((o) => (o as { cost?: unknown }).cost), costLocale);
  const adv = (patch: Partial<Voice["advanced"]>) => onPatch({ advanced: patch });
  const onOpenai = value.engine === "auto" || value.engine === "openai";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <h4 className="text-sm font-semibold text-[#18181b]">{tP("title")}</h4>
        <AdminBadge size="xs" />
      </div>

      <Select
        label={tE("label")}
        value={option}
        onChange={(id) => {
          if (id !== "custom") onPatch(engineOptionPatch(id as (typeof ADMIN_ENGINE_OPTIONS)[number]["id"]));
        }}
        priced={costLocale}
        options={engineOptions}
      />
      {/* #684: the compact price list (one row per priced engine, the options' order, the same `cost` + formatter),
          before the line; only on a priced response. A row wraps its price under the name rather than overflow at 390. */}
      {anyCostKey(engineOptions) && (
        <ul data-engine-price-list className="-mt-2 flex flex-col gap-0.5 text-xs text-[#18181b]">
          {engineOptions
            .filter((o) => "cost" in o && o.cost !== undefined && o.id in ENGINE_SHORT_NAME)
            .map((o) => (
              <li key={o.id} data-engine-price={o.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0 font-medium">{ENGINE_SHORT_NAME[o.id as keyof typeof ENGINE_SHORT_NAME]}</span>
                <span className="min-w-0 text-[#475569]">
                  {engineCostLabel((o as { cost?: unknown }).cost, costLocale, "compact")}
                  {/* #691 (VP 15/12): a measured row carries ITS sample, small, under its price. */}
                  {measuredDetail((o as { cost?: unknown }).cost, costLocale) !== null && (
                    <span data-measured-detail className="block text-[11px] text-[#64748b]">
                      {measuredDetail((o as { cost?: unknown }).cost, costLocale)}
                    </span>
                  )}
                </span>
              </li>
            ))}
          {/* #671: GPT-Live's price with the others (the server's cost, the same formatter); not a select option. */}
          {gptLive && (
            <li key="openai-live" data-engine-price="openai-live" className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
              <span className="min-w-0 font-medium">{GPT_LIVE_COPY.name}</span>
              <span className="min-w-0 text-[#475569]">
                {gptLivePriceLabel(gptLive.cost, costLocale)}
              </span>
            </li>
          )}
        </ul>
      )}
      {/* #670: the line under the select (engine only, "dès ≈" = audio only, the real cost in Finance), only on a priced response. */}
      {anyCostKey(engineOptions) && (
        <p data-prices-note className="-mt-2 text-xs text-[#475569]">
          {note.before}
          {note.finance !== null &&
            (asUserId ? (
              <Link href={`/admin/users/${encodeURIComponent(asUserId)}/finance`} className="font-semibold text-[#0e7490] underline underline-offset-2">
                {note.finance}
              </Link>
            ) : (
              note.finance
            ))}
          {note.after}
        </p>
      )}
      {/* #671: ONE GPT-Live line, admin only: off → the pointer to the account page's switch; on → the notice;
          on + the select changed → leaving it on save, said at that moment (polite live region). */}
      {liveLine && asUserId && (
        <p data-gpt-live-under-select aria-live="polite" className="-mt-2 text-xs text-[#475569]">
          {liveLine === "pointer" ? (
            <>
              {GPT_LIVE_COPY.pointer}{" "}
              <Link href={`/admin/users/${encodeURIComponent(asUserId)}#${GPT_LIVE_ANCHOR}`} className="font-semibold text-[#0e7490] underline underline-offset-2">
                {GPT_LIVE_COPY.pointerLink}
              </Link>
            </>
          ) : liveLine === "leaving" ? (
            <span data-gpt-live-leaving className="font-semibold text-[#b45309]">
              {GPT_LIVE_COPY.leaving}
            </span>
          ) : (
            <span data-gpt-live-notice>{GPT_LIVE_COPY.notice}</span>
          )}
        </p>
      )}
      {/* V8e: an engine change moves the account's voice to its closest equivalent. */}
      <p className="-mt-2 text-xs text-[#475569]">{tE("changesVoice")}</p>
      {value.engine === "xai" && primaryLanguage === "he" && (
        <p role="note" className="text-xs font-semibold text-[#b45309]">
          {tE("xaiHebrewWarning")}
        </p>
      )}

      {onOpenai && catalogModels.length > 0 && (
        <Select
          label={tE("advancedModel")}
          value={a.model ?? ""}
          onChange={(model) => adv({ model: model || null })}
          options={[
            { id: "", label: tP("none") },
            // "none" = OpenAI's default (the latest offered model); the legacy default id is
            // never listed (filtered server-side, app/api/realtime/catalog).
            ...catalogModels.filter((m) => m.provider === "openai").map((m) => ({ id: m.id, label: m.id })),
          ]}
        />
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {(["openai", "gemini", "xai"] as const).map((eng) => (
          <TextField
            key={eng}
            label={`${tP("fields.voiceOverrides.label")} · ${tP(`engine.${eng}`)}`}
            value={a.voiceOverrides[eng] ?? ""}
            maxLength={40}
            onChange={(v) => {
              const next = { ...a.voiceOverrides };
              if (v.trim()) next[eng] = v.trim();
              else delete next[eng];
              adv({ voiceOverrides: next });
            }}
          />
        ))}
      </div>

      {onOpenai && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <EnumSelect field="openaiTurnMode" options={OPENAI_TURN_MODES} value={a.openaiTurnMode} onChange={(v) => adv({ openaiTurnMode: v as Voice["advanced"]["openaiTurnMode"] })} />
          {a.openaiTurnMode === "semantic_vad" && (
            <EnumSelect field="openaiEagerness" options={OPENAI_EAGERNESS} value={a.openaiEagerness} onChange={(v) => adv({ openaiEagerness: v as Voice["advanced"]["openaiEagerness"] })} />
          )}
          <EnumSelect field="openaiNoiseReduction" options={OPENAI_NOISE} value={a.openaiNoiseReduction} onChange={(v) => adv({ openaiNoiseReduction: v as Voice["advanced"]["openaiNoiseReduction"] })} />
          <EnumSelect field="openaiReasoning" options={OPENAI_REASONING} value={a.openaiReasoning} onChange={(v) => adv({ openaiReasoning: v as Voice["advanced"]["openaiReasoning"] })} />
        </div>
      )}
      {value.engine === "xai" && (
        <EnumSelect field="grokReasoning" options={GROK_REASONING} value={a.grokReasoning} onChange={(v) => adv({ grokReasoning: v as Voice["advanced"]["grokReasoning"] })} />
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <EnumSelect field="languageHint" options={LANGUAGE_HINTS} value={a.languageHint} onChange={(v) => adv({ languageHint: v as Voice["advanced"]["languageHint"] })} />
        <Select
          label={tP("fields.fillers.label")}
          value={a.fillers ? "on" : "off"}
          onChange={(v) => adv({ fillers: v === "on" })}
          options={[
            { id: "on", label: tP("on") },
            { id: "off", label: tP("off") },
          ]}
        />
      </div>

      <TextField
        label={tP("fields.speakingStyle.label")}
        value={a.speakingStyle}
        maxLength={300}
        multiline
        onChange={(speakingStyle) => adv({ speakingStyle })}
      />
    </div>
  );

  function EnumSelect({
    field,
    options,
    value: v,
    onChange,
  }: {
    field: string;
    options: readonly string[];
    value: string;
    onChange: (v: string) => void;
  }) {
    return (
      <Select
        label={tP(`fields.${field}.label`)}
        value={v}
        onChange={onChange}
        options={options.map((o) => ({ id: o, label: tP.has(`options.${field}.${o}`) ? tP(`options.${field}.${o}`) : o }))}
      />
    );
  }
}

function Select({
  label,
  value,
  onChange,
  options,
  priced,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** An option's optional server `cost` (EngineCost): shown only on a priced select. */
  options: Array<{ id: string; label: string; cost?: EngineCost | null }>;
  /** Set (the admin's locale) → each option reads « name — its cost » (absent cost → « prix inconnu »). */
  priced?: AdminLocale;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-xs font-semibold text-[#18181b]">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={`mt-1 ${SELECT}`}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {priced ? withCostLabel(o.label, o.cost, priced, "short") : o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
  maxLength,
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  maxLength: number;
  multiline?: boolean;
}) {
  const id = useId();
  const cls =
    "mt-1 w-full rounded-xl border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#18181b] focus:border-[#0e7490] focus:outline-none focus:ring-2 focus:ring-[#0e7490]/20";
  return (
    <div>
      <label htmlFor={id} className="text-xs font-semibold text-[#18181b]">
        {label}
      </label>
      {multiline ? (
        <textarea id={id} value={value} maxLength={maxLength} rows={3} onChange={(e) => onChange(e.target.value)} className={cls} />
      ) : (
        <input id={id} value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} className={`${cls} min-h-11`} />
      )}
    </div>
  );
}

type SampleEngine = "openai" | "gemini" | "xai";
const SAMPLE_ENGINES: readonly SampleEngine[] = ["openai", "gemini", "xai"];
/**
 * Samples per engine under the DEFAULT engine language table, the fallback
 * when the server does not say (the server's `total` follows the stored
 * table and the samples' render model, read server-side). The default table
 * lists OpenAI under ANY_MODEL only, so the model does not change this count.
 * OpenAI: 6 voices × 4 styles × fr/he/en (72). Gemini and Grok
 * (V8c): the six recommended voices, "warm" only, fr/en (12 each) — mirror
 * of lib/voice/engine-samples.ts (server-only), pinned by a test.
 */
export const SAMPLE_TOTALS: Record<SampleEngine, number> = { openai: defaultEngineSampleCount(DEFAULT_ENGINE_LANGUAGES, ANY_MODEL), gemini: 12, xai: 12 };
/** Which engine a listed sample belongs to: our ids 2xx = Gemini, 3xx = Grok; OpenAI keys are voice names. */
export const sampleEngineOf = (voiceId: string): SampleEngine => {
  // The listed samples name a voice by SLUG (#666): its block, through the name map (no supplier name).
  const id = /^voice-\d+$/.test(voiceId) ? voiceId : (catalogueIdOfSlug(voiceId) ?? "");
  return id.startsWith("voice-2") ? "gemini" : id.startsWith("voice-3") ? "xai" : "openai";
};
const engineOf = (e: string | undefined): SampleEngine => (e === "gemini" || e === "xai" ? e : "openai");

/** GET /api/voice/samples, admin response: per engine, whether its key is set and which variable to set (never a value). */
type EngineKeys = Partial<Record<SampleEngine, { keySet: boolean; env: string; total?: number }>>;

/**
 * Admin: the voice samples block, last in "Developer settings" (maintenance,
 * not a setting). One row per engine, the account's engine first.
 */
export function VoiceSamplesAdmin({ engine }: { engine?: string }) {
  const first = engineOf(engine);
  const order = [first, ...SAMPLE_ENGINES.filter((e) => e !== first)];
  const [keys, setKeys] = useState<EngineKeys>({});
  // Only one engine renders at a time (each pass calls a paid TTS API).
  const [busy, setBusy] = useState<SampleEngine | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/voice/samples", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { admin?: { engines?: EngineKeys } } | null) => {
        if (live && b?.admin?.engines) setKeys(b.admin.engines);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <AdminBadge size="xs" />
      </div>
      {order.map((e) => (
        <GenerateSamples key={e} engine={e} keyInfo={keys[e]} busy={busy} setBusy={setBusy} />
      ))}
    </div>
  );
}

/** Admin: render every missing Listen sample of ONE engine, with its own count; safe to re-click. */
function GenerateSamples({
  engine,
  keyInfo,
  busy,
  setBusy,
}: {
  engine: SampleEngine;
  /** Absent: the server didn't say (older server) — the button stays usable. */
  keyInfo?: { keySet: boolean; env: string; total?: number };
  busy: SampleEngine | null;
  setBusy: (e: SampleEngine | null) => void;
}) {
  const tP = useTranslations("AdminVoiceProfile");
  const tVoices = useTranslations("Voices");
  const samples = useSyncExternalStore(subscribeSamples, getSamples, getSamples);
  const [progress, setProgress] = useState<GenerateProgress | null>(null);
  // The generate route's own "missing_key" answer (the key went missing after the page loaded).
  const [refusedEnv, setRefusedEnv] = useState<string | null>(null);
  const running = busy === engine;
  const total = keyInfo?.total ?? SAMPLE_TOTALS[engine];
  // Ready = listed AND rendered on today's model: a stale sample (another model) still plays but is to re-render.
  const keysOf = (s: { byKey: ReadonlyMap<string, string>; stale: ReadonlySet<string> }) =>
    new Set([...s.byKey.keys()].filter((k) => sampleEngineOf(k.split("/")[0]) === engine && !s.stale.has(k)));
  const staleCount = [...samples.stale].filter((k) => sampleEngineOf(k.split("/")[0]) === engine).length;
  const existing = progress?.done ?? keysOf(samples).size;
  const missingKey = keyInfo && !keyInfo.keySet ? keyInfo.env : refusedEnv;

  const run = async () => {
    if (busy || missingKey) return;
    setBusy(engine);
    try {
      await generateAllSamples({
        total,
        existing: async () => {
          await loadSamples(fetch, true);
          return keysOf(getSamples());
        },
        post: async () => {
          // OpenAI is the endpoint's default (no engine parameter).
          const qs = engine === "openai" ? "" : `&engine=${engine}`;
          const res = await fetch(`/api/admin/voice-samples/generate?limit=6${qs}`, { method: "POST" });
          const json = (await res.json().catch(() => null)) as (GenerateResponse & { error?: string; env?: string }) | null;
          if (res.status === 400 && json?.error === "missing_key" && json.env) setRefusedEnv(json.env);
          return { ok: res.ok, status: res.status, body: res.ok ? json : null };
        },
        onProgress: setProgress,
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-xl border border-[#e2e8f0] bg-white p-3">
      {/* Same layout on every engine row: button below on phone, on the right from sm (never wrapped by text length). */}
      <div data-samples-row className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 sm:flex-1">
          <p className="text-xs font-semibold text-[#18181b]">
            {tP("samplesTitle")} · {tP(`engine.${engine}`)}
          </p>
          <p className="mt-0.5 text-xs text-[#475569]" aria-live="polite">
            {tP("samplesCount", { done: existing, total })}
            {staleCount > 0 && ` · ${tP("samplesStale", { count: staleCount })}`}
            {progress?.status === "done" && ` · ${tP("samplesDone")}`}
            {progress?.status === "stuck" && ` · ${tP("samplesStuck")}`}
            {progress?.status === "error" && ` · ${tP("samplesError", { error: progress.error ?? "" })}`}
          </p>
          {missingKey && (
            <p role="note" className="mt-1 text-xs font-semibold text-[#92400e]">
              {tP.rich("samplesMissingKey", { env: missingKey, k: (c) => <code dir="ltr" className="font-mono">{c}</code> })}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void run()}
          disabled={!!busy || !!missingKey || (existing >= total && !progress)}
          aria-busy={running}
          className="min-h-11 shrink-0 cursor-pointer rounded-xl bg-gradient-to-br from-[#be185d] to-[#db2777] px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0e7490] focus-visible:ring-offset-2"
        >
          {running ? tP("samplesRunning") : tP("samplesGenerate")}
        </button>
      </div>
      {progress && progress.failed.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-[#b91c1c]" role="status">
          {progress.failed.map((f) => (
            <li key={`${f.voiceId}/${f.style}/${f.language}`}>
              {/* The server's label (OUR name, #666); « Voix personnalisée » only for a value no catalogue voice matches. */}
              <span data-sample-failure-voice>{f.label ?? tVoices("custom")}</span> · {f.style} · {f.language.toUpperCase()} — {f.error}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

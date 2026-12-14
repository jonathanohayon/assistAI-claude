// Voice samples (V7) — SERVER-ONLY: storage + rendering (default engine;
// Gemini / Grok voices by our catalogue id since V8c).
//
// OpenAI samples are rendered on the offered latest model (read:
// lib/voice/sample-model.ts sampleRenderModel()) and KEYED BY IT: each row
// records its render_model. A row on another (or an unknown, NULL) model is
// STALE: still served (no silence), shown stale to the admin, and re-rendered
// + REPLACED by the admin's next generate run. Nothing here renders on a
// read: only generateMissing* (the admin route, an explicit click) calls a
// renderer. Each completed OpenAI render records ONE admin-only usage event
// (SAMPLE_RENDER_USAGE_EVENT): the tokens response.done reports, the model,
// the sample key; a logging failure never fails the render.

import { and, eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { voiceSamples } from "@/lib/db/schema";
import { renderOpenerAudio, type RenderUsage } from "@/lib/greeting-render";
import { logEvent } from "@/lib/logger";
import { VOICE_STYLE_PRESETS } from "@/lib/voice/contract";
import type { EngineLanguages } from "@/lib/engine-languages";
import type { VoiceStyle } from "@/lib/voice/public";
import { engineSamplePlan, renderEngineSample, type SampleEngine } from "@/lib/voice/engine-samples";
import { sampleIsStale } from "@/lib/voice/sample-engines";
import { sampleRenderModel } from "@/lib/voice/sample-model";
import { defaultEngineSamplePlan } from "@/lib/voice/default-sample-plan";
import { SAMPLE_TEXT, VOICE_SAMPLE_VERSION, type SampleKey } from "@/lib/voice/samples";

/** How the default engine is asked to read a sample: the style's own tuning. */
export function sampleRendering(k: SampleKey): { text: string; tone?: string; speed?: number } {
  const p = VOICE_STYLE_PRESETS[k.style].openai;
  return {
    text: SAMPLE_TEXT[k.language],
    ...(p.instruction ? { tone: p.instruction } : {}),
    ...(p.speedFactor !== 1 ? { speed: p.speedFactor } : {}),
  };
}

/** A stored sample: its key, when it was rendered, and on which model (NULL = unknown / older, or a Gemini / Grok sample). */
export type StoredSampleKey = SampleKey & { createdAt: Date; renderModel: string | null };

export async function availableSampleKeys(): Promise<StoredSampleKey[]> {
  const rows = await db
    .select({
      voiceId: voiceSamples.voiceId,
      style: voiceSamples.style,
      language: voiceSamples.language,
      createdAt: voiceSamples.createdAt,
      renderModel: voiceSamples.renderModel,
    })
    .from(voiceSamples)
    .where(eq(voiceSamples.version, VOICE_SAMPLE_VERSION));
  return rows as StoredSampleKey[];
}

export async function getSample(k: SampleKey) {
  const [row] = await db
    .select({ audioPcm: voiceSamples.audioPcm, sampleRate: voiceSamples.sampleRate })
    .from(voiceSamples)
    .where(
      and(
        eq(voiceSamples.voiceId, k.voiceId),
        eq(voiceSamples.style, k.style),
        eq(voiceSamples.language, k.language),
        eq(voiceSamples.version, VOICE_SAMPLE_VERSION),
      ),
    )
    .limit(1);
  return row ?? null;
}

export interface GenerateResult {
  generated: number;
  failed: Array<SampleKey & { error: string }>;
  remaining: number;
}

/** What a generate pass renders: the plan under `table`, optionally only some styles. */
export interface GenerateScope {
  /** The engine language table in force (the plans are plan(table)). */
  table: EngineLanguages;
  /** Only these styles (e.g. ["warm"]); absent = every style of the plan. */
  styles?: readonly VoiceStyle[];
}

type Render = (k: SampleKey) => Promise<{ pcm: Buffer; sampleRate: number; usage?: RenderUsage }>;

/** The admin-only event of one completed OpenAI sample render ("realtime_provider_": admin-only by prefix, lib/engine-visibility.ts). */
export const SAMPLE_RENDER_USAGE_EVENT = "realtime_provider_sample_render_usage";

/** What one completed render records: the sample key, the model, the tokens (null when response.done carried none). */
export interface SampleRenderUsageRecord {
  sample: string;
  model: string;
  version: number;
  usage: RenderUsage | null;
}

/** The live usage sink: one admin-only event (no prompt text, no secrets). */
export async function logSampleRenderUsage(r: SampleRenderUsageRecord): Promise<void> {
  await logEvent({
    source: "admin",
    event: SAMPLE_RENDER_USAGE_EVENT,
    message: `Voice sample rendered on ${r.model}: token usage recorded.`,
    level: "info",
    userId: null,
    metadata: { sample: r.sample, model: r.model, version: r.version, usage: r.usage },
  });
}

/**
 * The renderers the generate route uses. The ONLY place a provider is called
 * from; tests replace members with fakes (and restore them after). `logUsage`
 * records each completed OpenAI render's usage (fail-open).
 */
export const sampleRenderDeps: {
  openai: typeof renderOpenerAudio;
  engine: Render;
  logUsage: (r: SampleRenderUsageRecord) => Promise<void> | void;
} = {
  openai: renderOpenerAudio,
  engine: renderEngineSample,
  logUsage: logSampleRenderUsage,
};

/** Records a completed render's usage. NEVER throws, never rejects: a logging failure never fails a render. */
async function recordUsage(r: SampleRenderUsageRecord): Promise<void> {
  try {
    await sampleRenderDeps.logUsage(r);
  } catch (e) {
    console.warn(`[voice-samples] usage logging failed (${e instanceof Error ? e.constructor.name : typeof e})`);
  }
}

const inScope = (plan: SampleKey[], styles: readonly VoiceStyle[] | undefined) =>
  styles ? plan.filter((k) => styles.includes(k.style)) : plan;

/**
 * Renders up to `limit` missing OR STALE OpenAI samples on today's render
 * model (idempotent; safe to call repeatedly). A stale row is replaced (new
 * audio, the model recorded, a new created time = a new listed URL).
 */
export async function generateMissingSamples(limit: number, scope: GenerateScope): Promise<GenerateResult> {
  const render = sampleRenderDeps.openai;
  const model = sampleRenderModel();
  return generateMissing(
    inScope(defaultEngineSamplePlan(scope.table, model), scope.styles),
    limit,
    (k) => render({ ...sampleRendering(k), voice: k.voiceId, model }),
    { renderModel: model },
  );
}

/** Same, for the Gemini / Grok voices (keyed by our catalogue id, V8c): no model recorded, never stale. */
export async function generateMissingEngineSamples(engine: SampleEngine, limit: number, scope: GenerateScope): Promise<GenerateResult> {
  const render = sampleRenderDeps.engine;
  return generateMissing(inScope(engineSamplePlan(engine, scope.table), scope.styles), limit, render, null);
}

async function generateMissing(
  plan: SampleKey[],
  limit: number,
  render: Render,
  keyed: { renderModel: string } | null,
): Promise<GenerateResult> {
  const keyOf = (k: SampleKey) => `${k.voiceId}/${k.style}/${k.language}`;
  // Fresh = stored and, for model-keyed samples, rendered on today's model.
  const fresh = new Set(
    (await availableSampleKeys()).filter((k) => !keyed || !sampleIsStale(k, keyed.renderModel)).map(keyOf),
  );
  const missing = plan.filter((k) => !fresh.has(keyOf(k)));
  const batch = missing.slice(0, Math.max(0, limit));
  const result: GenerateResult = { generated: 0, failed: [], remaining: missing.length - batch.length };
  for (const k of batch) {
    try {
      const audio = await render(k);
      const row = { ...k, version: VOICE_SAMPLE_VERSION, audioPcm: audio.pcm, sampleRate: audio.sampleRate };
      if (keyed) {
        await db
          .insert(voiceSamples)
          .values({ ...row, renderModel: keyed.renderModel })
          .onConflictDoUpdate({
            target: [voiceSamples.voiceId, voiceSamples.style, voiceSamples.language, voiceSamples.version],
            set: { audioPcm: audio.pcm, sampleRate: audio.sampleRate, renderModel: keyed.renderModel, createdAt: sql`now()` },
          });
        await recordUsage({ sample: keyOf(k), model: keyed.renderModel, version: VOICE_SAMPLE_VERSION, usage: audio.usage ?? null });
      } else {
        await db.insert(voiceSamples).values(row).onConflictDoNothing();
      }
      result.generated++;
    } catch (e) {
      result.failed.push({ ...k, error: (e as Error).message.slice(0, 200) });
      result.remaining++;
    }
  }
  return result;
}

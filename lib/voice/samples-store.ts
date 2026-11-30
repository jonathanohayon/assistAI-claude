// Voice samples (V7) — SERVER-ONLY: storage + rendering (default engine;
// Gemini / Grok voices by our catalogue id since V8c).

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { voiceSamples } from "@/lib/db/schema";
import { renderOpenerAudio } from "@/lib/greeting-render";
import { VOICE_STYLE_PRESETS } from "@/lib/voice/contract";
import type { EngineLanguages } from "@/lib/engine-languages";
import { REALTIME_PROVIDER_MODEL } from "@/lib/realtime-provider";
import type { VoiceStyle } from "@/lib/voice/public";
import { engineSamplePlan, renderEngineSample, type SampleEngine } from "@/lib/voice/engine-samples";
import { defaultEngineSamplePlan } from "@/lib/voice/sample-plans";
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

/**
 * Model used to render samples: the default engine's default model (the
 * model lib/voice/sample-plans.ts asks the language table about).
 */
const SAMPLE_MODEL = REALTIME_PROVIDER_MODEL.openai;

export async function availableSampleKeys(): Promise<Array<SampleKey & { createdAt: Date }>> {
  const rows = await db
    .select({
      voiceId: voiceSamples.voiceId,
      style: voiceSamples.style,
      language: voiceSamples.language,
      createdAt: voiceSamples.createdAt,
    })
    .from(voiceSamples)
    .where(eq(voiceSamples.version, VOICE_SAMPLE_VERSION));
  return rows as Array<SampleKey & { createdAt: Date }>;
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

type Render = (k: SampleKey) => Promise<{ pcm: Buffer; sampleRate: number }>;

/**
 * The renderers the generate route uses. The ONLY place a provider is called
 * from; tests replace members with fakes (and restore them after).
 */
export const sampleRenderDeps: { openai: typeof renderOpenerAudio; engine: Render } = {
  openai: renderOpenerAudio,
  engine: renderEngineSample,
};

const inScope = (plan: SampleKey[], styles: readonly VoiceStyle[] | undefined) =>
  styles ? plan.filter((k) => styles.includes(k.style)) : plan;

/** Renders up to `limit` missing samples (idempotent; safe to call repeatedly). */
export async function generateMissingSamples(limit: number, scope: GenerateScope): Promise<GenerateResult> {
  const render = sampleRenderDeps.openai;
  return generateMissing(inScope(defaultEngineSamplePlan(scope.table), scope.styles), limit, (k) =>
    render({ ...sampleRendering(k), voice: k.voiceId, model: SAMPLE_MODEL }),
  );
}

/** Same, for the Gemini / Grok voices (keyed by our catalogue id, V8c). */
export async function generateMissingEngineSamples(engine: SampleEngine, limit: number, scope: GenerateScope): Promise<GenerateResult> {
  const render = sampleRenderDeps.engine;
  return generateMissing(inScope(engineSamplePlan(engine, scope.table), scope.styles), limit, render);
}

async function generateMissing(
  plan: SampleKey[],
  limit: number,
  render: Render,
): Promise<GenerateResult> {
  const have = new Set((await availableSampleKeys()).map((k) => `${k.voiceId}/${k.style}/${k.language}`));
  const missing = plan.filter((k) => !have.has(`${k.voiceId}/${k.style}/${k.language}`));
  const batch = missing.slice(0, Math.max(0, limit));
  const result: GenerateResult = { generated: 0, failed: [], remaining: missing.length - batch.length };
  for (const k of batch) {
    try {
      const audio = await render(k);
      await db
        .insert(voiceSamples)
        .values({ ...k, version: VOICE_SAMPLE_VERSION, audioPcm: audio.pcm, sampleRate: audio.sampleRate })
        .onConflictDoNothing();
      result.generated++;
    } catch (e) {
      result.failed.push({ ...k, error: (e as Error).message.slice(0, 200) });
      result.remaining++;
    }
  }
  return result;
}

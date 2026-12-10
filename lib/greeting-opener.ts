// The pre-rendered opener audio: cache lookup + background render, shared by
// /api/agent/greeting-audio (the worker, at pick-up) and lib/greeting-warm.ts
// (after a save). SERVER-ONLY.
//
// SPEED: every opener is rendered at the speed the OpenAI call speaks
// (receptionistOpenerVoice's `speed`: the worker's own mapOpenAI on the
// call's payload values, pace factor and clamp included), switch off too.
//
// NEUTRAL opener (style null: every account with RECEPTION_STORED_VOICE off,
// and every warm / NULL / unreadable account with it on): key { userId,
// openerNeutralHash(text, speed), voice, language }, a miss renders { text,
// voice, model, speed } in the background. At speed 1 (the default pace, a
// warm style, base 1.0): EXACTLY today's key (openerHash(text)) and today's
// render (no speed field), so today's cached audio stays valid.
//
// STYLED opener (M5, switch on, a stored NON-warm style): the call's style
// words (the OpenAI preset line) and the call's speed. Its cache key's
// textHash also covers the tone and the speed (openerCacheHash), so it never
// collides with a neutral row.
//
// A fallback opener is served only if it was rendered at the speed (and voice) the call will speak.
//   - a neutral miss serves nothing (204: the worker's model greeting, one
//     voice one tempo); a neutral row at another speed (e.g. today's 1.0 row
//     once the call's speed is 1.15) is never looked up, so never served;
//   - a styled miss serves the NEUTRAL audio rendered at the SAME speed when
//     it is cached (its key carries that speed), else nothing;
//   - either miss renders in the background through the SAME render path
//     (renderOpenerAudio) and its limits; FAIL-OPEN: the styled render failing
//     → the neutral render at the same speed (only when none is cached).
// A failed render logs ONE admin-only `opener_render_failed` event per failed
// render (metadata { reason } only), fire-and-forget: never awaited by the
// answer nor by the background render.
// Renders ONE account can trigger: one per (greeting text × voice × style ×
// speed) until cached (+ at most one neutral render when a styled one fails),
// each by the existing render path and its limits.

import { getGreetingAudio, putGreetingAudio, type GreetingKey } from "@/lib/greeting-audio-storage";
import type { RenderOptions, RenderResult } from "@/lib/greeting-render";
import { openerDeps as openerEngineDeps } from "@/lib/opener-engine";
import { logEvent } from "@/lib/logger";
import { openerHash } from "@/lib/opener";
import { receptionistOpenerVoice, type ReceptionVoiceRow } from "@/lib/voice/reception-stored-voice";

/** The style an opener is spoken with; null = neutral (today's opener). */
export type OpenerStyle = { tone: string; speed: number } | null;

/** The cache textHash: today's openerHash for a neutral opener; tone + speed folded in for a styled one. */
export function openerCacheHash(text: string, style: OpenerStyle): string {
  return style ? openerHash(`${text}\u0000tone=${style.tone}\u0000speed=${style.speed}`) : openerHash(text);
}

/** A neutral opener's textHash: today's openerHash at speed 1; the speed folded in otherwise. */
export function openerNeutralHash(text: string, speed: number): string {
  return speed === 1 ? openerHash(text) : openerHash(`${text}\u0000speed=${speed}`);
}

export const OPENER_RENDER_FAILED_EVENT = "opener_render_failed";
export type OpenerRenderFailure = "realtime_error" | "timeout" | "other";

/** The closed class of a render failure (lib/greeting-render.ts messages); never its text. */
export function openerRenderFailure(e: unknown): OpenerRenderFailure {
  const m = e instanceof Error ? e.message : "";
  if (m === "render timeout") return "timeout";
  if (m.startsWith("realtime error")) return "realtime_error";
  return "other";
}

type CachedOpener = NonNullable<Awaited<ReturnType<typeof getGreetingAudio>>>;

/** The I/O, held here so tests can fake it (no DB, never a real render). */
export const openerDeps: {
  get: (k: GreetingKey) => Promise<CachedOpener | null>;
  put: (k: GreetingKey, pcm: Buffer, sampleRate: number) => Promise<void>;
  render: (o: RenderOptions) => Promise<RenderResult>;
  renderFailed: (userId: string, reason: OpenerRenderFailure) => Promise<void>;
} = {
  get: getGreetingAudio,
  put: putGreetingAudio,
  // The ONE render seam (lib/opener-engine.ts openerDeps.render, #618), read at call time.
  render: (o) => openerEngineDeps.render(o),
  // An event only (no alert), admin-only (lib/event-classes.ts); logEvent never throws.
  renderFailed: (userId, reason) =>
    logEvent({ source: "web", event: OPENER_RENDER_FAILED_EVENT, level: "warn", message: "The opener audio render failed.", userId, metadata: { reason } }),
};

/** Fire-and-forget: a throwing, rejecting or hanging sink never reaches the opener. */
function reportRenderFailed(userId: string, e: unknown): void {
  try {
    void openerDeps.renderFailed(userId, openerRenderFailure(e)).catch(() => {});
  } catch {
    // never reaches the caller
  }
}

export type OpenerRequest = {
  userId: string;
  text: string;
  language: string;
  voice: string;
  model: string;
  style: OpenerStyle;
  /**
   * The speed the OpenAI call speaks (receptionistOpenerVoice). A styled
   * opener uses style.speed (the same value). Absent = 1 (today's opener).
   */
  speed?: number;
  /**
   * Asked on a miss, before ANY render (false → no render, pending null): the
   * warm's openerPlayable gate, which runs after the cache lookup as in #618.
   * Absent = render (the route gates BEFORE the lookup).
   */
  beforeRender?: () => Promise<boolean>;
};

/**
 * THE entry of the route and the warm: the opener (voice, model, style, speed) is
 * DERIVED here from the account row (receptionistOpenerVoice: the switch +
 * the same stored read as the call), never passed in. Every key it reads or
 * writes, the neutral fallback included, is on that voice and that speed: the
 * voice and the tempo the call speaks. A cached row in another voice (a drifted account's column voice) is
 * never looked up, so never served: miss → 204 (the model greets).
 */
export async function resolveOpenerAudio(args: {
  config: ReceptionVoiceRow & { voice: string; model: string };
  userId: string;
  text: string;
  language: string;
  beforeRender?: () => Promise<boolean>;
}): Promise<{ hit: CachedOpener | null; pending: Promise<void> | null }> {
  const opener = receptionistOpenerVoice(args.config);
  return openerAudioFor({ userId: args.userId, text: args.text, language: args.language, ...opener, ...(args.beforeRender ? { beforeRender: args.beforeRender } : {}) });
}

/**
 * The cached audio to serve now (null = nothing: 204), and the background
 * render started on a miss (null = none), for an opener already derived.
 * `pending` never rejects.
 */
export async function openerAudioFor(req: OpenerRequest): Promise<{ hit: CachedOpener | null; pending: Promise<void> | null }> {
  const speed = req.style ? req.style.speed : (req.speed ?? 1);
  // The neutral opener AT THE CALL'S SPEED: the only neutral row ever looked up (served or as a fallback).
  const neutralKey: GreetingKey = { userId: req.userId, textHash: openerNeutralHash(req.text, speed), voice: req.voice, language: req.language };
  const render = (o: RenderOptions, key: GreetingKey) =>
    openerDeps.render(o).then(
      (r) => openerDeps.put(key, r.pcm, r.sampleRate),
      (e) => {
        reportRenderFailed(req.userId, e);
        throw e;
      },
    );
  // speed 1 → no speed field: today's render options, byte for byte.
  const renderNeutral = () => render({ text: req.text, voice: req.voice, model: req.model, ...(speed !== 1 ? { speed } : {}) }, neutralKey);
  const mayRender = async () => (req.beforeRender ? req.beforeRender() : true);
  if (!req.style) {
    const hit = await openerDeps.get(neutralKey);
    if (hit) return { hit, pending: null };
    if (!(await mayRender())) return { hit: null, pending: null };
    return {
      hit: null,
      pending: renderNeutral().catch(() => {
        /* best-effort: the worker falls back to the model greeting */
      }),
    };
  }
  const style = req.style;
  const styledKey: GreetingKey = { ...neutralKey, textHash: openerCacheHash(req.text, style) };
  const styled = await openerDeps.get(styledKey);
  if (styled) return { hit: styled, pending: null };
  const neutral = await openerDeps.get(neutralKey);
  if (!(await mayRender())) return { hit: neutral, pending: null };
  const pending = render({ text: req.text, voice: req.voice, model: req.model, tone: style.tone, speed: style.speed }, styledKey)
    .catch(() => (neutral ? undefined : renderNeutral()))
    .catch(() => {
      /* best-effort: the worker falls back to the model greeting */
    });
  return { hit: neutral, pending };
}

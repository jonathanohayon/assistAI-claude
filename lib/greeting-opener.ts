// The pre-rendered opener audio: cache lookup + background render, shared by
// /api/agent/greeting-audio (the worker, at pick-up) and lib/greeting-warm.ts
// (after a save). SERVER-ONLY.
//
// NEUTRAL opener (style null: every account with RECEPTION_STORED_VOICE off,
// and every warm / NULL / unreadable account with it on): EXACTLY today's
// code: key { userId, openerHash(text), voice, language }, a miss renders
// { text, voice, model } in the background. Same key, same cached audio,
// never re-rendered.
//
// STYLED opener (M5, switch on, a stored NON-warm style): the call's style
// words (the OpenAI preset line) and its served OpenAI speed. Its cache key's
// textHash also covers the tone and the speed (openerCacheHash), so it never
// collides with the neutral row. A miss:
//   - serves the NEUTRAL audio now when it is cached (never a silent call),
//     else nothing (204: the worker's model greeting, as on any miss today);
//   - renders the styled audio in the background through the SAME render
//     path (renderOpenerAudio, its tone / speed options);
//   - FAIL-OPEN: the styled render failing → the neutral render (only when
//     no neutral audio is cached), so the next call gets the neutral opener.
//     No event: an opener render failure is swallowed today too.
// Renders ONE account can trigger: one per (greeting text × voice × style ×
// speed) until cached (+ at most one neutral render when a styled one fails),
// each by the existing render path and its limits.

import { getGreetingAudio, putGreetingAudio, type GreetingKey } from "@/lib/greeting-audio-storage";
import type { RenderOptions, RenderResult } from "@/lib/greeting-render";
import { openerDeps as openerEngineDeps } from "@/lib/opener-engine";
import { openerHash } from "@/lib/opener";
import { receptionistOpenerVoice, type ReceptionStoredRow } from "@/lib/voice/reception-stored-voice";

/** The style an opener is spoken with; null = neutral (today's opener). */
export type OpenerStyle = { tone: string; speed: number } | null;

/** The cache textHash: today's openerHash for a neutral opener; tone + speed folded in for a styled one. */
export function openerCacheHash(text: string, style: OpenerStyle): string {
  return style ? openerHash(`${text}\u0000tone=${style.tone}\u0000speed=${style.speed}`) : openerHash(text);
}

type CachedOpener = NonNullable<Awaited<ReturnType<typeof getGreetingAudio>>>;

/** The I/O, held here so tests can fake it (no DB, never a real render). */
export const openerDeps: {
  get: (k: GreetingKey) => Promise<CachedOpener | null>;
  put: (k: GreetingKey, pcm: Buffer, sampleRate: number) => Promise<void>;
  render: (o: RenderOptions) => Promise<RenderResult>;
} = {
  get: getGreetingAudio,
  put: putGreetingAudio,
  // The ONE render seam (lib/opener-engine.ts openerDeps.render, #618), read at call time.
  render: (o) => openerEngineDeps.render(o),
};

export type OpenerRequest = {
  userId: string;
  text: string;
  language: string;
  voice: string;
  model: string;
  style: OpenerStyle;
  /**
   * Asked on a miss, before ANY render (false → no render, pending null): the
   * warm's openerPlayable gate, which runs after the cache lookup as in #618.
   * Absent = render (the route gates BEFORE the lookup).
   */
  beforeRender?: () => Promise<boolean>;
};

/**
 * THE entry of the route and the warm: the opener (voice, model, style) is
 * DERIVED here from the account row (receptionistOpenerVoice: the switch +
 * the same stored read as the call), never passed in. Every key it reads or
 * writes, the neutral fallback included, is on that voice: the voice the call
 * speaks. A cached row in another voice (a drifted account's column voice) is
 * never looked up, so never served: miss → 204 (the model greets).
 */
export async function resolveOpenerAudio(args: {
  config: ReceptionStoredRow & { voice: string; model: string };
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
  const neutralKey: GreetingKey = { userId: req.userId, textHash: openerHash(req.text), voice: req.voice, language: req.language };
  const renderNeutral = () => openerDeps.render({ text: req.text, voice: req.voice, model: req.model }).then((r) => openerDeps.put(neutralKey, r.pcm, r.sampleRate));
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
  const pending = openerDeps
    .render({ text: req.text, voice: req.voice, model: req.model, tone: style.tone, speed: style.speed })
    .then((r) => openerDeps.put(styledKey, r.pcm, r.sampleRate))
    .catch(() => (neutral ? undefined : renderNeutral()))
    .catch(() => {
      /* best-effort: the worker falls back to the model greeting */
    });
  return { hit: neutral, pending };
}

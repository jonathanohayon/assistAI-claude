// The « Écouter » preview's playback rate. SERVER-ONLY by content (it names
// the engines; a tenant bundle must never carry them): the client receives
// only the resulting numbers (TenantVoiceChoice.listenRate).
//
// A pre-rendered sample plays at the tempo it was RENDERED at; the call
// speaks at its own speed. On an OpenAI-served call the speed is numeric
// (the worker's mapOpenAI), so the preview plays at callSpeed / sampleSpeed
// to sound at the call's tempo. On Gemini / Grok the pace is spoken
// instructions only (no numeric speed): the preview stays at 1, exactly.

import type { RealtimeProvider } from "@/lib/realtime-provider";

export function previewPlaybackRate(a: { engine: RealtimeProvider; callSpeed: number; sampleSpeed: number }): number {
  if (a.engine !== "openai") return 1;
  if (!(a.callSpeed > 0) || !(a.sampleSpeed > 0) || !Number.isFinite(a.callSpeed) || !Number.isFinite(a.sampleSpeed)) return 1;
  return a.callSpeed / a.sampleSpeed;
}

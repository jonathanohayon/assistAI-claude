// Mapping voix/personnalité partagé entre l'UI (sliders 1-10) et les valeurs
// API OpenAI Realtime réelles. Aligné sur la config entrante (config-form.tsx)
// pour que les agents sortants se règlent EXACTEMENT comme l'agent entrant.
// CLIENT-SAFE (pas d'I/O).

// The voice-gender table: the ONE table, server-only (lib/voice/stored-voice-names.ts,
// issue #666). This module is imported by server code only.
export { VOICE_GENDER } from "@/lib/voice/stored-voice-names";
export type { VoiceGender as Gender } from "@/lib/voice/public";

// UI 1-10 ↔ API. Speed 0.5..1.5 (5 = 1.0×).
export const speedFromUI = (ui: number) => 0.5 + ((ui - 1) / 9) * 1.0;
export const uiFromSpeed = (api: number) => Math.round(((api - 0.5) / 1.0) * 9 + 1);
export const clamp10 = (n: number) => Math.min(10, Math.max(1, Math.round(n)));

export type AgentPersonality = {
  vitesse?: number;
  creativite?: number;
  reactivite?: number;
};

// Personality (UI 1-10) → the runtime values the voice is built from.
// Voice v2 (5a): `creativite` (temperature) and `reactivite` are no longer
// mapped nor served: no worker reads them. The stored personality keeps both.
export function personalityToRealtime(
  p: AgentPersonality | null | undefined,
  noiseReductionLevel: number | null | undefined,
): { speed: number; noiseReductionLevel: number } {
  const vitesse = clamp10(p?.vitesse ?? 5);
  const nrl = Math.min(10, Math.max(1, Math.round(noiseReductionLevel ?? 8)));
  return {
    speed: Number(speedFromUI(vitesse).toFixed(3)),
    noiseReductionLevel: nrl,
  };
}

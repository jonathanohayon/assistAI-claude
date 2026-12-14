// Voice samples (V7): one short sample per recommended voice × style ×
// language, rendered on the default engine and stored in Postgres (never in
// git: they are regenerated from this file). CLIENT-SAFE, pure.
//
// Customer-facing URLs and JSON carry no supplier name: voice ids are the
// neutral voice names already used by the contract, styles and languages
// are ours.

// No supplier word in this file (a test greps it); the stored voice keys
// (the engines' voice names) come from lib/voice/stored-defaults.ts. Imported by server
// code only. The style-tuned rendering is server-only (lib/voice/samples-store.ts).

import {
  SAMPLE_LANGUAGES,
  STYLE_SELECTOR_TENANT_VISIBLE,
  VOICE_STYLES,
  type SampleLanguage,
  type VoiceStyle,
} from "@/lib/voice/public";
import { legacyVoiceCatalogueId } from "@/lib/voice/reception-voice-label";
import { RECOMMENDED_VOICE_IDS } from "@/lib/voice/stored-defaults";
import { voiceSlug } from "@/lib/voice/voice-label";

export { RECOMMENDED_VOICE_IDS, SAMPLE_LANGUAGES, type SampleLanguage };

/** Bump to re-render every sample (new text, new tuning). */
export const VOICE_SAMPLE_VERSION = 1;

/** Same sentence in each language; gender-neutral (male and female voices read it). */
export const SAMPLE_TEXT: Record<SampleLanguage, string> = {
  fr: "Bonjour et bienvenue ! Je peux vous proposer un rendez-vous mardi à dix heures. Est-ce que ça vous convient ?",
  he: "שלום וברוכים הבאים! אפשר להציע לכם תור ביום שלישי בשעה עשר. זה מתאים לכם?",
  en: "Hello and welcome! I can offer you an appointment on Tuesday at ten. Does that work for you?",
};

export interface SampleKey {
  voiceId: string;
  style: VoiceStyle;
  language: SampleLanguage;
}

/**
 * Every sample to render in `languages`, in a stable order. The languages
 * come from the engine language table (lib/voice/sample-plans.ts
 * sampleLanguagesFor): required, so no plan can forget the table.
 */
export function samplePlan(languages: readonly SampleLanguage[]): SampleKey[] {
  const out: SampleKey[] = [];
  for (const voiceId of RECOMMENDED_VOICE_IDS)
    for (const style of VOICE_STYLES)
      for (const language of SAMPLE_LANGUAGES) if (languages.includes(language)) out.push({ voiceId, style, language });
  return out;
}

/**
 * The voice's part of a sample URL: its name SLUG (« liat », issue #666),
 * never the store key (a legacy voice name, our id). The audio route maps the
 * slug back to the stored sample (app/api/voice/samples/[voiceId]/…).
 */
export function sampleUrlVoice(storeKey: string): string {
  const id = /^voice-\d+$/.test(storeKey) ? storeKey : legacyVoiceCatalogueId(storeKey);
  return id ? voiceSlug(id) : storeKey;
}

export function sampleUrl(k: SampleKey): string {
  return `/api/voice/samples/${sampleUrlVoice(k.voiceId)}/${k.style}/${k.language}`;
}

/**
 * Listed URL, versioned: playback is cached privately for 24 h, so a
 * re-rendered sample (new row → new created time, or a new
 * VOICE_SAMPLE_VERSION) gets a new URL. The audio route ignores `v`.
 */
export function versionedSampleUrl(k: SampleKey, createdAt: Date): string {
  return `${sampleUrl(k)}?v=${VOICE_SAMPLE_VERSION}.${createdAt.getTime()}`;
}

/** Tenants only hear the styles they can pick (just "warm" until V6 is heard). */
export function sampleVisible(k: Pick<SampleKey, "style">, isAdmin: boolean): boolean {
  return isAdmin || STYLE_SELECTOR_TENANT_VISIBLE || k.style === "warm";
}

export function parseSampleKey(voiceId: string, style: string, language: string): SampleKey | null {
  if (!(RECOMMENDED_VOICE_IDS as readonly string[]).includes(voiceId)) return null;
  if (!(VOICE_STYLES as readonly string[]).includes(style)) return null;
  if (!(SAMPLE_LANGUAGES as readonly string[]).includes(language)) return null;
  return { voiceId, style: style as VoiceStyle, language: language as SampleLanguage };
}

/** PCM16 mono → WAV (the browser plays it in an <audio> element). */
export function pcmToWav(pcm: Uint8Array, sampleRate: number): Uint8Array {
  const header = new ArrayBuffer(44);
  const v = new DataView(header);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  v.setUint32(4, 36 + pcm.length, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length);
  out.set(new Uint8Array(header), 0);
  out.set(pcm, 44);
  return out;
}

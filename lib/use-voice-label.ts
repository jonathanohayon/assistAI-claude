"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback } from "react";

import { storedVoiceLabel, voiceCatalogueId } from "@/lib/voice/reception-voice-label";
import { voiceLabel } from "@/lib/voice/voice-label";
import type { VoiceGender } from "@/lib/voice/public";

/**
 * Returns `(voiceId, gender?) => "Liat · female"` in the active locale: the
 * reception wording around the ONE name (lib/voice/voice-label.ts). `voiceId`:
 * an OpenAI voice (legacy columns) or one of our catalogue ids; the gender
 * defaults to the OpenAI table (none for a catalogue id: pass the option's).
 */
export function useVoiceLabel() {
  const t = useTranslations("Voices");
  const rtl = useLocale() === "he";
  return useCallback((id: string, gender?: VoiceGender) => storedVoiceLabel(t, id, gender, rtl), [t, rtl]);
}

/**
 * Returns `(voiceId) => "Liat"`: the voice's NAME alone (the picker cards put
 * the gender on their own second line). A voice without a name in our
 * catalogue reads Voices.custom, as the label does.
 */
export function useVoiceName() {
  const t = useTranslations("Voices");
  const rtl = useLocale() === "he";
  return useCallback((id: string) => voiceLabel(t, voiceCatalogueId(id), "other", rtl), [t, rtl]);
}

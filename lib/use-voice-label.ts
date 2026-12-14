"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback } from "react";

import { voiceLabel } from "@/lib/voice/voice-label";
import { VOICE_GENDER, type VoiceGender } from "@/lib/voice/public";

/**
 * Returns `(voiceId, gender?) => "Liat · female"` in the active locale: the
 * reception wording around the ONE name (lib/voice/voice-label.ts). `voiceId`:
 * an OpenAI voice (legacy columns) or one of our catalogue ids; the gender
 * defaults to the OpenAI table (none for a catalogue id: pass the option's).
 */
export function useVoiceLabel() {
  const t = useTranslations("Voices");
  const rtl = useLocale() === "he";
  return useCallback((id: string, gender?: VoiceGender) => voiceLabel(t, id, gender ?? VOICE_GENDER[id] ?? "other", rtl), [t, rtl]);
}

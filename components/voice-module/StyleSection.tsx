"use client";

// STUB (owned by the style sub-agent): the preset chips + « Rythme de parole » + « Plus de réglages » (the fine
// scales + the site's extra-fields slot) + « Réglages développeur » (the site's developer slot).
import type { VoiceModuleCapabilities, VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale } from "./types";

export interface StyleSectionProps {
  locale: VoiceModuleLocale;
  capabilities: VoiceModuleCapabilities;
  value: VoiceModuleDraft;
  onChange(next: VoiceModuleDraft, edit: VoiceModuleEdit): void;
  disabled?: boolean;
  moreSettingsSlot?: React.ReactNode;
  developerSlot?: React.ReactNode;
}

export function StyleSection(_props: StyleSectionProps) {
  return null;
}

// The voice module's OWN strings (no next-intl: the module is mounted whole by reception and by vox, each with
// its own message catalogue). Every label is copied verbatim from the key the two screens use today; the source
// key is cited per line. « NEW » marks a string that had no existing translation in that locale.
//
// Placeholders: {name}, {count}; filled by vmText().

import type { VoiceModuleLocale } from "./types";

export interface VoiceModuleMessages {
  /** The engine row's label. */
  engineLabel: string;
  /** Suffix on an admin-only engine option (admins only). */
  adminOnly: string;
  /** The call-language row's label. */
  languageLabel: string;
  /** The voice cards' heading. */
  voiceLabel: string;
  /** The gender filter's accessible name. */
  genderFilter: string;
  genderAll: string;
  genderFemale: string;
  genderMale: string;
  /** « Voir les {count} voix ». */
  allVoices: string;
  fewerVoices: string;
  /** The per-card « Écouter » button's accessible name (constant: aria-pressed says whether it plays). */
  listenTo: string;
}

const fr: VoiceModuleMessages = {
  engineLabel: "Moteur vocal", // AdminEngine.label (= Vox.settings.engine)
  adminOnly: "(réglage administrateur)", // Vox.account.engineSelect.adminOnly
  languageLabel: "Langue de l'appel", // Vox.account.voiceStyle.languageLabel
  voiceLabel: "Voix", // VoiceBrick.voiceLabel
  genderFilter: "Afficher les voix", // VoiceBrick.genderFilter
  genderAll: "Toutes", // VoiceBrick.genderAll
  genderFemale: "Féminine", // VoiceBrick.genderF
  genderMale: "Masculine", // VoiceBrick.genderM
  allVoices: "Voir les {count} voix", // VoiceBrick.allVoices
  fewerVoices: "Voir moins", // VoiceBrick.fewerVoices
  listenTo: "Écouter {name}", // Vox.account.voiceName.listen
};

const en: VoiceModuleMessages = {
  engineLabel: "Voice engine", // AdminEngine.label (= Vox.settings.engine)
  adminOnly: "(admin setting)", // Vox.account.engineSelect.adminOnly
  languageLabel: "Call language", // Vox.account.voiceStyle.languageLabel
  voiceLabel: "Voice", // VoiceBrick.voiceLabel
  genderFilter: "Show voices", // VoiceBrick.genderFilter
  genderAll: "All", // VoiceBrick.genderAll
  genderFemale: "Female", // VoiceBrick.genderF
  genderMale: "Male", // VoiceBrick.genderM
  allVoices: "See all {count} voices", // VoiceBrick.allVoices
  fewerVoices: "See fewer", // VoiceBrick.fewerVoices
  listenTo: "Listen to {name}", // Vox.account.voiceName.listen
};

// Vox has no Hebrew catalogue (messages/vox/ holds fr + en only): the three vox-only labels are NEW here.
const he: VoiceModuleMessages = {
  engineLabel: "מנוע קולי", // AdminEngine.label
  adminOnly: "(הגדרת מנהל)", // NEW (no he for Vox.account.engineSelect.adminOnly)
  languageLabel: "שפת השיחה", // NEW (no he for Vox.account.voiceStyle.languageLabel)
  voiceLabel: "קול", // VoiceBrick.voiceLabel
  genderFilter: "הצגת קולות", // VoiceBrick.genderFilter
  genderAll: "הכול", // VoiceBrick.genderAll
  genderFemale: "נשי", // VoiceBrick.genderF
  genderMale: "גברי", // VoiceBrick.genderM
  allVoices: "להצגת כל {count} הקולות", // VoiceBrick.allVoices
  fewerVoices: "להצגת פחות", // VoiceBrick.fewerVoices
  listenTo: "האזנה ל-{name}", // NEW (no he for Vox.account.voiceName.listen; « האזנה » = VoiceBrick.listen)
};

export const VOICE_MODULE_MESSAGES: Record<VoiceModuleLocale, VoiceModuleMessages> = { fr, en, he };

/** The module's string for `key` in `locale` (fr when the locale is unknown), placeholders filled. */
export function vmText(
  locale: VoiceModuleLocale,
  key: keyof VoiceModuleMessages,
  vars?: Record<string, string | number>,
): string {
  const table = VOICE_MODULE_MESSAGES[locale] ?? VOICE_MODULE_MESSAGES.fr;
  const raw = table[key];
  return vars ? raw.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : raw;
}

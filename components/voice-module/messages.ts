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
  // ── Engine status (data: VoiceModuleProps.engineStatus) ── <engine>…</engine> = the engine's name, no-wrap.
  autoMeans: string;
  storedMismatch: string;
  // ── Notes (data: languageNote, voiceNote, currentVoiceOutsideList, listenHint, testingScales) ──
  chooseLanguage: string;
  closestLanguage: string;
  closestLanguageNoSample: string;
  closestEngine: string;
  closestEngineNoSample: string;
  chooseVoice: string;
  currentVoice: string;
  unnamedFemale: string;
  unnamedMale: string;
  listenHint: string;
  listenHintMic: string;
  testing: string;
  testingHint: string;
  // ── The summary line (Q1, spec item 6) ──
  /** Read before the line by a screen reader only. */
  summaryPrefix: string;
  /** The tag beside the line while the site has unsaved changes (`dirty`). */
  unsaved: string;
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
  autoMeans: "Avec cette langue, les appels utilisent actuellement <engine>{name}</engine>.", // Vox.account.engineSelect.autoMeans
  storedMismatch: "La langue enregistrée ({language}) n'est pas parlée par ce moteur\u202f: les appels utilisent actuellement <engine>{name}</engine>. Choisissez une langue, ou «\u202fComme le compte\u202f».", // Vox.account.engineSelect.storedMismatch
  chooseLanguage: "Choisissez une langue pour ce moteur.", // Vox.account.engineSelect.chooseLanguage
  closestLanguage: "Voix équivalente pour cette langue. Écoutez-la, ou choisissez-en une autre.", // Vox.account.voiceStyle.closestVoice
  closestLanguageNoSample: "Voix équivalente pour cette langue. Vous pouvez en choisir une autre.", // Vox.account.voiceStyle.closestVoiceNoSample
  closestEngine: "Voix équivalente pour ce moteur. Écoutez-la, ou choisissez-en une autre.", // Vox.account.voiceStyle.closestEngineVoice
  closestEngineNoSample: "Voix équivalente pour ce moteur. Vous pouvez en choisir une autre.", // Vox.account.voiceStyle.closestEngineVoiceNoSample
  chooseVoice: "Choisissez une voix pour cette langue.", // Vox.account.voiceStyle.chooseVoice
  currentVoice: "Voix actuelle\u202f: {name}", // Vox.account.agent.voiceCurrentNamed
  unnamedFemale: "Voix féminine", // Vox.account.voiceName.unnamed.f
  unnamedMale: "Voix masculine", // Vox.account.voiceName.unnamed.m
  listenHint: "«\u202fÉcouter\u202f» fait entendre la voix seule.", // Vox.account.voiceStyle.voiceHint
  listenHintMic: "«\u202fÉcouter\u202f» fait entendre la voix seule\u202f; le style s'entend au micro.", // Vox.account.voiceStyle.voiceHintMic
  testing: "en test", // Vox.account.voiceStyle.inTest
  testingHint: "en test\u202f: visible par les administrateurs uniquement, pas encore proposé aux clients", // Vox.account.voiceStyle.inTestHint
  summaryPrefix: "Réglage actuel\u202f:", // NEW (Q1)
  unsaved: "Non enregistré", // NEW (Q1)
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
  autoMeans: "With this language, calls currently use <engine>{name}</engine>.", // Vox.account.engineSelect.autoMeans
  storedMismatch: "The saved language ({language}) is not spoken by this engine: calls currently use <engine>{name}</engine>. Choose a language, or “As the account”.", // Vox.account.engineSelect.storedMismatch
  chooseLanguage: "Choose a language for this engine.", // Vox.account.engineSelect.chooseLanguage
  closestLanguage: "Equivalent voice for this language. Listen to it, or choose another.", // Vox.account.voiceStyle.closestVoice
  closestLanguageNoSample: "Equivalent voice for this language. You can choose another.", // Vox.account.voiceStyle.closestVoiceNoSample
  closestEngine: "Equivalent voice for this engine. Listen to it, or choose another.", // Vox.account.voiceStyle.closestEngineVoice
  closestEngineNoSample: "Equivalent voice for this engine. You can choose another.", // Vox.account.voiceStyle.closestEngineVoiceNoSample
  chooseVoice: "Choose a voice for this language.", // Vox.account.voiceStyle.chooseVoice
  currentVoice: "Current voice: {name}", // Vox.account.agent.voiceCurrentNamed
  unnamedFemale: "Female voice", // Vox.account.voiceName.unnamed.f
  unnamedMale: "Male voice", // Vox.account.voiceName.unnamed.m
  listenHint: "“Listen” plays the voice on its own.", // Vox.account.voiceStyle.voiceHint
  listenHintMic: "“Listen” plays the voice on its own; the style is heard at the microphone.", // Vox.account.voiceStyle.voiceHintMic
  testing: "in test", // Vox.account.voiceStyle.inTest
  testingHint: "in test: visible to admins only, not offered to customers yet", // Vox.account.voiceStyle.inTestHint
  summaryPrefix: "Current setting:", // NEW (Q1)
  unsaved: "Unsaved", // NEW (Q1)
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
  // NEW (vox has no Hebrew catalogue): every line below is a new Hebrew translation of the vox key cited in fr.
  autoMeans: "בשפה זו, השיחות משתמשות כרגע ב-<engine>{name}</engine>.", // NEW
  storedMismatch: "השפה השמורה ({language}) אינה נתמכת במנוע זה: השיחות משתמשות כרגע ב-<engine>{name}</engine>. בחרו שפה, או «כמו בחשבון».", // NEW
  chooseLanguage: "בחרו שפה עבור מנוע זה.", // NEW
  closestLanguage: "קול מקביל לשפה זו. האזינו לו, או בחרו קול אחר.", // NEW
  closestLanguageNoSample: "קול מקביל לשפה זו. אפשר לבחור קול אחר.", // NEW
  closestEngine: "קול מקביל למנוע זה. האזינו לו, או בחרו קול אחר.", // NEW
  closestEngineNoSample: "קול מקביל למנוע זה. אפשר לבחור קול אחר.", // NEW
  chooseVoice: "בחרו קול עבור שפה זו.", // NEW
  currentVoice: "הקול הנוכחי: {name}", // NEW
  unnamedFemale: "קול נשי", // NEW
  unnamedMale: "קול גברי", // NEW
  listenHint: "«האזנה» משמיעה את הקול בלבד.", // NEW
  listenHintMic: "«האזנה» משמיעה את הקול בלבד; את הסגנון שומעים במיקרופון.", // NEW
  testing: "בבדיקה", // NEW
  testingHint: "בבדיקה: גלוי למנהלים בלבד, עדיין לא מוצע ללקוחות", // NEW
  summaryPrefix: "ההגדרה הנוכחית:", // NEW (Q1)
  unsaved: "לא נשמר", // NEW (Q1)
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

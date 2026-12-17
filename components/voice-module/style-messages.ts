// The style section's own words (the module is standalone: no next-intl, no site messages).
// The module is the single source of these words (the follow-up PR): the style chips' and « Réinitialiser »'s
// wording is the original now (its old VoiceBrick keys are gone). Still read elsewhere, so kept in the catalogues
// with the same wording: VoiceBrick paceLabel and pace.* (the home's Features mock), Bricks moreSettings /
// developerSettings (MoreSettings), Vox.account.voiceStyle warmth / emotion + low / high (tamara-voice's scale keys);
// the stops' wording (« {label} : n sur total », « par défaut ») is the original now.
// Hebrew for the fine scales is new (vox has no he file).
// Q3 (VP item 5), NEW in every locale, VP-approved wording 17/12 (verbatim): presetHint (one line per preset
// chip: the voice itself, no « le client », no supplier name), modified (the per-section mark), resetControl (the per-control
// « Réinitialiser »'s accessible name), engineHidden (the sentence in place of a control the engine does not set).
import type { EngineHiddenControl, FineScaleKey, StylePresetId, VoiceModuleLocale } from "./types";

export const PACE_WORD_KEYS = ["very_slow", "slow", "normal", "fast", "very_fast"] as const;
export type PaceWordKey = (typeof PACE_WORD_KEYS)[number] | "custom";

export interface StyleMessages {
  styleLabel: string;
  preset: Record<StylePresetId, string>;
  paceLabel: string;
  pace: Record<PaceWordKey, string>;
  paceReset: string;
  moreSettings: string;
  developerSettings: string;
  scale: Record<FineScaleKey, { label: string; low: string; high: string }>;
  scaleDefault: string;
  /** « {label} : {n} sur {total} ». */
  stop: (label: string, n: number, total: number) => string;
  stopDefault: (label: string) => string;
  admin: string;
  adminTitle: string;
  /** Q3: one line under each preset chip: the voice it gives (VP wording). */
  presetHint: Record<StylePresetId, string>;
  /** Q3: a closed section's controls differ from the saved value (« Plus de réglages », « Réglages développeur »). */
  modified: string;
  /** Q3: a per-control « Réinitialiser »'s accessible name (its visible text is paceReset). */
  resetControl: (label: string) => string;
  /** Q3: in place of a control the engine on screen does not set. */
  engineHidden: Record<EngineHiddenControl, string>;
}

export const STYLE_MESSAGES: Record<VoiceModuleLocale, StyleMessages> = {
  fr: {
    styleLabel: "Style",
    preset: { warm: "Chaleureux", professional: "Professionnel", dynamic: "Dynamique", calm: "Posé" },
    paceLabel: "Rythme de parole",
    pace: { very_slow: "Très lent", slow: "Lent", normal: "Normal", fast: "Rapide", very_fast: "Très rapide", custom: "Personnalisé" },
    paceReset: "Réinitialiser",
    moreSettings: "Plus de réglages",
    developerSettings: "Réglages développeur",
    scale: {
      warmth: { label: "Chaleur", low: "neutre", high: "chaleureuse" },
      emotion: { label: "Expressivité", low: "sobre", high: "expressive" },
    },
    scaleDefault: "par défaut",
    stop: (label, n, total) => `${label} : ${n} sur ${total}`,
    stopDefault: (label) => `${label} : par défaut`,
    admin: "ADMIN",
    adminTitle: "Visible uniquement par l'admin",
    presetHint: {
      warm: "Une voix douce et accueillante.",
      professional: "Un ton net et courtois, qui va droit au but.",
      dynamic: "Une voix pleine d'énergie et d'entrain.",
      calm: "Une voix tranquille, qui prend son temps.",
    },
    modified: "Modifié",
    resetControl: (label) => `Réinitialiser ${label}`,
    engineHidden: {
      pace: "Ce moteur ne règle pas le rythme de parole.",
      warmth: "Ce moteur ne règle pas la chaleur de la voix.",
      emotion: "Ce moteur ne règle pas l'expressivité de la voix.",
    },
  },
  en: {
    styleLabel: "Style",
    preset: { warm: "Warm", professional: "Professional", dynamic: "Dynamic", calm: "Calm" },
    paceLabel: "Speaking pace",
    pace: { very_slow: "Very slow", slow: "Slow", normal: "Normal", fast: "Fast", very_fast: "Very fast", custom: "Custom" },
    paceReset: "Reset",
    moreSettings: "More settings",
    developerSettings: "Developer settings",
    scale: {
      warmth: { label: "Warmth", low: "neutral", high: "warm" },
      emotion: { label: "Expressiveness", low: "restrained", high: "expressive" },
    },
    scaleDefault: "default",
    stop: (label, n, total) => `${label}: ${n} of ${total}`,
    stopDefault: (label) => `${label}: default`,
    admin: "ADMIN",
    adminTitle: "Visible to the admin only",
    presetHint: {
      warm: "A soft, welcoming voice.",
      professional: "A crisp, courteous tone that gets to the point.",
      dynamic: "An upbeat, energetic voice.",
      calm: "A calm voice that takes its time.",
    },
    modified: "Changed",
    resetControl: (label) => `Reset ${label}`,
    engineHidden: {
      pace: "This engine doesn't adjust the speaking pace.",
      warmth: "This engine doesn't adjust the voice's warmth.",
      emotion: "This engine doesn't adjust the voice's expressiveness.",
    },
  },
  he: {
    styleLabel: "סגנון",
    preset: { warm: "חם", professional: "מקצועי", dynamic: "דינמי", calm: "רגוע" },
    paceLabel: "קצב דיבור",
    pace: { very_slow: "איטי מאוד", slow: "איטי", normal: "רגיל", fast: "מהיר", very_fast: "מהיר מאוד", custom: "מותאם אישית" },
    paceReset: "איפוס",
    moreSettings: "הגדרות נוספות",
    developerSettings: "הגדרות מפתח",
    scale: {
      warmth: { label: "חום", low: "ניטרלי", high: "חם" },
      emotion: { label: "הבעה", low: "מאופק", high: "אקספרסיבי" },
    },
    scaleDefault: "ברירת מחדל",
    stop: (label, n, total) => `${label}: ${n} מתוך ${total}`,
    stopDefault: (label) => `${label}: ברירת מחדל`,
    admin: "ADMIN",
    adminTitle: "גלוי למנהל בלבד",
    presetHint: {
      warm: "קול רך ומזמין.",
      professional: "טון ענייני ואדיב, ישר לעניין.",
      dynamic: "קול אנרגטי ומלא חיים.",
      calm: "קול רגוע, שלא ממהר.",
    },
    modified: "נערך",
    resetControl: (label) => `איפוס ${label}`,
    engineHidden: {
      pace: "במנוע הזה לא ניתן לכוונן את קצב הדיבור.",
      warmth: "במנוע הזה לא ניתן לכוונן את חום הקול.",
      emotion: "במנוע הזה לא ניתן לכוונן את ההבעה של הקול.",
    },
  },
};

export const dirOf = (locale: VoiceModuleLocale): "rtl" | "ltr" => (locale === "he" ? "rtl" : "ltr");

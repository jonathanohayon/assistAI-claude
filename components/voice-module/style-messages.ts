// The style section's own words (the module is standalone: no next-intl, no site messages).
// The module is the single source of these words (the follow-up PR): the style chips' and « Réinitialiser »'s
// wording is the original now (its old VoiceBrick keys are gone). Still read elsewhere, so kept in the catalogues
// with the same wording: VoiceBrick paceLabel and pace.* (the home's Features mock), Bricks moreSettings /
// developerSettings (MoreSettings), Vox.account.voiceStyle warmth / emotion + low / high (tamara-voice's scale keys);
// the stops' wording (« {label} : n sur total », « par défaut ») is the original now.
// Hebrew for the fine scales is new (vox has no he file).
import type { FineScaleKey, StylePresetId, VoiceModuleLocale } from "./types";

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
  },
};

export const dirOf = (locale: VoiceModuleLocale): "rtl" | "ltr" => (locale === "he" ? "rtl" : "ltr");

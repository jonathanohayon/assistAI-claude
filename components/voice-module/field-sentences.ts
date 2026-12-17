// The sentence a refused voice save shows ON the control it names (VP, Q2 item 1). Keyed EXACTLY by the server's
// neutral field ids (lib/voice/field-ids.ts VOICE_FIELD_IDS) + « profile » (the live test's draft refusal). The
// module may not import lib/ (scripts/tests/voice-module-boundary.test.ts), so the keys are plain strings; both ways
// are pinned by scripts/tests/voice-refusal-fields.test.ts (every id has a sentence, no sentence without an id).
//
// fr + en: VP-APPROVED (vm-field-errors/field-error-sentences.md), Hebrew with VP's three vocabulary fixes (a slider
// is « מחוון », a toggle « הפעילו או כבו אותה שוב », « המודל »). A label quoted « … » / “…” / «…» is the module's
// own control label in that language, word for word (scripts/tests/voice-module-field-errors.test.ts).
// « NEW » marks a row the approved draft had no line for (written in the same register, listed for VP).

export type FieldSentence = { fr: string; en: string; he: string };

const PACE: FieldSentence = {
  fr: "Le rythme de parole n'a pas pu être enregistré : choisissez-en un sur le curseur.",
  en: "The speaking pace couldn't be saved: pick one on the slider.",
  he: "לא ניתן לשמור את קצב הדיבור: בחרו קצב במחוון.",
};

const LANGUAGE: FieldSentence = {
  fr: "Cette langue n'est pas disponible : choisissez-en une autre pour l'appel.",
  en: "This language isn't available: choose another one for the call.",
  he: "השפה הזו אינה זמינה: בחרו שפה אחרת לשיחה.",
};

// The approved row of the four engine-specific advanced selects (turn mode, eagerness, noise suppression,
// reasoning), now four neutral ids.
const ADVANCED_ENUM: FieldSentence = {
  fr: "Un réglage avancé n'a pas pu être enregistré : choisissez une valeur de la liste.",
  en: "An advanced setting couldn't be saved: pick a value from the list.",
  he: "הגדרה מתקדמת לא נשמרה: בחרו ערך מהרשימה.",
};

export const VOICE_FIELD_SENTENCES: Record<string, FieldSentence> = {
  voiceId: {
    fr: "Cette voix n'est plus disponible : choisissez-en une autre.",
    en: "This voice is no longer available: choose another one.",
    he: "הקול הזה כבר אינו זמין: בחרו קול אחר.",
  },
  style: {
    fr: "Ce style n'est pas disponible : choisissez-en un autre.",
    en: "This style isn't available: choose another one.",
    he: "הסגנון הזה אינו זמין: בחרו סגנון אחר.",
  },
  "style.speed": PACE,
  "style.warmth": {
    fr: "La chaleur n'a pas pu être enregistrée : déplacez le curseur « Chaleur », puis réessayez.",
    en: "Warmth couldn't be saved: move the “Warmth” slider, then try again.",
    he: "לא ניתן לשמור את החום: הזיזו את המחוון «חום» ונסו שוב.",
  },
  "style.emotion": {
    fr: "L'expressivité n'a pas pu être enregistrée : déplacez le curseur « Expressivité », puis réessayez.",
    en: "Expressiveness couldn't be saved: move the “Expressiveness” slider, then try again.",
    he: "לא ניתן לשמור את ההבעה: הזיזו את המחוון «הבעה» ונסו שוב.",
  },
  pace: PACE,
  patience: {
    fr: "La patience avant de répondre n'a pas pu être enregistrée : choisissez une valeur sur le curseur.",
    en: "The patience before answering couldn't be saved: pick a value on the slider.",
    he: "לא ניתן לשמור את הסבלנות לפני תשובה: בחרו ערך במחוון.",
  },
  bargeIn: {
    fr: "Le réglage « L'appelant peut couper la parole » n'a pas pu être enregistré : basculez-le de nouveau.",
    en: "The “The caller can interrupt” setting couldn't be saved: switch it again.",
    he: "לא ניתן לשמור את ההגדרה «המתקשר יכול לקטוע»: הפעילו או כבו אותה שוב.",
  },
  keyTerms: {
    fr: "Un des mots à bien reconnaître est vide ou trop long, ou la liste est trop longue : raccourcissez-la, puis réessayez.",
    en: "One of the words to recognise is empty or too long, or the list is too long: shorten it, then try again.",
    he: "אחת המילים לזיהוי ריקה או ארוכה מדי, או שהרשימה ארוכה מדי: קצרו אותה ונסו שוב.",
  },
  pronunciations: {
    fr: "Une prononciation est incomplète ou trop longue, ou la liste est trop longue : corrigez-la, puis réessayez.",
    en: "A pronunciation is incomplete or too long, or the list is too long: fix it, then try again.",
    he: "אחת ההגיות חסרה או ארוכה מדי, או שהרשימה ארוכה מדי: תקנו אותה ונסו שוב.",
  },
  noiseReduction: {
    fr: "La réduction du bruit de fond n'a pas pu être enregistrée : choisissez une valeur sur le curseur.",
    en: "The background noise reduction couldn't be saved: pick a value on the slider.",
    he: "לא ניתן לשמור את הפחתת רעשי הרקע: בחרו ערך במחוון.",
  },
  languageLock: {
    fr: "Le réglage « Rester dans la langue par défaut » n'a pas pu être enregistré : basculez-le de nouveau.",
    en: "The “Stay in the default language” setting couldn't be saved: switch it again.",
    he: "לא ניתן לשמור את ההגדרה «להישאר בשפת ברירת המחדל»: הפעילו או כבו אותה שוב.",
  },
  // NEW: the whole call-language object; the approved « language.preferred » sentence (the one control it has).
  language: LANGUAGE,
  "language.preferred": LANGUAGE,
  // NEW: no control edits it (read-only for a tenant): a reload brings back the stored value.
  "language.adapt": {
    fr: "Le suivi de la langue de l'appelant n'a pas pu être enregistré : rechargez la page, puis réessayez.",
    en: "Following the caller's language couldn't be saved: reload the page, then try again.",
    he: "לא ניתן לשמור את מעקב שפת המתקשר: טענו מחדש את הדף ונסו שוב.",
  },
  engine: {
    fr: "Ce moteur n'est pas disponible : choisissez-en un autre dans la liste.",
    en: "This engine isn't available: choose another one from the list.",
    he: "המנוע הזה אינו זמין: בחרו מנוע אחר מהרשימה.",
  },
  // NEW: the advanced block as a whole (no one control).
  advanced: {
    fr: "Les réglages avancés n'ont pas pu être enregistrés : vérifiez-les, puis réessayez.",
    en: "The advanced settings couldn't be saved: check them, then try again.",
    he: "לא ניתן לשמור את ההגדרות המתקדמות: בדקו אותן ונסו שוב.",
  },
  "advanced.speed": {
    fr: "La vitesse exacte n'a pas pu être enregistrée : saisissez un nombre (par exemple 1,1) ou laissez vide.",
    en: "The exact speed couldn't be saved: enter a number (for example 1.1) or leave it empty.",
    he: "לא ניתן לשמור את המהירות המדויקת: הזינו מספר (למשל 1.1) או השאירו ריק.",
  },
  "advanced.model": {
    fr: "Ce modèle n'est pas proposé pour ce moteur : choisissez-en un autre.",
    en: "This model isn't offered for this engine: choose another one.",
    he: "המודל הזה אינו מוצע למנוע הזה: בחרו מודל אחר.",
  },
  "advanced.languageHint": {
    fr: "L'indice de langue n'a pas pu être enregistré : choisissez une valeur de la liste.",
    en: "The language hint couldn't be saved: pick a value from the list.",
    he: "לא ניתן לשמור את רמז השפה: בחרו ערך מהרשימה.",
  },
  "advanced.minInterruptionMs": {
    fr: "La durée minimale pour couper la parole n'a pas pu être enregistrée : saisissez une valeur dans la plage indiquée.",
    en: "The shortest speech that interrupts couldn't be saved: enter a value within the range shown.",
    he: "לא ניתן לשמור את משך הדיבור המינימלי לקטיעה: הזינו ערך בטווח המוצג.",
  },
  "advanced.idleHangupSec": {
    fr: "Le silence avant de raccrocher n'a pas pu être enregistré : saisissez une valeur dans la plage indiquée.",
    en: "The silence before hanging up couldn't be saved: enter a value within the range shown.",
    he: "לא ניתן לשמור את השקט לפני ניתוק: הזינו ערך בטווח המוצג.",
  },
  "advanced.maxDurationMin": {
    fr: "La durée maximale d'un appel n'a pas pu être enregistrée : saisissez une valeur dans la plage indiquée.",
    en: "The longest call couldn't be saved: enter a value within the range shown.",
    he: "לא ניתן לשמור את משך השיחה המרבי: הזינו ערך בטווח המוצג.",
  },
  "advanced.fillers": {
    fr: "Le réglage des mots de remplissage n'a pas pu être enregistré : basculez-le de nouveau.",
    en: "The filler-words setting couldn't be saved: switch it again.",
    he: "לא ניתן לשמור את הגדרת מילות המילוי: הפעילו או כבו אותה שוב.",
  },
  "advanced.speakingStyle": {
    fr: "Le style de parole est trop long : raccourcissez-le (300 caractères au plus).",
    en: "The speaking style is too long: shorten it (300 characters at most).",
    he: "סגנון הדיבור ארוך מדי: קצרו אותו (עד 300 תווים).",
  },
  // The approved « advanced.voiceOverrides » row.
  "advanced.voiceOverride": {
    fr: "Une voix de remplacement est trop longue : raccourcissez-la, puis réessayez.",
    en: "A replacement voice name is too long: shorten it, then try again.",
    he: "שם של קול חלופי ארוך מדי: קצרו אותו ונסו שוב.",
  },
  "advanced.turnMode": ADVANCED_ENUM,
  "advanced.eagerness": ADVANCED_ENUM,
  "advanced.noiseSuppression": ADVANCED_ENUM,
  "advanced.reasoning": ADVANCED_ENUM,
  // VP 17/12: no special line for « profile » (the live test's draft refusal, never on a control): the SAME generic
  // voice-save sentence a site shows for an unknown id (reception's DashboardConfig.errVoiceSave, word for word).
  profile: {
    fr: "Les réglages de voix n'ont pas pu être enregistrés. Vérifiez les valeurs et réessayez.",
    en: "The voice settings could not be saved. Check the highlighted values and try again.",
    he: "לא ניתן היה לשמור את הגדרות הקול. בדקו את הערכים ונסו שוב.",
  },

};

/** The sentence for a neutral field id in `locale`; null for an id the map does not know. */
export function fieldSentence(locale: "fr" | "en" | "he", id: string): string | null {
  const row = Object.prototype.hasOwnProperty.call(VOICE_FIELD_SENTENCES, id) ? VOICE_FIELD_SENTENCES[id] : null;
  return row ? (row[locale] ?? row.fr) : null;
}

// The « Plus de réglages » fields' own words (the module is standalone: no next-intl, no site messages).
// The module is the single source of these strings (the follow-up PR that deleted VoiceBrick): they are the
// originals. Kept in messages/{fr,en,he}.json VoiceBrick with the same wording ONLY because the home's Features mock
// reads them (components/marketing/feature-mock-settings.ts): patienceLabel, patienceMin, patienceMax, bargeInLabel,
// languageLockLabel, noiseLabel, noiseMin, noiseMax (scripts/tests/feature-mock-settings.test.ts pins them equal).
import type { VoiceModuleLocale } from "../types";

export interface MoreFieldsMessages {
  patienceLabel: string;
  patienceHint: string;
  patienceMin: string;
  patienceMax: string;
  bargeInLabel: string;
  bargeInOn: string;
  bargeInOff: string;
  languageLockLabel: string;
  languageLockOn: string;
  languageLockOff: string;
  noiseLabel: string;
  noiseHint: string;
  noiseMin: string;
  noiseMax: string;
  keyTermsLabel: string;
  keyTermsHint: string;
  keyTermsPlaceholder: string;
  remove: (item: string) => string;
  add: string;
  pronunciationsLabel: string;
  pronunciationsHint: string;
  saidAs: (sayAs: string) => string;
  termLabel: string;
  sayAsLabel: string;
}

export const MORE_FIELDS_MESSAGES: Record<VoiceModuleLocale, MoreFieldsMessages> = {
  fr: {
    patienceLabel: "Patience avant de répondre",
    patienceHint: "Combien de temps Tamara attend que la personne ait fini avant de répondre.",
    patienceMin: "Répond vite",
    patienceMax: "Attend plus",
    bargeInLabel: "L'appelant peut couper la parole",
    bargeInOn: "Tamara s'arrête dès que la personne parle.",
    bargeInOff: "Tamara finit toujours sa phrase.",
    languageLockLabel: "Rester dans la langue par défaut",
    languageLockOn: "Tamara répond toujours dans votre langue par défaut.",
    languageLockOff: "Tamara suit la langue de la personne qui appelle.",
    noiseLabel: "Réduction du bruit de fond",
    noiseHint: "Plus haut filtre davantage le bruit autour de la personne qui appelle. Trop haut peut couper les voix faibles.",
    noiseMin: "Légère",
    noiseMax: "Forte",
    keyTermsLabel: "Mots à bien reconnaître",
    keyTermsHint: "Les noms que Tamara doit comprendre et écrire juste : marques, produits, noms de rue.",
    keyTermsPlaceholder: "ex. un nom de marque",
    remove: (item) => `Retirer ${item}`,
    add: "Ajouter",
    pronunciationsLabel: "Prononciations",
    pronunciationsHint: "Comment Tamara doit dire un mot à voix haute.",
    saidAs: (sayAs) => `dit « ${sayAs} »`,
    termLabel: "Mot",
    sayAsLabel: "À prononcer",
  },
  en: {
    patienceLabel: "Patience before answering",
    patienceHint: "How long Tamara waits after the caller stops before she answers.",
    patienceMin: "Answers quickly",
    patienceMax: "Waits longer",
    bargeInLabel: "The caller can interrupt",
    bargeInOn: "Tamara stops as soon as the caller speaks.",
    bargeInOff: "Tamara always finishes her sentence.",
    languageLockLabel: "Stay in the default language",
    languageLockOn: "Tamara always answers in your default language.",
    languageLockOff: "Tamara follows the caller's language.",
    noiseLabel: "Background noise reduction",
    noiseHint: "Higher filters more of the noise around the caller. Too high can cut quiet voices.",
    noiseMin: "Light",
    noiseMax: "Strong",
    keyTermsLabel: "Words to recognise",
    keyTermsHint: "Names Tamara must understand and spell right: brands, products, street names.",
    keyTermsPlaceholder: "e.g. a brand name",
    remove: (item) => `Remove ${item}`,
    add: "Add",
    pronunciationsLabel: "Pronunciations",
    pronunciationsHint: "How Tamara should say a word out loud.",
    saidAs: (sayAs) => `said “${sayAs}”`,
    termLabel: "Word",
    sayAsLabel: "Say it as",
  },
  he: {
    patienceLabel: "סבלנות לפני תשובה",
    patienceHint: "כמה זמן Tamara מחכה שהמתקשר יסיים לפני שהיא עונה.",
    patienceMin: "עונה מהר",
    patienceMax: "מחכה יותר",
    bargeInLabel: "המתקשר יכול לקטוע",
    bargeInOn: "Tamara עוצרת ברגע שהמתקשר מדבר.",
    bargeInOff: "Tamara תמיד מסיימת את המשפט.",
    languageLockLabel: "להישאר בשפת ברירת המחדל",
    languageLockOn: "Tamara תמיד עונה בשפת ברירת המחדל שלכם.",
    languageLockOff: "Tamara עונה בשפה של המתקשר.",
    noiseLabel: "הפחתת רעשי רקע",
    noiseHint: "ערך גבוה מסנן יותר את הרעש סביב המתקשר. גבוה מדי עלול לחתוך קולות שקטים.",
    noiseMin: "קלה",
    noiseMax: "חזקה",
    keyTermsLabel: "מילים לזיהוי",
    keyTermsHint: "שמות ש-Tamara צריכה להבין ולאיית נכון: מותגים, מוצרים, שמות רחובות.",
    keyTermsPlaceholder: "למשל שם מותג",
    remove: (item) => `הסרת ${item}`,
    add: "הוספה",
    pronunciationsLabel: "הגייה",
    pronunciationsHint: "איך Tamara צריכה לומר מילה בקול.",
    saidAs: (sayAs) => `נאמר „${sayAs}”`,
    termLabel: "מילה",
    sayAsLabel: "לבטא כ־",
  },
};

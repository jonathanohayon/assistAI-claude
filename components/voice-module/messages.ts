// The voice module's OWN strings (no next-intl: the module is mounted whole by reception and by vox, each with
// its own message catalogue). The module is the SINGLE source of its strings (VP, the follow-up PR that deleted
// VoiceBrick): a string copied from a site key that nothing else reads is the original now (its key and citation
// are gone, scripts/tests/voice-module-strings-single-source.test.ts); a citation left on a line names a key that
// something else still reads (kept in its catalogue, same wording). « NEW » marks a string that had no existing
// translation in that locale.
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
  /** « Voir les {count} voix » ({count} = the voices of the current filter, Q2). */
  allVoices: string;
  /** The same with the « Féminine » / « Masculine » filter on (Q2). */
  allVoicesFemale: string;
  allVoicesMale: string;
  fewerVoices: string;
  /** The per-card « Écouter » button's accessible name while idle. */
  listenTo: string;
  /** Its name while the sample loads or plays (Q2: the toggle becomes « stop »; no aria-pressed). */
  stopListen: string;
  /** Under the cards when the site's samples are in ONE language that is not the call language on screen (Q2). */
  sampleLanguage: string;
  /** {language} in sampleLanguage. */
  langFr: string;
  langEn: string;
  langHe: string;
  // ── Engine status (data: VoiceModuleProps.engineStatus) ── <engine>…</engine> = the engine's name, no-wrap.
  autoMeans: string;
  /** Under the engine row (VoiceModuleProps.engineInTest, vox only; VP wording 22/12): said before the save. */
  engineInTest: string;
  storedMismatch: string;
  /** On the test card (data: VoiceModuleProps.testEngine): the mic test runs on another engine than the selected one. */
  testEngine: string;
  testEngineUnnamed: string;
  /** On the test card, during a test: the engine it should run on did not start (VoiceTestSession.onOtherEngine). */
  testEngineSwap: string;
  /** On the test card: what happened with the customer's agent (VoiceTestSession.onAgentCount; notes.tsx testAgentText). */
  testAgentNotAsked: string;
  testAgentAnsweredOne: string;
  testAgentAnswered: string;
  testAgentNoAnswer: string;
  testAgentSomeOne: string;
  testAgentSome: string;
  // ── Notes (data: languageNote, voiceNote, currentVoiceOutsideList, listenHint, testingScales) ──
  chooseLanguage: string;
  closestLanguage: string;
  closestLanguageNoSample: string;
  closestEngine: string;
  closestEngineNoSample: string;
  chooseVoice: string;
  chooseVoiceEngine: string;
  currentVoice: string;
  unnamedFemale: string;
  unnamedMale: string;
  listenHint: string;
  listenHintMic: string;
  testing: string;
  testingHint: string;
  /** In place of the voice cards (capabilities.voiceChoice false, voiceChoiceNote "lendVoice"). */
  lendVoice: string;
  /** Q2 (failure states): « Écouter » could not play that voice's sample (a load error, a refused play). */
  listenFailed: string;
}

const fr: VoiceModuleMessages = {
  engineLabel: "Moteur vocal", // AdminEngine.label (= Vox.settings.engine)
  adminOnly: "(réglage administrateur)", // Vox.account.engineSelect.adminOnly
  languageLabel: "Langue de l'appel",
  voiceLabel: "Voix",
  genderFilter: "Afficher les voix",
  genderAll: "Toutes",
  genderFemale: "Féminine",
  genderMale: "Masculine",
  allVoices: "Voir les {count} voix",
  allVoicesFemale: "Voir les {count} voix féminines", // NEW (Q2)
  allVoicesMale: "Voir les {count} voix masculines", // NEW (Q2)
  fewerVoices: "Voir moins",
  listenTo: "Écouter {name}", // Vox.account.voiceName.listen
  stopListen: "Arrêter {name}", // NEW (Q2)
  sampleLanguage: "Les extraits «\u202fÉcouter\u202f» sont en {language}.", // NEW (Q2)
  langFr: "français", // NEW (Q2)
  langEn: "anglais", // NEW (Q2)
  langHe: "hébreu", // NEW (Q2)
  autoMeans: "Avec cette langue, les appels utilisent actuellement <engine>{name}</engine>.", // Vox.account.engineSelect.autoMeans
  engineInTest: "En test : cette voix peut mal rapporter la réponse de votre agent.",
  storedMismatch: "La langue enregistrée ({language}) n'est pas parlée par ce moteur\u202f: les appels utilisent actuellement <engine>{name}</engine>. Choisissez une langue, ou «\u202fComme le compte\u202f».", // Vox.account.engineSelect.storedMismatch
  testEngine: "Le test au micro utilise <engine>{name}</engine>\u202f: le moteur choisi ne parle pas la langue enregistrée.", // NEW (22/12)
  testEngineUnnamed: "Le test au micro utilise un autre moteur\u202f: le moteur choisi ne parle pas la langue enregistrée.", // NEW (22/12)
  testEngineSwap: "<engine>{requested}</engine> n'a pas démarré\u202f: ce test utilise <engine>{name}</engine>.", // NEW (22/12)
  testAgentNotAsked: "Votre agent n'a pas été interrogé.", // NEW (22/12)
  testAgentAnsweredOne: "Votre agent a répondu à {n} question.", // NEW (22/12)
  testAgentAnswered: "Votre agent a répondu à {n} questions.", // NEW (22/12)
  testAgentNoAnswer: "Votre agent n'a pas répondu.", // NEW (22/12)
  testAgentSomeOne: "Votre agent a répondu à {n} question sur {total}.", // NEW (22/12)
  testAgentSome: "Votre agent a répondu à {n} questions sur {total}.", // NEW (22/12)
  chooseLanguage: "Choisissez une langue pour ce moteur.", // Vox.account.engineSelect.chooseLanguage
  closestLanguage: "Voix équivalente pour cette langue. Écoutez-la, ou choisissez-en une autre.", // Vox.account.voiceStyle.closestVoice
  closestLanguageNoSample: "Voix équivalente pour cette langue. Vous pouvez en choisir une autre.", // Vox.account.voiceStyle.closestVoiceNoSample
  closestEngine: "Voix équivalente pour ce moteur. Écoutez-la, ou choisissez-en une autre.", // Vox.account.voiceStyle.closestEngineVoice
  closestEngineNoSample: "Voix équivalente pour ce moteur. Vous pouvez en choisir une autre.", // Vox.account.voiceStyle.closestEngineVoiceNoSample
  chooseVoice: "Choisissez une voix pour cette langue.", // Vox.account.voiceStyle.chooseVoice
  chooseVoiceEngine: "Choisissez une voix pour ce moteur.", // Vox.account.voiceStyle.chooseVoiceEngine
  currentVoice: "Voix actuelle\u202f: {name}", // Vox.account.agent.voiceCurrentNamed
  unnamedFemale: "Voix féminine", // Vox.account.voiceName.unnamed.f
  unnamedMale: "Voix masculine", // Vox.account.voiceName.unnamed.m
  listenHint: "«\u202fÉcouter\u202f» fait entendre la voix seule.", // Vox.account.voiceStyle.voiceHint
  listenHintMic: "«\u202fÉcouter\u202f» fait entendre la voix seule\u202f; le style s'entend au micro.", // Vox.account.voiceStyle.voiceHintMic
  testing: "en test", // Vox.account.voiceStyle.inTest
  testingHint: "en test\u202f: visible par les administrateurs uniquement, pas encore proposé aux clients",
  lendVoice: "Dans ce rôle, Tamara lit les réponses de votre agent avec une voix unique. Le choix de la voix arrive bientôt.", // NEW (VP 16/12, the lend-voice stopgap)
  listenFailed: "L'extrait de {name} n'a pas pu être chargé. Réessayez plus tard.", // NEW (Q2)
};

const en: VoiceModuleMessages = {
  engineLabel: "Voice engine", // AdminEngine.label (= Vox.settings.engine)
  adminOnly: "(admin setting)", // Vox.account.engineSelect.adminOnly
  languageLabel: "Call language",
  voiceLabel: "Voice",
  genderFilter: "Show voices",
  genderAll: "All",
  genderFemale: "Female",
  genderMale: "Male",
  allVoices: "See all {count} voices",
  allVoicesFemale: "See all {count} female voices", // NEW (Q2)
  allVoicesMale: "See all {count} male voices", // NEW (Q2)
  fewerVoices: "See fewer",
  listenTo: "Listen to {name}", // Vox.account.voiceName.listen
  stopListen: "Stop {name}", // NEW (Q2)
  sampleLanguage: "“Listen” samples are in {language}.", // NEW (Q2)
  langFr: "French", // NEW (Q2)
  langEn: "English", // NEW (Q2)
  langHe: "Hebrew", // NEW (Q2)
  autoMeans: "With this language, calls currently use <engine>{name}</engine>.", // Vox.account.engineSelect.autoMeans
  engineInTest: "In testing: this voice may misreport your agent's answer.",
  storedMismatch: "The saved language ({language}) is not spoken by this engine: calls currently use <engine>{name}</engine>. Choose a language, or “As the account”.", // Vox.account.engineSelect.storedMismatch
  testEngine: "The mic test uses <engine>{name}</engine>: the engine you chose does not speak the saved language.", // NEW (22/12)
  testEngineUnnamed: "The mic test uses another engine: the engine you chose does not speak the saved language.", // NEW (22/12)
  testEngineSwap: "<engine>{requested}</engine> did not start: this test uses <engine>{name}</engine>.", // NEW (22/12)
  testAgentNotAsked: "Your agent was not asked anything.", // NEW (22/12)
  testAgentAnsweredOne: "Your agent answered {n} question.", // NEW (22/12)
  testAgentAnswered: "Your agent answered {n} questions.", // NEW (22/12)
  testAgentNoAnswer: "Your agent did not answer.", // NEW (22/12)
  testAgentSomeOne: "Your agent answered {n} of {total} questions.", // NEW (22/12)
  testAgentSome: "Your agent answered {n} of {total} questions.", // NEW (22/12)
  chooseLanguage: "Choose a language for this engine.", // Vox.account.engineSelect.chooseLanguage
  closestLanguage: "Equivalent voice for this language. Listen to it, or choose another.", // Vox.account.voiceStyle.closestVoice
  closestLanguageNoSample: "Equivalent voice for this language. You can choose another.", // Vox.account.voiceStyle.closestVoiceNoSample
  closestEngine: "Equivalent voice for this engine. Listen to it, or choose another.", // Vox.account.voiceStyle.closestEngineVoice
  closestEngineNoSample: "Equivalent voice for this engine. You can choose another.", // Vox.account.voiceStyle.closestEngineVoiceNoSample
  chooseVoice: "Choose a voice for this language.", // Vox.account.voiceStyle.chooseVoice
  chooseVoiceEngine: "Choose a voice for this engine.", // Vox.account.voiceStyle.chooseVoiceEngine
  currentVoice: "Current voice: {name}", // Vox.account.agent.voiceCurrentNamed
  unnamedFemale: "Female voice", // Vox.account.voiceName.unnamed.f
  unnamedMale: "Male voice", // Vox.account.voiceName.unnamed.m
  listenHint: "“Listen” plays the voice on its own.", // Vox.account.voiceStyle.voiceHint
  listenHintMic: "“Listen” plays the voice on its own; the style is heard at the microphone.", // Vox.account.voiceStyle.voiceHintMic
  testing: "in test", // Vox.account.voiceStyle.inTest
  testingHint: "in test: visible to admins only, not offered to customers yet",
  lendVoice: "In this role, Tamara reads your agent's replies with a single voice. Voice choice is coming soon.", // NEW (VP 16/12, the lend-voice stopgap)
  listenFailed: "{name}'s sample couldn't be loaded. Try again later.", // NEW (Q2)
};

// Vox has no Hebrew catalogue (messages/vox/ holds fr + en only): the three vox-only labels are NEW here.
const he: VoiceModuleMessages = {
  engineLabel: "מנוע קולי", // AdminEngine.label
  adminOnly: "(הגדרת מנהל)", // NEW (no he for Vox.account.engineSelect.adminOnly)
  languageLabel: "שפת השיחה", // NEW
  voiceLabel: "קול",
  genderFilter: "הצגת קולות",
  genderAll: "הכול",
  genderFemale: "נשי",
  genderMale: "גברי",
  allVoices: "להצגת כל {count} הקולות",
  allVoicesFemale: "להצגת כל {count} הקולות הנשיים", // NEW (Q2)
  allVoicesMale: "להצגת כל {count} הקולות הגבריים", // NEW (Q2)
  fewerVoices: "להצגת פחות",
  listenTo: "האזנה ל-{name}", // NEW (no he for Vox.account.voiceName.listen; « האזנה » = the reception listen word)
  stopListen: "עצירת {name}", // NEW (Q2)
  sampleLanguage: "דוגמאות הקול מושמעות ב{language}.", // NEW (Q2; VP 17/12 wording, the name takes ב with no space)
  langFr: "צרפתית", // NEW (Q2)
  langEn: "אנגלית", // NEW (Q2)
  langHe: "עברית", // NEW (Q2)
  // NEW (vox has no Hebrew catalogue): every line below is a new Hebrew translation of the vox key cited in fr.
  autoMeans: "בשפה זו, השיחות משתמשות כרגע ב-<engine>{name}</engine>.", // NEW
  engineInTest: "בבדיקה: הקול הזה עלול למסור לא נכון את תשובת הסוכן שלכם.", // never shown today (vox is fr / en)
  storedMismatch: "השפה השמורה ({language}) אינה נתמכת במנוע זה: השיחות משתמשות כרגע ב-<engine>{name}</engine>. בחרו שפה, או «כמו בחשבון».", // NEW
  testEngine: "הבדיקה במיקרופון פועלת על <engine>{name}</engine>: המנוע שבחרתם אינו תומך בשפה השמורה.", // NEW (22/12, VP to read)
  testEngineUnnamed: "הבדיקה במיקרופון פועלת על מנוע אחר: המנוע שבחרתם אינו תומך בשפה השמורה.", // NEW (22/12, VP to read)
  testEngineSwap: "<engine>{requested}</engine> לא התחיל לפעול: הבדיקה הזו פועלת על <engine>{name}</engine>.", // NEW (22/12, VP to read)
  testAgentNotAsked: "הסוכן שלכם לא נשאל.", // NEW (22/12)
  testAgentAnsweredOne: "הסוכן שלכם ענה על שאלה אחת.", // NEW (22/12)
  testAgentAnswered: "הסוכן שלכם ענה על {n} שאלות.", // NEW (22/12)
  testAgentNoAnswer: "הסוכן שלכם לא ענה.", // NEW (22/12)
  testAgentSomeOne: "הסוכן שלכם ענה על שאלה אחת מתוך {total}.", // NEW (22/12)
  testAgentSome: "הסוכן שלכם ענה על {n} שאלות מתוך {total}.", // NEW (22/12)
  chooseLanguage: "בחרו שפה עבור מנוע זה.", // NEW
  closestLanguage: "קול מקביל לשפה זו. האזינו לו, או בחרו קול אחר.", // NEW
  closestLanguageNoSample: "קול מקביל לשפה זו. אפשר לבחור קול אחר.", // NEW
  closestEngine: "קול מקביל למנוע זה. האזינו לו, או בחרו קול אחר.", // NEW
  closestEngineNoSample: "קול מקביל למנוע זה. אפשר לבחור קול אחר.", // NEW
  chooseVoice: "בחרו קול עבור שפה זו.", // NEW
  chooseVoiceEngine: "בחרו קול עבור מנוע זה.", // NEW
  currentVoice: "הקול הנוכחי: {name}", // NEW
  unnamedFemale: "קול נשי", // NEW
  unnamedMale: "קול גברי", // NEW
  listenHint: "«האזנה» משמיעה את הקול בלבד.", // NEW
  listenHintMic: "«האזנה» משמיעה את הקול בלבד; את הסגנון שומעים במיקרופון.", // NEW
  testing: "בבדיקה", // NEW
  testingHint: "בבדיקה: גלוי למנהלים בלבד, עדיין לא מוצע ללקוחות", // NEW
  lendVoice: "בתפקיד זה, Tamara מקריאה את התשובות של הסוכן שלכם בקול אחד. בחירת הקול תגיע בקרוב.", // NEW (draft, for VP to read)
  listenFailed: "לא ניתן לטעון את הדוגמה של {name}. נסו שוב מאוחר יותר.", // NEW (Q2, for VP to read)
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

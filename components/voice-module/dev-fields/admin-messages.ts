// The admin developer fields' own words, loaded ONLY with the admin chunk (./AdminFields.tsx, React.lazy).
// Copied VERBATIM from messages/{fr,en,he}.json AdminVoiceProfile: title, fields.languageHint.label →
// languageHint, options.languageHint.* → languageHintOptions.*, fields.fillers.label → fillers, on, off,
// fields.speakingStyle.label → speakingStyle; loading ← ToolsBrick.loading. Those keys stay in the catalogues (the
// voice-profile copy contract and the tools brick read them; voice-module-strings-single-source.test.ts lists them),
// so the copies stay pinned equal (voice-module-dev-fields.test.ts). loadError is NEW in every locale (the he one is
// NEW too, flagged for review).
import type { LanguageHintId, VoiceModuleLocale } from "../types";

export interface AdminMessages {
  title: string;
  languageHint: string;
  languageHintOptions: Record<LanguageHintId, string>;
  fillers: string;
  on: string;
  off: string;
  speakingStyle: string;
  /** The described admin fields while the site's loader runs. */
  loading: string;
  /** The site's loader failed. */
  loadError: string;
}

export const ADMIN_MESSAGES: Record<VoiceModuleLocale, AdminMessages> = {
  fr: {
    title: "Profil vocal",
    languageHint: "Indice de langue",
    languageHintOptions: {
      auto: "Automatique",
      fr: "Français",
      he: "Hébreu",
      en: "Anglais",
    },
    fillers: "Mots de remplissage",
    on: "Activé",
    off: "Désactivé",
    speakingStyle: "Style de parole",
    loading: "Chargement…",
    loadError: "Les réglages admin n'ont pas pu être chargés.",
  },
  en: {
    title: "Voice profile",
    languageHint: "Language hint",
    languageHintOptions: {
      auto: "Automatic",
      fr: "French",
      he: "Hebrew",
      en: "English",
    },
    fillers: "Filler words",
    on: "On",
    off: "Off",
    speakingStyle: "Speaking style",
    loading: "Loading…",
    loadError: "The admin settings couldn't be loaded.",
  },
  he: {
    title: "פרופיל קולי",
    languageHint: "רמז שפה",
    languageHintOptions: {
      auto: "אוטומטי",
      fr: "צרפתית",
      he: "עברית",
      en: "אנגלית",
    },
    fillers: "מילות מילוי",
    on: "פעיל",
    off: "כבוי",
    speakingStyle: "סגנון דיבור",
    loading: "טוען…",
    loadError: "לא ניתן לטעון את הגדרות המנהל.",
  },
};

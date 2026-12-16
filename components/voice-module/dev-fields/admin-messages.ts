// The admin developer fields' own words, loaded ONLY with the admin chunk (./AdminFields.tsx, React.lazy).
// Copied VERBATIM from messages/{fr,en,he}.json AdminVoiceProfile: title, fields.languageHint.label →
// languageHint, options.languageHint.* → languageHintOptions.*, fields.fillers.label → fillers, on, off,
// fields.speakingStyle.label → speakingStyle. No new string in any locale.
import type { LanguageHintId, VoiceModuleLocale } from "../types";

export interface AdminMessages {
  title: string;
  languageHint: string;
  languageHintOptions: Record<LanguageHintId, string>;
  fillers: string;
  on: string;
  off: string;
  speakingStyle: string;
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
  },
};

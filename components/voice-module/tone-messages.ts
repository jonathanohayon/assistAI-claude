// « Ton »: every name, line and sentence of it, in the module's three languages, and the page's order. ONE file, so
// it can be replaced whole by the tamara-voice package's own list once that carries them. No site has its own copy.
import type { ToneId, ToneValue, VoiceModuleLocale } from "./types";

/** The order on screen. */
export const TONE_ORDER = ["default", "warm", "professional", "dynamic", "calm"] as const satisfies readonly ToneId[];

export interface ToneMessages {
  label: string;
  hint: string;
  names: Record<ToneId, string>;
  lines: Record<ToneId, string>;
  /** An older warmth / expressiveness setting: its name in the closed line, and what it means under « Ton ». */
  custom: string;
  customNote: string;
  /** Before the live test's own title, which is the link. */
  hearBefore: string;
  /** No choice here: the role, the engine. */
  closed: Record<"role" | "engine", string>;
  /** A refused save names the tone. */
  refused: string;
  /** « Ton : Chaleureux », on the « Plus de réglages » line. */
  summary: (name: string) => string;
}

export const TONE_MESSAGES: Record<VoiceModuleLocale, ToneMessages> = {
  fr: {
    label: "Ton",
    hint: "Change la façon de parler.",
    names: { default: "Par défaut", warm: "Chaleureux", professional: "Professionnel", dynamic: "Dynamique", calm: "Posé" },
    lines: {
      default: "La voix telle quelle.",
      warm: "Une voix douce et accueillante.",
      professional: "Un ton net et courtois, qui va droit au but.",
      dynamic: "Une voix pleine d'énergie et d'entrain.",
      calm: "Une voix tranquille, qui prend son temps.",
    },
    custom: "Réglage personnalisé",
    customNote: "Réglage personnalisé : votre agent garde sa voix actuelle tant que vous ne choisissez pas un ton.",
    hearBefore: "Pour l'entendre, utilisez ",
    closed: {
      role: "Pas de choix de ton dans ce rôle : Tamara lit les réponses de votre agent avec une seule voix.",
      engine: "Le choix du ton n'est pas encore disponible avec ce moteur.",
    },
    refused: "Ce ton n'est pas disponible : choisissez-en un autre.",
    summary: (name) => `Ton : ${name}`,
  },
  en: {
    label: "Tone",
    hint: "Changes the way of speaking.",
    names: { default: "Default", warm: "Warm", professional: "Professional", dynamic: "Dynamic", calm: "Calm" },
    lines: {
      default: "The voice as it is.",
      warm: "A soft, welcoming voice.",
      professional: "A crisp, courteous tone that gets to the point.",
      dynamic: "An upbeat, energetic voice.",
      calm: "A calm voice that takes its time.",
    },
    custom: "Custom setting",
    customNote: "Custom setting: your agent keeps its current voice until you choose a tone.",
    hearBefore: "To hear it, use ",
    closed: {
      role: "No choice of tone in this role: Tamara reads your agent's replies with a single voice.",
      engine: "The choice of tone isn't available with this engine yet.",
    },
    refused: "This tone isn't available: choose another one.",
    summary: (name) => `Tone: ${name}`,
  },
  he: {
    label: "טון",
    hint: "משנה את אופן הדיבור.",
    names: { default: "ברירת מחדל", warm: "חם", professional: "מקצועי", dynamic: "דינמי", calm: "רגוע" },
    lines: {
      default: "הקול כמו שהוא.",
      warm: "קול רך ומזמין.",
      professional: "טון ענייני ואדיב, ישר לעניין.",
      dynamic: "קול אנרגטי ומלא חיים.",
      calm: "קול רגוע, שלא ממהר.",
    },
    custom: "הגדרה מותאמת אישית",
    customNote: "הגדרה מותאמת אישית: הסוכן שלך שומר על הקול הנוכחי עד שייבחר טון.",
    hearBefore: "כדי לשמוע, השתמשו ב",
    closed: {
      role: "אין בחירת טון בתפקיד הזה: Tamara מקריאה את התשובות של הסוכן שלך בקול אחד.",
      engine: "בחירת הטון עדיין לא זמינה במנוע הזה.",
    },
    refused: "הטון הזה אינו זמין: בחרו טון אחר.",
    summary: (name) => `טון: ${name}`,
  },
};

/** « Ton : Par défaut »: what the closed « Plus de réglages » line says. */
export const toneSummary = (locale: VoiceModuleLocale, tone: ToneValue): string => {
  const m = TONE_MESSAGES[locale];
  return m.summary(tone === "custom" ? m.custom : m.names[tone]);
};

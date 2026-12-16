// The developer fields' own words (the module is standalone: no next-intl, no site messages). Copied VERBATIM
// from messages/{fr,en,he}.json VoiceBrick: developerHint → hint, advanced.* → label.*, advancedHint.* → hintOf.*,
// unit.* → unit.*, speedFollowsPace. No new string in any locale.
import type { DevLimitKey, VoiceModuleLocale } from "../types";

export interface DevMessages {
  hint: string;
  label: Record<DevLimitKey | "speed", string>;
  hintOf: Record<DevLimitKey | "speed", string>;
  unit: Record<"ms" | "s" | "min", string>;
  speedFollowsPace: string;
}

export const DEV_MESSAGES: Record<VoiceModuleLocale, DevMessages> = {
  fr: {
    hint: "Durées limites de chaque appel. Les valeurs par défaut conviennent à la plupart des commerces.",
    label: {
      minInterruptionMs: "Durée minimale pour couper la parole",
      idleHangupSec: "Silence avant de raccrocher",
      maxDurationMin: "Durée maximale d'un appel",
      speed: "Vitesse exacte",
    },
    hintOf: {
      minInterruptionMs:
        "Si la personne parle moins longtemps, Tamara continue sa phrase.",
      idleHangupSec: "Après ce silence, Tamara dit au revoir et raccroche.",
      maxDurationMin: "Arrivé à cette durée, Tamara conclut l'appel poliment.",
      speed:
        "Vide : suit le rythme choisi. Un nombre (ex. 1,1) le remplace, et le rythme affiche « Personnalisé ».",
    },
    unit: {
      ms: "ms",
      s: "s",
      min: "min",
    },
    speedFollowsPace: "Suit le rythme",
  },
  en: {
    hint: "Time limits for every call. The defaults suit most businesses.",
    label: {
      minInterruptionMs: "Shortest speech that interrupts",
      idleHangupSec: "Silence before hanging up",
      maxDurationMin: "Longest call",
      speed: "Exact speed",
    },
    hintOf: {
      minInterruptionMs:
        "If the caller speaks for less than this, Tamara keeps talking.",
      idleHangupSec:
        "After this much silence, Tamara says goodbye and hangs up.",
      maxDurationMin: "At this length, Tamara politely wraps up the call.",
      speed:
        "Empty: follows the pace. A number (e.g. 1.1) replaces it, and the pace reads “Custom”.",
    },
    unit: {
      ms: "ms",
      s: "s",
      min: "min",
    },
    speedFollowsPace: "Follows the pace",
  },
  he: {
    hint: "מגבלות זמן לכל שיחה. ברירות המחדל מתאימות לרוב העסקים.",
    label: {
      minInterruptionMs: "משך דיבור מינימלי לקטיעה",
      idleHangupSec: "שקט לפני ניתוק",
      maxDurationMin: "משך שיחה מרבי",
      speed: "מהירות מדויקת",
    },
    hintOf: {
      minInterruptionMs: "אם המתקשר מדבר פחות מזה, Tamara ממשיכה במשפט.",
      idleHangupSec: "אחרי שקט כזה, Tamara נפרדת ומנתקת.",
      maxDurationMin: "כשמגיעים למשך הזה, Tamara מסיימת את השיחה בנימוס.",
      speed:
        "ריק: לפי הקצב שנבחר. מספר (למשל 1.1) מחליף אותו, והקצב יוצג כ„מותאם אישית”.",
    },
    unit: {
      ms: "מ״ש",
      s: "שנ׳",
      min: "דק׳",
    },
    speedFollowsPace: "לפי הקצב",
  },
};

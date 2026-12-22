// The developer fields' own words (the module is standalone: no next-intl, no site messages). The module is the
// single source of these strings (the follow-up PR that deleted VoiceBrick): their old VoiceBrick keys are gone.
import type { DevLimitKey, VoiceModuleLocale } from "../types";

export interface DevMessages {
  hint: string;
  label: Record<DevLimitKey | "speed", string>;
  hintOf: Record<DevLimitKey | "speed", string>;
  unit: Record<"ms" | "s" | "min", string>;
  speedFollowsPace: string;
  /** The exact speed where the voice honours it: its real limits. */
  speedLimits: string;
  /** The exact speed where the voice ignores it (the field is shown, disabled). */
  speedNone: string;
  /** Q3 (VP item 9): MOVED here from ./admin-messages.ts (same words): the admin block's title and its loading line
   *  are drawn while the admin chunk loads on the developer disclosure's first open, so they travel with the module. */
  adminTitle: string;
  adminLoading: string;
}

export const DEV_MESSAGES: Record<VoiceModuleLocale, DevMessages> = {
  fr: {
    hint: "Durées limites de chaque appel. Les valeurs par défaut conviennent dans la plupart des cas.",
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
    speedLimits: "Entre {min} et {max} : au-delà, la voix reste dans ces limites.",
    speedNone: "Cette voix n'a pas de vitesse exacte : elle suit le rythme choisi.",
    adminTitle: "Profil vocal",
    adminLoading: "Chargement…",
  },
  en: {
    hint: "Time limits for each call. The defaults suit most cases.",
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
    speedLimits: "Between {min} and {max}: beyond that, the voice stays within these limits.",
    speedNone: "This voice has no exact speed: it follows the chosen pace.",
    adminTitle: "Voice profile",
    adminLoading: "Loading…",
  },
  he: {
    hint: "מגבלות זמן לכל שיחה. ברירות המחדל מתאימות לרוב המקרים.",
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
    speedLimits: "בין {min} ל־{max}: מעבר לכך, הקול נשאר בגבולות האלה.",
    speedNone: "לקול הזה אין מהירות מדויקת: הוא פועל לפי הקצב שנבחר.",
    adminTitle: "פרופיל קולי",
    adminLoading: "טוען…",
  },
};

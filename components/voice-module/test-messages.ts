// The mic test card's OWN strings (the module is standalone: no next-intl, no site messages).
// Copied verbatim from the current wording, keys cited per line:
//   reception: messages/{fr,en,he}.json → LiveTest.*
//   vox:       messages/vox/{fr,en}.json → Vox.account.voiceStyle.mic.error.* (vox has no he file: the he lines
//              marked NEW below are new translations, not copies)
// A transport's or a browser's own text never reaches the screen: the card shows a sentence for a REASON KEY.

import type { VoiceModuleLocale } from "./types";

/** Why a test could not start or stopped early. The site's adapter maps its own failures to one of these. */
export const VOICE_TEST_REASONS = [
  "not_configured",
  "rate_limited",
  "unavailable",
  "plan_required",
  "unauthorized",
  "connect_failed",
  "failed",
  "mic_refused",
  "no_microphone",
  "connector_off",
  "connection_lost",
] as const;
export type VoiceTestReason = (typeof VOICE_TEST_REASONS)[number];

export function isVoiceTestReason(v: unknown): v is VoiceTestReason {
  return typeof v === "string" && (VOICE_TEST_REASONS as readonly string[]).includes(v);
}

/** What startTest() rejects with: a reason key (+ the minutes to wait, rate_limited only). Never shown as text. */
export class VoiceTestError extends Error {
  readonly reason: VoiceTestReason;
  readonly minutes: number | null;
  constructor(reason: VoiceTestReason, minutes: number | null = null) {
    super(reason);
    this.name = "VoiceTestError";
    this.reason = reason;
    this.minutes = minutes;
  }
}

/** Any rejection → { reason, minutes }: a VoiceTestError, a bare reason key, else "failed". */
export function toVoiceTestFailure(e: unknown): { reason: VoiceTestReason; minutes: number | null } {
  if (e instanceof VoiceTestError) return { reason: e.reason, minutes: e.minutes };
  if (isVoiceTestReason(e)) return { reason: e, minutes: null };
  return { reason: "failed", minutes: null };
}

export interface TestCardMessages {
  title: string;
  status: { idle: string; connecting: string; live: string; ended: string; error: string };
  startAria: string;
  stopAria: string;
  /** dirty + the test runs the SAVED settings (reception). */
  saveFirst: string;
  /** dirty + the test runs the CURRENT draft (vox). */
  testsDraft: string;
  mute: string;
  muted: string;
  hintLive: string;
  hintIdle: string;
  conversation: string;
  emptyLive: string;
  emptyIdle: string;
  /** The countdown's accessible name. */
  remaining: string;
  /** The conversation box's accessible name. */
  transcript: string;
  errors: Record<Exclude<VoiceTestReason, "rate_limited">, string> & { rateLimited: string; rateLimitedNoTime: string };
}

export const TEST_CARD_MESSAGES: Record<VoiceModuleLocale, TestCardMessages> = {
  fr: {
    title: "Tester en direct", // LiveTest.title
    status: {
      idle: "Prêt", // LiveTest.status.idle
      connecting: "Connexion…", // LiveTest.status.connecting
      live: "En ligne — parlez", // LiveTest.status.connected
      ended: "Prêt", // LiveTest.status.idle (reception goes back to idle after a test)
      error: "Erreur", // LiveTest.status.error
    },
    startAria: "Démarrer le test vocal", // LiveTest.startAria
    stopAria: "Arrêter le test", // LiveTest.stopAria
    saveFirst: "Sauvegardez pour tester vos changements.", // LiveTest.saveFirst
    testsDraft: "Vous testez vos réglages actuels, pas encore enregistrés.", // NEW (VP wording)
    mute: "Couper le micro", // LiveTest.mute
    muted: "Micro coupé", // LiveTest.muted
    hintLive: "Parlez, ou cliquez pour arrêter", // LiveTest.hintLive
    hintIdle: "Cliquez et parlez pour tester", // LiveTest.hintIdle
    conversation: "Conversation", // LiveTest.conversation
    emptyLive: "En écoute… parlez à votre agent.", // LiveTest.emptyLive
    emptyIdle: "Cliquez sur le micro pour démarrer un test.", // LiveTest.emptyIdle
    remaining: "Temps restant", // NEW (no current key)
    transcript: "Conversation", // LiveTest.conversation (the box had a hard-coded English "Transcript")
    errors: {
      not_configured: "Le test en direct n'est pas disponible pour le moment.", // LiveTest.errors.notConfigured
      rateLimited: "Trop de tests d'affilée. Réessayez dans {minutes} min.", // LiveTest.errors.rateLimited
      rateLimitedNoTime: "Trop de tests d'affilée. Réessayez un peu plus tard.", // LiveTest.errors.rateLimitedNoTime
      unavailable: "Le test en direct est momentanément indisponible. Réessayez dans un instant.", // LiveTest.errors.unavailable
      plan_required: "Le test en direct de cet agent n'est pas inclus dans votre forfait.", // LiveTest.errors.planRequired
      unauthorized: "Votre session a expiré. Reconnectez-vous.", // LiveTest.errors.unauthorized
      connect_failed: "La connexion n'a pas abouti. Vérifiez votre réseau et votre micro, puis réessayez.", // LiveTest.errors.connectFailed
      failed: "Le test n'a pas pu démarrer. Réessayez.", // LiveTest.errors.failed
      mic_refused:
        "Le micro est bloqué pour ce site. Autorisez-le dans les réglages du navigateur (l'icône à gauche de l'adresse), puis réessayez.", // Vox.account.voiceStyle.mic.error.refused
      no_microphone: "Aucun micro n'a été trouvé. Branchez-en un, puis réessayez.", // Vox.account.voiceStyle.mic.error.noMicrophone
      connector_off: "Cet agent est désactivé : réactivez-le dans ses réglages pour le tester au micro.", // Vox.account.voiceStyle.mic.error.connectorOff
      connection_lost: "La connexion s'est interrompue. Seul le temps écoulé est compté. Réessayez.", // Vox.account.voiceStyle.mic.error.connectionLost
    },
  },
  en: {
    title: "Test it live", // LiveTest.title
    status: {
      idle: "Ready", // LiveTest.status.idle
      connecting: "Connecting…", // LiveTest.status.connecting
      live: "Live — speak now", // LiveTest.status.connected
      ended: "Ready", // LiveTest.status.idle
      error: "Error", // LiveTest.status.error
    },
    startAria: "Start the voice test", // LiveTest.startAria
    stopAria: "Stop the test", // LiveTest.stopAria
    saveFirst: "Save to test your changes.", // LiveTest.saveFirst
    testsDraft: "You're testing your current settings, not saved yet.", // NEW
    mute: "Mute mic", // LiveTest.mute
    muted: "Mic muted", // LiveTest.muted
    hintLive: "Speak, or click to stop", // LiveTest.hintLive
    hintIdle: "Click and speak to test", // LiveTest.hintIdle
    conversation: "Conversation", // LiveTest.conversation
    emptyLive: "Listening… speak to your agent.", // LiveTest.emptyLive
    emptyIdle: "Click the mic to start a test.", // LiveTest.emptyIdle
    remaining: "Time left", // NEW
    transcript: "Conversation", // LiveTest.conversation
    errors: {
      not_configured: "Live testing isn't available right now.", // LiveTest.errors.notConfigured
      rateLimited: "Too many tests in a row. Try again in {minutes} min.", // LiveTest.errors.rateLimited
      rateLimitedNoTime: "Too many tests in a row. Try again a little later.", // LiveTest.errors.rateLimitedNoTime
      unavailable: "Live testing is temporarily unavailable. Try again in a moment.", // LiveTest.errors.unavailable
      plan_required: "Live testing this agent isn't included in your plan.", // LiveTest.errors.planRequired
      unauthorized: "Your session has expired. Please sign in again.", // LiveTest.errors.unauthorized
      connect_failed: "The connection didn't go through. Check your network and microphone, then try again.", // LiveTest.errors.connectFailed
      failed: "The test couldn't start. Please try again.", // LiveTest.errors.failed
      mic_refused:
        "The microphone is blocked for this site. Allow it in the browser's settings (the icon next to the address), then try again.", // Vox.account.voiceStyle.mic.error.refused
      no_microphone: "No microphone was found. Plug one in, then try again.", // Vox.account.voiceStyle.mic.error.noMicrophone
      connector_off: "This agent is off: turn it back on in its settings to test it with your microphone.", // Vox.account.voiceStyle.mic.error.connectorOff
      connection_lost: "The connection dropped. Only the elapsed time is counted. Try again.", // Vox.account.voiceStyle.mic.error.connectionLost
    },
  },
  he: {
    title: "בדיקה בזמן אמת", // LiveTest.title
    status: {
      idle: "מוכן", // LiveTest.status.idle
      connecting: "מתחבר…", // LiveTest.status.connecting
      live: "מחובר — דברו", // LiveTest.status.connected
      ended: "מוכן", // LiveTest.status.idle
      error: "שגיאה", // LiveTest.status.error
    },
    startAria: "התחלת בדיקה קולית", // LiveTest.startAria
    stopAria: "עצירת הבדיקה", // LiveTest.stopAria
    saveFirst: "שמרו כדי לבדוק את השינויים שלכם.", // LiveTest.saveFirst
    testsDraft: "אתם בודקים את ההגדרות הנוכחיות שלכם, שעדיין לא נשמרו.", // NEW
    mute: "השתקת המיקרופון", // LiveTest.mute
    muted: "המיקרופון מושתק", // LiveTest.muted
    hintLive: "דברו, או לחצו כדי לעצור", // LiveTest.hintLive
    hintIdle: "לחצו ודברו כדי לבדוק", // LiveTest.hintIdle
    conversation: "שיחה", // LiveTest.conversation
    emptyLive: "מאזין… דברו עם הסוכן שלכם.", // LiveTest.emptyLive
    emptyIdle: "לחצו על המיקרופון כדי להתחיל בדיקה.", // LiveTest.emptyIdle
    remaining: "הזמן שנותר", // NEW
    transcript: "שיחה", // LiveTest.conversation
    errors: {
      not_configured: "הבדיקה החיה אינה זמינה כרגע.", // LiveTest.errors.notConfigured
      rateLimited: "יותר מדי בדיקות ברצף. נסו שוב בעוד {minutes} דק׳.", // LiveTest.errors.rateLimited
      rateLimitedNoTime: "יותר מדי בדיקות ברצף. נסו שוב מעט מאוחר יותר.", // LiveTest.errors.rateLimitedNoTime
      unavailable: "הבדיקה החיה אינה זמינה זמנית. נסו שוב בעוד רגע.", // LiveTest.errors.unavailable
      plan_required: "בדיקה חיה של הסוכן הזה אינה כלולה בחבילה שלכם.", // LiveTest.errors.planRequired
      unauthorized: "פג תוקף החיבור שלכם. התחברו מחדש.", // LiveTest.errors.unauthorized
      connect_failed: "החיבור לא הצליח. בדקו את הרשת ואת המיקרופון ונסו שוב.", // LiveTest.errors.connectFailed
      failed: "לא ניתן היה להתחיל את הבדיקה. נסו שוב.", // LiveTest.errors.failed
      mic_refused: "המיקרופון חסום לאתר הזה. אפשרו אותו בהגדרות הדפדפן (הסמל ליד הכתובת) ונסו שוב.", // NEW (vox has no he)
      no_microphone: "לא נמצא מיקרופון. חברו מיקרופון ונסו שוב.", // NEW
      connector_off: "הסוכן הזה כבוי: הפעילו אותו מחדש בהגדרות שלו כדי לבדוק אותו במיקרופון.", // NEW
      connection_lost: "החיבור נקטע. רק הזמן שחלף נספר. נסו שוב.", // NEW
    },
  },
};

/** The sentence for a failure, in the card's locale. */
export function voiceTestErrorMessage(locale: VoiceModuleLocale, reason: VoiceTestReason, minutes: number | null): string {
  const e = TEST_CARD_MESSAGES[locale].errors;
  if (reason === "rate_limited") {
    return minutes != null && minutes > 0 ? e.rateLimited.replace("{minutes}", String(minutes)) : e.rateLimitedNoTime;
  }
  return e[reason];
}

/** ms → "m:ss" (rounded UP to the second, so a fresh 120 s session reads 2:00). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

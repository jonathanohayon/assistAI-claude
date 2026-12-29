// The mic test card's OWN strings (the module is standalone: no next-intl, no site messages).
// Copied verbatim from the current wording, keys cited per line:
//   reception: messages/{fr,en,he}.json → LiveTest.*
//   vox:       the mic error lines (mic_refused, no_microphone, connector_off, connection_lost) were copied from
//              Vox.account.voiceStyle.mic.error.*, removed with their last reader (components/vox/MicTest.tsx): the
//              module's lines are the originals now (vox has no he file: the he lines marked NEW below are new
//              translations, not copies)
// A transport's or a browser's own text never reaches the screen: the card shows a sentence for a REASON KEY.

import type { VoiceModuleLocale, VoiceTestAccountAction } from "./types";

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
  // PR 765: a reception draft test refused by the route.
  "not_testable",
  "invalid_voice_config",
  "admin_only",
  "agent_cannot_call",
  // The ACCOUNT's calls are refused (the server's account gate): retrying can never work.
  "trial_ended",
  "trial_not_started",
  "subscription_expired",
] as const;
export type VoiceTestReason = (typeof VOICE_TEST_REASONS)[number];

/** The reasons that are the account's, not the test's: each has its fact + its next step (TestCardMessages.account). */
export const ACCOUNT_REFUSAL_REASONS = ["trial_ended", "trial_not_started", "subscription_expired"] as const;
export type AccountRefusalReason = (typeof ACCOUNT_REFUSAL_REASONS)[number];
export function isAccountRefusal(r: unknown): r is AccountRefusalReason {
  return typeof r === "string" && (ACCOUNT_REFUSAL_REASONS as readonly string[]).includes(r);
}

/** The action a reason really offers: a trial that has not started is ours to start, a plan link would not help. */
export function accountRefusalAction(reason: AccountRefusalReason, action?: VoiceTestAccountAction | null): VoiceTestAccountAction | null {
  if (!action || !action.href) return null;
  return reason === "trial_not_started" && action.kind === "billing" ? null : action;
}

export function isVoiceTestReason(v: unknown): v is VoiceTestReason {
  return typeof v === "string" && (VOICE_TEST_REASONS as readonly string[]).includes(v);
}

/**
 * rate_limited: which limit was reached. hour / day = the account's own; recent = several tests in a few minutes;
 * busy = the limit of ALL accounts (never the customer's doing). `clock` (day): when a new test can start.
 */
export interface VoiceTestWait {
  limit: "hour" | "day" | "recent" | "busy";
  clock?: { day: "today" | "tomorrow"; time: string };
}

/** What startTest() rejects with: a reason key (+ rate_limited only: the minutes to wait, the limit). Never shown as text. */
export class VoiceTestError extends Error {
  readonly reason: VoiceTestReason;
  readonly minutes: number | null;
  readonly wait: VoiceTestWait | null;
  constructor(reason: VoiceTestReason, minutes: number | null = null, wait: VoiceTestWait | null = null) {
    super(reason);
    this.name = "VoiceTestError";
    this.reason = reason;
    this.minutes = minutes;
    this.wait = wait;
  }
}

/** Any rejection → { reason, minutes } (+ wait when known): a VoiceTestError, a bare reason key, else "failed". */
export function toVoiceTestFailure(e: unknown): { reason: VoiceTestReason; minutes: number | null; wait?: VoiceTestWait } {
  if (e instanceof VoiceTestError) return { reason: e.reason, minutes: e.minutes, ...(e.wait ? { wait: e.wait } : {}) };
  if (isVoiceTestReason(e)) return { reason: e, minutes: null };
  return { reason: "failed", minutes: null };
}

export interface TestCardMessages {
  title: string;
  /**
   * The pill (role=status). live = the session is open, Tamara listening; speaking = the room's active speaker is
   * the agent; ended = a normal end; error = a failure; micBlocked = the microphone was refused (VP: not « Interrompu »).
   */
  status: { idle: string; mic: string; connecting: string; live: string; speaking: string; ended: string; error: string; micBlocked: string };
  startAria: string;
  stopAria: string;
  /** Ended: the round button's visible label + its accessible name. */
  restart: string;
  restartAria: string;
  /** Under the button while the browser's microphone prompt is open / while connecting. */
  hintMic: string;
  hintConnecting: string;
  /** Who said a line (above each bubble). */
  who: { agent: string; caller: string };
  /** Why a test ended normally ({m} = the server's limit in minutes). */
  ended: { limit: string; limitOne: string; limitNoTime: string; stopped: string; remote: string };
  /** Announced once (the card's status region) when 30 s are left. */
  thirtySeconds: string;
  /** dirty + the test runs the SAVED settings (reception): line 1; line 2 (bold) is saveFirst. */
  testsSaved: string;
  /** dirty + the test runs the SAVED settings (reception). */
  saveFirst: string;
  /** dirty + the test runs the CURRENT draft (vox). */
  testsDraft: string;
  /** VP 18/12: some edited controls aren't carried by the test: « Le test utilise {list} affichés. » + saveOthers. */
  testsUses: string;
  saveOthers: string;
  /** VP 18/12: only controls the test doesn't carry were edited. */
  saveThese: string;
  /** The carried categories' nouns, as the « testsUses » list writes them (fr / en: « et » / "and"; he: « ו »). */
  carryNouns: Record<"voice" | "language" | "engine" | "pace" | "style" | "tone", string>;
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
  /** The account's reasons: the fact, then the next step for the action the site offers ("" = none). */
  account: Record<AccountRefusalReason, { fact: string; billing: string; contact: string }> & { links: { billing: string; contact: string } };
  errors: Record<Exclude<VoiceTestReason, "rate_limited" | AccountRefusalReason>, string> & { rateLimited: string; rateLimitedNoTime: string; limitHour: string; limitRecent: string; limitDayToday: string; limitDayTomorrow: string; limitBusy: string; connectionLostMetered: string };
}

export const TEST_CARD_MESSAGES: Record<VoiceModuleLocale, TestCardMessages> = {
  fr: {
    title: "Tester en direct", // LiveTest.title
    status: {
      idle: "Prêt", // LiveTest.status.idle
      connecting: "Connexion…", // LiveTest.status.connecting
      mic: "Autorisation du micro", // NEW (Q1 spec item 2)
      live: "Tamara vous écoute", // NEW (Q1)
      speaking: "Tamara parle", // NEW (Q1)
      ended: "Terminé", // NEW (Q1: « ended » no longer reads « Prêt »)
      error: "Interrompu", // NEW (Q1)
      micBlocked: "Micro bloqué", // NEW (Q1, VP)
    },
    startAria: "Démarrer le test vocal", // LiveTest.startAria
    stopAria: "Arrêter le test", // LiveTest.stopAria
    restart: "Recommencer", // NEW (Q1)
    restartAria: "Recommencer le test", // NEW (Q1)
    hintMic: "Autorisez le micro dans la fenêtre du navigateur.", // NEW (Q1)
    hintConnecting: "Connexion à Tamara…", // NEW (Q1)
    who: { agent: "Tamara", caller: "Vous" }, // NEW (Q1)
    ended: {
      limit: "Le test s'est arrêté : la limite de {m} min est atteinte.", // NEW (Q1)
      limitOne: "Le test s'est arrêté : la limite de 1 min est atteinte.", // NEW (Q1; « 1 min » reads fine)
      limitNoTime: "Le test s'est arrêté : la limite de temps est atteinte.", // NEW (Q1)
      stopped: "Vous avez arrêté le test.", // NEW (Q1)
      remote: "Tamara a mis fin au test.", // NEW (Q1)
    },
    thirtySeconds: "Plus que 30 secondes.", // NEW (Q1)
    testsSaved: "Le test utilise vos réglages enregistrés, pas vos modifications.", // NEW (Q1 spec item 1)
    saveFirst: "Sauvegardez pour tester vos changements.", // LiveTest.saveFirst
    testsDraft: "Vous testez vos réglages actuels, pas encore enregistrés.", // NEW (VP wording)
    testsUses: "Le test utilise {list} affichés.", // NEW (VP 18/12)
    saveOthers: "Enregistrez pour tester vos autres changements.", // NEW (VP 18/12)
    saveThese: "Enregistrez pour tester ces changements.", // NEW (VP 18/12)
    carryNouns: { voice: "la voix", language: "la langue", engine: "le moteur", pace: "le rythme", style: "le style", tone: "le ton" }, // NEW
    mute: "Couper le micro", // LiveTest.mute
    muted: "Micro coupé", // LiveTest.muted
    hintLive: "Parlez, ou appuyez pour arrêter", // LiveTest.hintLive
    hintIdle: "Appuyez et parlez pour tester", // LiveTest.hintIdle
    conversation: "Conversation", // LiveTest.conversation
    emptyLive: "En écoute… parlez à votre agent.", // LiveTest.emptyLive
    emptyIdle: "Appuyez sur le micro pour démarrer un test.", // LiveTest.emptyIdle
    remaining: "Temps restant", // NEW (no current key)
    transcript: "Conversation", // LiveTest.conversation (the box had a hard-coded English "Transcript")
    // NEW (22/12, the trial's true cause; VP wording for trial_ended + billing)
    account: {
      trial_ended: { fact: "Votre essai gratuit est terminé.", billing: "Choisissez une offre pour continuer à tester.", contact: "Écrivez-nous pour continuer à tester." },
      trial_not_started: { fact: "Votre essai n'a pas encore pu démarrer. Notre équipe s'en occupe.", billing: "", contact: "" },
      subscription_expired: { fact: "Votre abonnement a expiré.", billing: "Renouvelez-le pour continuer à tester.", contact: "Écrivez-nous pour le renouveler." },
      links: { billing: "Voir les offres", contact: "Nous écrire" },
    },
    errors: {
      not_configured: "Le test en direct n'est pas disponible pour le moment.", // LiveTest.errors.notConfigured
      rateLimited: "Trop de tests d'affilée. Réessayez dans {minutes} min.", // LiveTest.errors.rateLimited
      rateLimitedNoTime: "Trop de tests d'affilée. Réessayez un peu plus tard.", // LiveTest.errors.rateLimitedNoTime
      limitHour: "Vous avez fait beaucoup de tests en une heure. Réessayez dans {minutes} min.", // NEW
      limitRecent: "Vous avez fait beaucoup de tests en quelques minutes. Réessayez dans {minutes} min.", // NEW
      limitDayToday: "Vous avez atteint le nombre de tests de la journée. Réessayez aujourd'hui à {time}.", // NEW
      limitDayTomorrow: "Vous avez atteint le nombre de tests de la journée. Réessayez demain à {time}.", // NEW
      limitBusy: "Beaucoup de tests sont en cours en ce moment. Réessayez dans {minutes} min.", // NEW
      unavailable: "Le test en direct est momentanément indisponible. Réessayez dans un instant.", // LiveTest.errors.unavailable
      plan_required: "Le test en direct de cet agent n'est pas inclus dans votre forfait.", // LiveTest.errors.planRequired
      unauthorized: "Votre session a expiré. Reconnectez-vous.", // LiveTest.errors.unauthorized
      connect_failed: "La connexion n'a pas abouti. Vérifiez votre réseau et votre micro, puis réessayez.", // LiveTest.errors.connectFailed
      failed: "Le test n'a pas pu démarrer. Réessayez.", // LiveTest.errors.failed
      not_testable: "Rien à tester pour l'instant : enregistrez d'abord les réglages de votre agent.", // NEW (PR 765 409)
      // NEW (PR 765 400, neutral) + VP's addition, now TRUE (Q2): the save refuses the same draft and shows each
      // field's sentence on its control (the module's fieldErrors), so saving tells what to fix
      // (scripts/tests/voice-module-test-card.test.ts pins both facts).
      invalid_voice_config: "Ces réglages ne peuvent pas être testés ici. Enregistrez-les pour voir ce qui doit être corrigé.",
      admin_only: "Un de ces réglages ne peut être changé que par notre équipe : il ne peut pas être testé ici.", // NEW (PR 765 403)
      agent_cannot_call: "Cet agent ne peut plus appeler. Créez-le à nouveau dans l'application Centres d'appels.", // LiveTest.errors.agentCannotCall
      mic_refused: "Le micro est bloqué pour ce site.", // Q1: 1st sentence only (the how-to: ./mic-help)
      no_microphone: "Aucun micro n'a été trouvé. Branchez-en un, puis réessayez.",
      connector_off: "Cet agent est désactivé : réactivez-le dans ses réglages pour le tester au micro.",
      connection_lost: "La connexion s'est interrompue.", // VP 16/12: an UNMETERED test
      connectionLostMetered: "La connexion s'est interrompue. Seul le temps écoulé est décompté de vos minutes.", // VP 16/12: a metered test (session.metered)
    },
  },
  en: {
    title: "Test it live", // LiveTest.title
    status: {
      idle: "Ready", // LiveTest.status.idle
      connecting: "Connecting…", // LiveTest.status.connecting
      mic: "Microphone permission", // NEW (Q1)
      live: "Tamara is listening", // NEW (Q1)
      speaking: "Tamara is speaking", // NEW (Q1)
      ended: "Ended", // NEW (Q1)
      error: "Interrupted", // NEW (Q1)
      micBlocked: "Mic blocked", // NEW (Q1)
    },
    startAria: "Start the voice test", // LiveTest.startAria
    stopAria: "Stop the test", // LiveTest.stopAria
    restart: "Start again", // NEW (Q1)
    restartAria: "Start the test again", // NEW (Q1)
    hintMic: "Allow the microphone in the browser's prompt.", // NEW (Q1)
    hintConnecting: "Connecting to Tamara…", // NEW (Q1)
    who: { agent: "Tamara", caller: "You" }, // NEW (Q1)
    ended: {
      limit: "The test stopped: the {m}-minute limit was reached.", // NEW (Q1)
      limitOne: "The test stopped: the 1-minute limit was reached.", // NEW (Q1)
      limitNoTime: "The test stopped: the time limit was reached.", // NEW (Q1)
      stopped: "You stopped the test.", // NEW (Q1)
      remote: "Tamara ended the test.", // NEW (Q1)
    },
    thirtySeconds: "30 seconds left.", // NEW (Q1)
    testsSaved: "The test uses your saved settings, not your changes.", // NEW (Q1)
    saveFirst: "Save to test your changes.", // LiveTest.saveFirst
    testsDraft: "You're testing your current settings, not saved yet.", // NEW
    testsUses: "The test uses the {list} shown.", // NEW (VP 18/12)
    saveOthers: "Save to test your other changes.", // NEW (VP 18/12)
    saveThese: "Save to test these changes.", // NEW (VP 18/12)
    carryNouns: { voice: "voice", language: "language", engine: "engine", pace: "pace", style: "style", tone: "tone" }, // NEW
    mute: "Mute mic", // LiveTest.mute
    muted: "Mic muted", // LiveTest.muted
    hintLive: "Speak, or press to stop", // LiveTest.hintLive
    hintIdle: "Press and speak to test", // LiveTest.hintIdle
    conversation: "Conversation", // LiveTest.conversation
    emptyLive: "Listening… speak to your agent.", // LiveTest.emptyLive
    emptyIdle: "Press the mic to start a test.", // LiveTest.emptyIdle
    remaining: "Time left", // NEW
    transcript: "Conversation", // LiveTest.conversation
    // NEW (22/12, see fr)
    account: {
      trial_ended: { fact: "Your free trial has ended.", billing: "Choose a plan to keep testing.", contact: "Write to us to keep testing." },
      trial_not_started: { fact: "Your trial couldn't start yet. Our team is on it.", billing: "", contact: "" },
      subscription_expired: { fact: "Your subscription has expired.", billing: "Renew it to keep testing.", contact: "Write to us to renew it." },
      links: { billing: "See the plans", contact: "Write to us" },
    },
    errors: {
      not_configured: "Live testing isn't available right now.", // LiveTest.errors.notConfigured
      rateLimited: "Too many tests in a row. Try again in {minutes} min.", // LiveTest.errors.rateLimited
      rateLimitedNoTime: "Too many tests in a row. Try again a little later.", // LiveTest.errors.rateLimitedNoTime
      limitHour: "You have run many tests in an hour. Try again in {minutes} min.", // NEW
      limitRecent: "You have run many tests in a few minutes. Try again in {minutes} min.", // NEW
      limitDayToday: "You have reached the number of tests for the day. Try again today at {time}.", // NEW
      limitDayTomorrow: "You have reached the number of tests for the day. Try again tomorrow at {time}.", // NEW
      limitBusy: "Many tests are running right now. Try again in {minutes} min.", // NEW
      unavailable: "Live testing is temporarily unavailable. Try again in a moment.", // LiveTest.errors.unavailable
      plan_required: "Live testing this agent isn't included in your plan.", // LiveTest.errors.planRequired
      unauthorized: "Your session has expired. Please sign in again.", // LiveTest.errors.unauthorized
      connect_failed: "The connection didn't go through. Check your network and microphone, then try again.", // LiveTest.errors.connectFailed
      failed: "The test couldn't start. Please try again.", // LiveTest.errors.failed
      not_testable: "Nothing to test yet: save your agent's settings first.", // NEW
      invalid_voice_config: "These settings can't be tested here. Save them to see what needs fixing.", // NEW (+ Q2 addition)
      admin_only: "One of these settings can only be changed by our team, so it can't be tested here.", // NEW
      agent_cannot_call: "This agent can't call any more. Create it again in the call centers app.", // LiveTest.errors.agentCannotCall
      mic_refused: "The microphone is blocked for this site.", // Q1: 1st sentence only (see fr)
      no_microphone: "No microphone was found. Plug one in, then try again.",
      connector_off: "This agent is off: turn it back on in its settings to test it with your microphone.",
      connection_lost: "The connection dropped.", // VP 16/12 (see fr)
      connectionLostMetered: "The connection dropped. Only the elapsed time counts toward your minutes.", // VP 16/12 (see fr)
    },
  },
  he: {
    title: "בדיקה בזמן אמת", // LiveTest.title
    status: {
      idle: "מוכן", // LiveTest.status.idle
      connecting: "מתחבר…", // LiveTest.status.connecting
      mic: "הרשאת מיקרופון", // NEW (Q1)
      live: "Tamara מקשיבה", // NEW (Q1; the brand in Latin)
      speaking: "Tamara מדברת", // NEW (Q1)
      ended: "הסתיים", // NEW (Q1)
      error: "נקטע", // NEW (Q1)
      micBlocked: "המיקרופון חסום", // NEW (Q1)
    },
    startAria: "התחלת בדיקה קולית", // LiveTest.startAria
    stopAria: "עצירת הבדיקה", // LiveTest.stopAria
    restart: "להתחיל מחדש", // NEW (Q1)
    restartAria: "התחלת הבדיקה מחדש", // NEW (Q1)
    hintMic: "אשרו את המיקרופון בחלון של הדפדפן.", // NEW (Q1)
    hintConnecting: "מתחברים ל-Tamara…", // NEW (Q1)
    who: { agent: "Tamara", caller: "אתם" }, // NEW (Q1)
    ended: {
      limit: "הבדיקה נעצרה: הגעתם למגבלה של {m} דקות.", // NEW (Q1)
      limitOne: "הבדיקה נעצרה: הגעתם למגבלה של דקה אחת.", // NEW (Q1; VP 16/12: never « 1 דקות »)
      limitNoTime: "הבדיקה נעצרה: הגעתם למגבלת הזמן.", // NEW (Q1)
      stopped: "עצרתם את הבדיקה.", // NEW (Q1)
      remote: "Tamara סיימה את הבדיקה.", // NEW (Q1)
    },
    thirtySeconds: "נותרו 30 שניות.", // NEW (Q1)
    testsSaved: "הבדיקה משתמשת בהגדרות השמורות, לא בשינויים שלכם.", // NEW (Q1)
    saveFirst: "שמרו כדי לבדוק את השינויים שלכם.", // LiveTest.saveFirst
    testsDraft: "אתם בודקים את ההגדרות הנוכחיות שלכם, שעדיין לא נשמרו.", // NEW
    testsUses: "הבדיקה משתמשת {list} המוצגים.", // NEW (VP 18/12)
    saveOthers: "שמרו כדי לבדוק את שאר השינויים.", // NEW (VP 18/12)
    saveThese: "שמרו כדי לבדוק את השינויים האלה.", // NEW (VP 18/12)
    carryNouns: { voice: "בקול", language: "בשפה", engine: "במנוע", pace: "בקצב", style: "בסגנון", tone: "בטון" }, // NEW
    mute: "השתקת המיקרופון", // LiveTest.mute
    muted: "המיקרופון מושתק", // LiveTest.muted
    hintLive: "דברו, או לחצו כדי לעצור", // LiveTest.hintLive
    hintIdle: "לחצו ודברו כדי לבדוק", // LiveTest.hintIdle
    conversation: "שיחה", // LiveTest.conversation
    emptyLive: "מאזין… דברו עם הסוכן שלכם.", // LiveTest.emptyLive
    emptyIdle: "לחצו על המיקרופון כדי להתחיל בדיקה.", // LiveTest.emptyIdle
    remaining: "הזמן שנותר", // NEW
    transcript: "שיחה", // LiveTest.conversation
    // NEW he (22/12, VP to read)
    account: {
      trial_ended: { fact: "תקופת הניסיון החינמית שלכם הסתיימה.", billing: "בחרו תוכנית כדי להמשיך לבדוק.", contact: "כתבו לנו כדי להמשיך לבדוק." },
      trial_not_started: { fact: "תקופת הניסיון שלכם עדיין לא התחילה. הצוות שלנו מטפל בזה.", billing: "", contact: "" },
      subscription_expired: { fact: "תוקף המינוי שלכם פג.", billing: "חדשו אותו כדי להמשיך לבדוק.", contact: "כתבו לנו כדי לחדש אותו." },
      links: { billing: "לתוכניות", contact: "כתבו לנו" },
    },
    errors: {
      not_configured: "הבדיקה החיה אינה זמינה כרגע.", // LiveTest.errors.notConfigured
      rateLimited: "יותר מדי בדיקות ברצף. נסו שוב בעוד {minutes} דק׳.", // LiveTest.errors.rateLimited
      rateLimitedNoTime: "יותר מדי בדיקות ברצף. נסו שוב מעט מאוחר יותר.", // LiveTest.errors.rateLimitedNoTime
      limitHour: "ביצעתם הרבה בדיקות בשעה אחת. נסו שוב בעוד {minutes} דק׳.", // NEW
      limitRecent: "ביצעתם הרבה בדיקות בכמה דקות. נסו שוב בעוד {minutes} דק׳.", // NEW
      limitDayToday: "הגעתם למספר הבדיקות היומי. נסו שוב היום בשעה {time}.", // NEW
      limitDayTomorrow: "הגעתם למספר הבדיקות היומי. נסו שוב מחר בשעה {time}.", // NEW
      limitBusy: "הרבה בדיקות מתבצעות כרגע. נסו שוב בעוד {minutes} דק׳.", // NEW
      unavailable: "הבדיקה החיה אינה זמינה זמנית. נסו שוב בעוד רגע.", // LiveTest.errors.unavailable
      plan_required: "בדיקה חיה של הסוכן הזה אינה כלולה בחבילה שלכם.", // LiveTest.errors.planRequired
      unauthorized: "פג תוקף החיבור שלכם. התחברו מחדש.", // LiveTest.errors.unauthorized
      connect_failed: "החיבור לא הצליח. בדקו את הרשת ואת המיקרופון ונסו שוב.", // LiveTest.errors.connectFailed
      failed: "לא ניתן היה להתחיל את הבדיקה. נסו שוב.", // LiveTest.errors.failed
      not_testable: "אין עדיין מה לבדוק: שמרו קודם את הגדרות הסוכן שלכם.", // NEW
      invalid_voice_config: "לא ניתן לבדוק כאן את ההגדרות האלה. שמרו אותן כדי לראות מה צריך לתקן.", // NEW (+ Q2 addition)
      admin_only: "אחת מההגדרות האלה ניתנת לשינוי רק על ידי הצוות שלנו, ולכן אי אפשר לבדוק אותה כאן.", // NEW
      agent_cannot_call: "הסוכן הזה כבר לא יכול להתקשר. צרו אותו מחדש באפליקציית מוקדי השיחות.", // LiveTest.errors.agentCannotCall
      mic_refused: "המיקרופון חסום לאתר הזה.", // NEW (vox has no he)
      no_microphone: "לא נמצא מיקרופון. חברו מיקרופון ונסו שוב.", // NEW
      connector_off: "הסוכן הזה כבוי: הפעילו אותו מחדש בהגדרות שלו כדי לבדוק אותו במיקרופון.", // NEW
      connection_lost: "החיבור נקטע.", // VP 16/12 (see fr)
      connectionLostMetered: "החיבור נקטע. רק הזמן שחלף ירד מהדקות שלכם.", // NEW he (VP to read)
    },
  },
};

/** The sentence for a failure, in the card's locale. */
export function voiceTestErrorMessage(locale: VoiceModuleLocale, reason: VoiceTestReason, minutes: number | null, metered = false, action: VoiceTestAccountAction | null = null, wait: VoiceTestWait | null = null): string {
  if (isAccountRefusal(reason)) {
    const a = TEST_CARD_MESSAGES[locale].account[reason];
    const shown = accountRefusalAction(reason, action);
    return shown && a[shown.kind] ? `${a.fact} ${a[shown.kind]}` : a.fact;
  }
  const e = TEST_CARD_MESSAGES[locale].errors;
  if (reason === "connection_lost") return metered ? e.connectionLostMetered : e.connection_lost;
  if (reason === "rate_limited") {
    if (wait?.clock) return (wait.clock.day === "today" ? e.limitDayToday : e.limitDayTomorrow).replace("{time}", wait.clock.time);
    if (wait && wait.limit !== "day" && minutes != null && minutes > 0) {
      return { hour: e.limitHour, recent: e.limitRecent, busy: e.limitBusy }[wait.limit].replace("{minutes}", String(minutes));
    }
    return minutes != null && minutes > 0 ? e.rateLimited.replace("{minutes}", String(minutes)) : e.rateLimitedNoTime;
  }
  return e[reason];
}

/** Why a test ended normally (the card's own end, or the session's onState("ended", { reason })). */
export type VoiceTestEnd = { kind: "limit"; limitMs: number | null } | { kind: "stopped" } | { kind: "remote" };

/** The ended sentence: « …la limite de 2 min est atteinte. » (minutes from the SESSION's limit, never a constant). */
export function voiceTestEndMessage(locale: VoiceModuleLocale, end: VoiceTestEnd): string {
  const e = TEST_CARD_MESSAGES[locale].ended;
  if (end.kind === "stopped") return e.stopped;
  if (end.kind === "remote") return e.remote;
  if (end.limitMs === null || !(end.limitMs > 0)) return e.limitNoTime;
  const m = Math.round((end.limitMs / 60_000) * 10) / 10;
  if (m === 1) return e.limitOne;
  const shown = Number.isInteger(m) ? String(m) : locale === "fr" ? String(m).replace(".", ",") : String(m);
  return e.limit.replace("{m}", shown);
}

/** ms → "m:ss" (rounded UP to the second, so a fresh 120 s session reads 2:00). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** The « testsUses » list: fr « a, b et c », en "a, b and c", he « a, b וc » (the « ו » joined to the last noun). */
export function carryList(locale: "fr" | "en" | "he", nouns: readonly string[]): string {
  if (nouns.length <= 1) return nouns.join("");
  const head = nouns.slice(0, -1).join(", ");
  const last = nouns[nouns.length - 1];
  if (locale === "he") return `${head} ו${last}`;
  return `${head} ${locale === "fr" ? "et" : "and"} ${last}`;
}

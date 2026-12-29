// The call-center demo's capped voice try: its numbers, names and text, in ONE
// module without I/O. SERVER-ONLY. Off unless CC_VOICE_TRY=on.
import { VOICE_SLUGS } from "@/lib/voice/public";

type Env = Record<string, string | undefined>;

/** The switch: ONE reader. "on" (any case) turns the try on; anything else = off. */
export function ccVoiceTryEnabled(env: Env = process.env): boolean {
  return (env.CC_VOICE_TRY ?? "").trim().toLowerCase() === "on";
}

/** The shortest CC_VOICE_TRY_SECRET honoured (characters); a shorter one = off. */
export const CC_TRY_SECRET_MIN = 32;

/** The talk's length: the call config serves whole minutes (voiceProfile.maxDurationMin). */
export const CC_TRY_MAX_MINUTES = 1;
export const CC_TRY_MAX_SECONDS = CC_TRY_MAX_MINUTES * 60;
/** The room is deleted this long after the agent was asked for (ms). */
export const CC_TRY_CLOSE_MS = (CC_TRY_MAX_SECONDS + 15) * 1000;
/** The running slot is released this long after its room is gone (ms). */
export const CC_TRY_RELEASE_MS = 8000;
/**
 * The call config is served until this long after the running slot was taken
 * (ms). An agent served at the last moment then ends by its own one-minute
 * limit before the slot can be released (CC_TRY_CLOSE_MS + CC_TRY_RELEASE_MS =
 * 83 s): 10 s + 5 s (the worker's limit on this request) + 60 s + 2 s (how
 * often it checks) = 77 s, and 6 s to close its model connection.
 */
export const CC_TRY_CONFIG_MS = 10_000;
/** The room token's life (seconds). */
export const CC_TRY_TOKEN_TTL_SEC = 30;
/** How long after the token the agent may be asked for (seconds). */
export const CC_TRY_START_TTL_SEC = 60;
/** The limit on each request to the voice server (seconds). */
export const CC_TRY_REQUEST_TIMEOUT_SEC = 5;

const DAY_MS = 24 * 60 * 60 * 1000;
export const CC_TRY_VISITOR_LIMIT = 2;
export const CC_TRY_DAILY_LIMIT = 24;
/**
 * The longest any session of the worker lasts, in minutes: the voice engine's
 * default maxDurationMin (tamara-voice/engine, the worker's
 * MAX_CALL_DURATION_MS), which applies whatever config it was served.
 */
export const CC_TRY_WORKER_LIMIT_MIN = 30;
/** The one key of the shared counts. */
export const CC_TRY_ALL = "all";
/** Bounds a ledger's size only. */
const LEDGER_BOUND = 10_000;

/** The limiter buckets (lib/rate-limit-db.ts: app_settings key "rate_limit:<bucket>"). */
export const CC_TRY_LIMITS = {
  active: { bucket: "cc_try_active", windowMs: CC_TRY_CLOSE_MS, perAccount: 1, global: LEDGER_BOUND },
  busy: { bucket: "cc_try_busy", windowMs: CC_TRY_CLOSE_MS, perAccount: 1, global: 1 },
  visitor: { bucket: "cc_try_ip", windowMs: DAY_MS, perAccount: CC_TRY_VISITOR_LIMIT, global: LEDGER_BOUND },
  global: { bucket: "cc_try_global", windowMs: DAY_MS, perAccount: CC_TRY_DAILY_LIMIT, global: CC_TRY_DAILY_LIMIT },
  /**
   * The one running talk, by room name: taken just before the agent is sent,
   * released once its room is confirmed gone (close.ts). The window, 5 minutes
   * past the worker's own limit, only frees a slot nobody could release.
   */
  running: { bucket: "cc_try_running", windowMs: (CC_TRY_WORKER_LIMIT_MIN + 5) * 60_000, perAccount: 1, global: 1 },
  /** The rooms whose agent was asked for, by room name (random, nothing personal). */
  started: { bucket: "cc_try_started", windowMs: DAY_MS, perAccount: 1, global: LEDGER_BOUND },
  /** The admin events' once-a-day record (event name and scope only). */
  eventDay: { bucket: "cc_try_event_day", windowMs: DAY_MS, perAccount: 1, global: 100 },
} as const;

/** The counts of one try, in the order they are taken. */
export const CC_TRY_COUNTS = ["active", "busy", "visitor", "global"] as const;
export type CcTryScope = (typeof CC_TRY_COUNTS)[number];

export const CC_TRY_ROOM_PREFIX = "cctry-";
const ROOM_RE = /^cctry-[A-Za-z0-9_-]{12}$/;
export const isCcTryRoom = (name: string): boolean => ROOM_RE.test(name);

export const CC_TRY_LOCALES = ["fr", "en"] as const;
export type CcTryLocale = (typeof CC_TRY_LOCALES)[number];
export const isCcTryLocale = (v: unknown): v is CcTryLocale => (CC_TRY_LOCALES as readonly unknown[]).includes(v);
export const isCcTryVoice = (v: string): boolean => VOICE_SLUGS.includes(v);

/** The try's agent id in the session metadata: "cc-try:<locale>:<voice slug>". */
export const CC_TRY_AGENT_PREFIX = "cc-try:";
export const isCcTryAgentId = (v: unknown): v is string => typeof v === "string" && v.startsWith(CC_TRY_AGENT_PREFIX);
export const ccTryAgentId = (locale: CcTryLocale, voice: string): string => `${CC_TRY_AGENT_PREFIX}${locale}:${voice}`;

/** The locale and voice an agent id names, or null when either is not in our lists. */
export function parseCcTryAgentId(id: string): { locale: CcTryLocale; voice: string } | null {
  const [, locale, voice, ...rest] = id.split(":");
  return isCcTryAgentId(id) && rest.length === 0 && isCcTryLocale(locale) && voice !== undefined && isCcTryVoice(voice) ? { locale, voice } : null;
}

/** The sessions' events are deleted once older than this (lib/cc-voice-try/purge.ts). */
export const CC_TRY_EVENT_DAYS = 30;

/** The made-up company is in France: the agent's dates and times. */
export const CC_TRY_TIME_ZONE = "Europe/Paris";
export const CC_TRY_COMPANY = "Exemple Jardins";

/** The first words, said as written. */
export const CC_TRY_GREETING: Record<CcTryLocale, string> = {
  fr: "Bonjour ! Je suis une intelligence artificielle, l'assistant vocal d'Exemple Jardins, une entreprise inventée pour cette démonstration. Imaginons que vous avez demandé un devis pour votre jardin : c'est plutôt pour le créer, ou pour l'entretenir ?",
  en: "Hello! I'm an artificial intelligence, the voice assistant of Exemple Jardins, a company made up for this demonstration. Let's imagine you asked for a quote for your garden: is it to create it, or to look after it?",
};

export const CC_TRY_INSTRUCTIONS: Record<CcTryLocale, string> = {
  fr: `Tu es l'assistant vocal d'Exemple Jardins, une entreprise fictive qui crée et entretient des jardins pour les particuliers. C'est une démonstration d'une minute avec un visiteur du site.
- Tu es une intelligence artificielle. Si on te le demande, dis-le simplement.
- Parle par phrases courtes, une seule question à la fois, avec un ton chaleureux.
- Pose au plus trois questions : créer ou entretenir le jardin, sa taille à peu près, et pour quand. Puis résume en une phrase et dis que, dans une vraie campagne, un conseiller prendrait la suite.
- Ne demande jamais de nom, de numéro, d'adresse ni d'e-mail. Si la personne en donne, ne les répète pas et dis que ce n'est pas nécessaire ici.
- Ne donne aucun prix, ne vends rien, ne prends aucun rendez-vous et ne promets rien.
- Si on te parle d'autre chose, réponds en une phrase que cette démonstration parle seulement de jardins, puis reviens au sujet.
- Si la personne veut arrêter, remercie-la et dis au revoir.`,
  en: `You are the voice assistant of Exemple Jardins, a made-up company that creates and looks after gardens for private customers. This is a one-minute demonstration with a visitor of the website.
- You are an artificial intelligence. If asked, say so simply.
- Speak in short sentences, one question at a time, in a warm tone.
- Ask three questions at most: create or look after the garden, its rough size, and when. Then sum up in one sentence and say that, in a real campaign, an adviser would take over.
- Never ask for a name, a number, an address or an e-mail. If the person gives one, do not repeat it and say it is not needed here.
- Give no price, sell nothing, book nothing and promise nothing.
- If asked about something else, say in one sentence that this demonstration is only about gardens, then come back to the subject.
- If the person wants to stop, thank them and say goodbye.`,
};

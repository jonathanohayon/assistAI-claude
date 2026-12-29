// The vox home's capped real-voice try (issue #669): its numbers, in ONE
// import-free module. CLIENT-SAFE: the FE card reads the same constants as the
// route (lib/voice-try/handler.ts) and the mint (lib/live-test/mint.ts).

/** The session length: the worker hard-stops the try at this many seconds (the token's metadata carries it). */
export const VOICE_TRY_MAX_SECONDS = 60;
/** The room token's join margin, on top of the session (TTL = session + margin). */
export const VOICE_TRY_JOIN_MARGIN_SECONDS = 30;
/** The room token's life. */
export const VOICE_TRY_TOKEN_TTL_SEC = VOICE_TRY_MAX_SECONDS + VOICE_TRY_JOIN_MARGIN_SECONDS;

/** How long after the token the page may ask for the agent (seconds): the time to load and join the room. */
export const VOICE_TRY_START_TTL_SEC = 45;
/** How long a started room stays recorded (ms): well past the permit's life and the session. */
export const VOICE_TRY_STARTED_KEEP_MS = 60 * 60 * 1000;
/** How long the page waits for the start's answer (ms) before it leaves the room. */
export const VOICE_TRY_START_WAIT_MS = 8000;
/** The server's own limit on sending the agent (seconds): under the page's wait. */
export const VOICE_TRY_SEND_TIMEOUT_SEC = 5;

/** The per-visitor rolling window (hours). */
export const VOICE_TRY_VISITOR_WINDOW_HOURS = 24;
/** Tries per visitor (the keyed IP hash) per rolling window. */
export const VOICE_TRY_VISITOR_LIMIT = 2;
/** "1 active per visitor": a try counts as active for the session plus this margin (seconds). */
export const VOICE_TRY_ACTIVE_MARGIN_SECONDS = 15;
/** Tries at once, all visitors together. */
export const VOICE_TRY_PLACES = 2;
/** How long a try holds its place (seconds), from its token: the latest start, the session and the margin. It frees itself. */
export const VOICE_TRY_PLACE_SECONDS = VOICE_TRY_START_TTL_SEC + VOICE_TRY_MAX_SECONDS + VOICE_TRY_ACTIVE_MARGIN_SECONDS;
/** The global cap per rolling window when VOICE_TRY_DAILY_CAP is unset or invalid. */
export const VOICE_TRY_DAILY_CAP_DEFAULT = 30;
/** The highest VOICE_TRY_DAILY_CAP honoured (a larger value reads as the default: a typo never opens the tap). */
export const VOICE_TRY_DAILY_CAP_MAX = 1000;

/**
 * How long a visitor's keyed IP hash can stay in the limiter ledgers at most
 * (hours): the 24-h window, plus one period of the purge step in the
 * trial-cleanup cron (which prunes the try buckets to the window). Holds only
 * while that cron runs at least daily.
 */
export const VOICE_TRY_IP_HASH_MAX_HOURS = 48;

/** The try account's test calls + events are deleted once older than this (lib/voice-try/purge.ts). */
export const VOICE_TRY_HISTORY_DAYS = 30;
/** How often that deletion runs at most apart: once a day (purge.ts gates it on one UTC hour). */
export const VOICE_TRY_HISTORY_INTERVAL_HOURS = 24;
/** The card's bound: a try's date + length are kept AT MOST this many days (the window + one run interval). */
export const VOICE_TRY_RECORD_MAX_DAYS = VOICE_TRY_HISTORY_DAYS + Math.ceil(VOICE_TRY_HISTORY_INTERVAL_HOURS / 24); // = 31

/** The page languages a try can run in (the body's `locale`). */
export const VOICE_TRY_LOCALES = ["fr", "en"] as const;
export type VoiceTryLocale = (typeof VOICE_TRY_LOCALES)[number];

/** The limiter buckets (lib/rate-limit-db.ts: app_settings key "rate_limit:<bucket>"). */
export const VOICE_TRY_BUCKETS = {
  visitor: "voice_try_ip",
  active: "voice_try_active",
  global: "voice_try_global",
  /** The tries running now, all visitors together. */
  places: "voice_try_places",
  /** The rooms whose agent was asked for (a hash of the room name, never a visitor's). */
  started: "voice_try_started",
  /** The admin events' once-a-day dedup (ids only: the event name and scope). */
  eventDedup: "voice_try_event_day",
} as const;

/** Every 429 scope. */
export const VOICE_TRY_SCOPES = ["visitor", "active", "global"] as const;
export type VoiceTryScope = (typeof VOICE_TRY_SCOPES)[number];

/** Every error code the route may return (fixed words only). */
export const VOICE_TRY_ERRORS = ["invalid_body", "try_rate_limited", "unavailable", "expired"] as const;
export type VoiceTryError = (typeof VOICE_TRY_ERRORS)[number];

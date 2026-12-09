// The STATE-BASED admin alert of a failing engine decision for the voice
// picker / the opener (lib/voice/choice-load.ts callVoiceForChoice).
// SERVER-ONLY.
//
// THE 24-HOUR RULE (the provider_refused_state / provider_numbers_stale_state
// pattern, no migration). One app_settings row per account,
// `voice_choice_engine_state:<userId>` = { failingSince, lastAlertAt }, holds
// what was last ANNOUNCED:
//   - a decision throws and nothing is announced → ONE « ... failed » alert
//     (the reader's wording, the ledger key voiceChoiceEngineFailedAlertKey);
//   - it keeps throwing → nothing, except ONE « still failing » reminder once
//     a day (REMINDER_AFTER_MS after the last alert / reminder);
//   - a decision succeeds again for that account → ONE « OK again ».
// A send that doesn't go out (quiet hours, every channel failing, the ledger
// already holding the slot) leaves the announced state as it was: the next
// read tries again. Each send also goes through the alert ledger
// (lib/alerts.ts), so concurrent reads can't double it.
//
// OFF THE CALL PATH: callVoiceForChoice fires both handlers and forgets them
// (lib/agent/fire-safely.ts), so a slow, hanging or throwing state read never
// delays nor changes its answer (the opener is read on every call).
// The success path also stays cheap: a success reads the state at most once
// an hour per account per process (OK_RECHECK_MS), unless this process saw
// that account fail. Another web process's failure is therefore announced as
// recovered within the hour.
//
// FAIL-OPEN: a state read failure on a failure → the previous behaviour (the
// « failed » alert, deduped per account per day); on a success → nothing.
// A state write failure is logged. Nothing here ever throws to the reader.
// The alerts name the reader, the error CLASS and the account id: never an
// error message.

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";
import type { alertAdmins } from "@/lib/alerts";

const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
/** The daily reminder: a day after the last alert or reminder. */
export const REMINDER_AFTER_MS = DAY_MS;
/** How long a success that found no failure state skips the next state read. */
export const OK_RECHECK_MS = HOUR_MS;

/** Who asks for the served voice: its wording in the failure log + alerts. */
export type ServedVoiceReader = "voice picker" | "opener";

type AlertArgs = Parameters<typeof alertAdmins>[0];
export type ChoiceAlert = (args: AlertArgs) => Promise<unknown>;

/** The alert ledger key of a failed engine decision: one per account (the « failed » alert). */
export function voiceChoiceEngineFailedAlertKey(userId: string): string {
  return `voice_choice_engine_failed:${userId}`;
}

/** The app_settings key holding one account's announced failure. */
export function voiceChoiceStateKey(userId: string): string {
  return `voice_choice_engine_state:${userId}`;
}

export type VoiceChoiceFailState = {
  /** When the announced failure started (epoch ms). */
  failingSince: number;
  /** The last « failed » alert or reminder that went out (epoch ms). */
  lastAlertAt: number;
};

/** A stored value that isn't a valid state counts as no state. */
export function parseVoiceChoiceState(raw: string | null): VoiceChoiceFailState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object") return null;
    const { failingSince, lastAlertAt } = v;
    if (typeof failingSince !== "number" || !Number.isFinite(failingSince)) return null;
    if (typeof lastAlertAt !== "number" || !Number.isFinite(lastAlertAt)) return null;
    return { failingSince, lastAlertAt };
  } catch {
    return null;
  }
}

/** The state store, injectable so unit tests run without a database. */
export type VoiceChoiceStateStore = {
  read: (userId: string) => Promise<VoiceChoiceFailState | null>;
  write: (userId: string, state: VoiceChoiceFailState) => Promise<void>;
  clear: (userId: string) => Promise<void>;
};

export const dbVoiceChoiceStateStore: VoiceChoiceStateStore = {
  async read(userId) {
    const [row] = await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, voiceChoiceStateKey(userId)))
      .limit(1);
    return parseVoiceChoiceState(row?.value ?? null);
  },
  async write(userId, state) {
    const value = JSON.stringify(state);
    await db
      .insert(appSettings)
      .values({ key: voiceChoiceStateKey(userId), value, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  },
  async clear(userId) {
    await db.delete(appSettings).where(eq(appSettings.key, voiceChoiceStateKey(userId)));
  },
};

/** The per-process memo of the success path: account → when a success last found no state. */
const okCheckedAt = new Map<string, number>();

/** Tests only: forget the success-path memo. */
export function resetVoiceChoiceOkMemo(): void {
  okCheckedAt.clear();
}

export type VoiceChoiceAlertDeps = {
  alert: ChoiceAlert;
  state: VoiceChoiceStateStore;
  now: () => number;
};

function utcText(t: number): string {
  return `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** The « failed » wording per reader; "voice picker" is the previous one, byte for byte. */
export function decisionFailedWording(reader: ServedVoiceReader, cls: string, userId: string): { log: string; subject: string; body: string } {
  if (reader === "opener") {
    return {
      log: `[opener] engine decision failed (${cls}); no pre-rendered opener`,
      subject: "Opener engine decision failed",
      body: `The engine decision of the opener threw (${cls}) for account ${userId}. Its calls get no pre-rendered opener (the model greets) until this is fixed.`,
    };
  }
  return {
    log: `[voice-choice] engine decision failed (${cls}); the choice shows the account's engine`,
    subject: "Voice picker engine decision failed",
    body: `The engine decision of the voice picker threw (${cls}) for account ${userId}. Its picker shows the account's engine until this is fixed.`,
  };
}

const label = (reader: ServedVoiceReader) => (reader === "opener" ? "Opener" : "Voice picker");

async function sendSafely(alert: ChoiceAlert, args: AlertArgs): Promise<boolean> {
  try {
    return (await alert(args)) === true;
  } catch (e) {
    console.warn(`[voice-choice] engine-failed alert failed (${errorClass(e)})`);
    return false;
  }
}

async function writeSafely(d: VoiceChoiceAlertDeps, userId: string, state: VoiceChoiceFailState): Promise<void> {
  try {
    await d.state.write(userId, state);
  } catch (e) {
    console.warn(`[voice-choice] alert state write failed (${errorClass(e)})`);
  }
}

/** The class of a thrown value, never its message (it may carry data). */
export function errorClass(e: unknown): string {
  if (e instanceof Error) return e.constructor?.name || "Error";
  return typeof e;
}

/** A decision threw for `userId`. Sends the « failed » alert or the daily reminder per the state. Never throws. */
export async function onVoiceChoiceDecisionFailed(
  args: { userId: string; reader: ServedVoiceReader; cls: string },
  d: VoiceChoiceAlertDeps,
): Promise<void> {
  const { userId, reader, cls } = args;
  okCheckedAt.delete(userId);
  try {
    const now = d.now();
    const w = decisionFailedWording(reader, cls, userId);
    let state: VoiceChoiceFailState | null;
    try {
      state = await d.state.read(userId);
    } catch (e) {
      // Fail-open: the previous behaviour, one alert per account per day.
      console.warn(`[voice-choice] alert state read failed (${errorClass(e)})`);
      await sendSafely(d.alert, { key: voiceChoiceEngineFailedAlertKey(userId), subject: w.subject, body: w.body, dedupMs: DAY_MS, severity: "warning" });
      return;
    }
    if (!state) {
      // The hour window only stops a concurrent double; the state stops the rest.
      const sent = await sendSafely(d.alert, { key: voiceChoiceEngineFailedAlertKey(userId), subject: w.subject, body: w.body, dedupMs: HOUR_MS, severity: "warning" });
      if (sent) await writeSafely(d, userId, { failingSince: now, lastAlertAt: now });
      return;
    }
    if (now - state.lastAlertAt < REMINDER_AFTER_MS) return;
    const sent = await sendSafely(d.alert, {
      key: `voice_choice_engine_failed_reminder:${userId}:${new Date(now).toISOString().slice(0, 10)}`,
      subject: `${label(reader)} engine decision still failing since ${utcText(state.failingSince)}`,
      body: `Daily reminder: the engine decision still throws (${cls}) for account ${userId}, since ${utcText(state.failingSince)}. ${reader === "opener" ? "Its calls get no pre-rendered opener (the model greets)" : "Its picker shows the account's engine"} until this is fixed.`,
      dedupMs: DAY_MS,
      severity: "warning",
    });
    if (sent) await writeSafely(d, userId, { ...state, lastAlertAt: now });
  } catch (e) {
    console.warn(`[voice-choice] failure alert failed (${errorClass(e)})`);
  }
}

/** A decision succeeded for `userId`. Sends ONE « OK again » when a failure was announced. Never throws. */
export async function onVoiceChoiceDecisionOk(
  args: { userId: string; reader: ServedVoiceReader },
  d: VoiceChoiceAlertDeps,
): Promise<void> {
  const { userId, reader } = args;
  try {
    const now = d.now();
    const checked = okCheckedAt.get(userId);
    if (checked !== undefined && now - checked < OK_RECHECK_MS) return;
    let state: VoiceChoiceFailState | null;
    try {
      state = await d.state.read(userId);
    } catch (e) {
      console.warn(`[voice-choice] alert state read failed (${errorClass(e)})`);
      okCheckedAt.set(userId, now);
      return;
    }
    if (!state) {
      okCheckedAt.set(userId, now);
      return;
    }
    const sent = await sendSafely(d.alert, {
      key: `voice_choice_engine_recovered:${userId}:${new Date(now).toISOString().slice(0, 13)}`,
      subject: `${label(reader)} engine decision OK again`,
      body: `The engine decision works again for account ${userId} (failing since ${utcText(state.failingSince)}, OK again at ${utcText(now)}).`,
      dedupMs: HOUR_MS,
      severity: "info",
    });
    // Not sent (quiet hours, no channel): the state stays, the next success retries.
    if (!sent) return;
    try {
      await d.state.clear(userId);
    } catch (e) {
      console.warn(`[voice-choice] alert state clear failed (${errorClass(e)})`);
    }
    okCheckedAt.set(userId, now);
  } catch (e) {
    console.warn(`[voice-choice] recovery alert failed (${errorClass(e)})`);
  }
}

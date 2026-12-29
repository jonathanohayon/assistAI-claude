// What an account of the call-centres app has left, as the app reads it. Pure.

const DAY_MS = 86_400_000;
/** Two servers' clocks may differ by this much: a new 7-day trial never reads 8. */
const CLOCK_MARGIN_MS = 60_000;

export type Limits = {
  /** The app also knows "active" and "expired": no account is either yet (./activation.ts). */
  activation: "trial";
  /** Whether a test of the agent in the browser connected. Nothing records it yet: false. */
  agentTestConnected: boolean;
  trial: {
    state: "active" | "ended_by_days" | "ended_by_minutes" | "none";
    /** null when state is "none". */
    endsAt: string | null;
    /** Days left, a part of one counted as one: 7 at the start, 1 in the last 24 hours, 0 once the date is past; null when state is "none". */
    daysLeft: number | null;
  };
  minutes: { includedSeconds: number; usedSeconds: number; leftSeconds: number };
  /** Both are about accounts that place real calls: false in a trial, where `activation` is the reason. */
  dialingOpen: boolean;
  hasCallerNumber: boolean;
};

/** The account's one trial, as stored; null = none was ever started. */
export type StoredTrial = { endsAt: Date; minutesIncluded: number } | null;

/**
 * A trial ends by its date or by its minutes, whichever comes first; once
 * both are over, the date is the one said (lib/campaigns/sales-trial-cap.ts).
 * Without a trial there are no minutes.
 */
export function limitsOf(trial: StoredTrial, storedSeconds: number, now: Date): Limits {
  const includedSeconds = Math.max(0, trial?.minutesIncluded ?? 0) * 60;
  const usedSeconds = Math.max(0, storedSeconds);
  const leftSeconds = Math.max(0, includedSeconds - usedSeconds);
  const msLeft = trial ? trial.endsAt.getTime() - now.getTime() : 0;
  return {
    activation: "trial",
    agentTestConnected: false,
    trial: trial
      ? {
          state: msLeft <= 0 ? "ended_by_days" : leftSeconds === 0 ? "ended_by_minutes" : "active",
          endsAt: trial.endsAt.toISOString(),
          daysLeft: msLeft <= 0 ? 0 : Math.max(1, Math.ceil((msLeft - CLOCK_MARGIN_MS) / DAY_MS)),
        }
      : { state: "none", endsAt: null, daysLeft: null },
    minutes: { includedSeconds, usedSeconds, leftSeconds },
    dialingOpen: false,
    hasCallerNumber: false,
  };
}

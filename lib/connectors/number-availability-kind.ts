// Can this agent get a number now, and if not, why: the closed list of reasons
// (zero-import, client-safe). Decided on the server by ./number-availability.ts
// with the claim's own rule; the page only words them.
export const NUMBER_UNAVAILABLE_REASONS = [
  /** This agent already has a number. */
  "has_number",
  /** The trial includes ONE number and it is used. */
  "trial_number_used",
  /** A paid extra agent with its number can't be ordered yet (not built, or orders closed). */
  "paid_extra_unavailable",
  /** Numbers are closed for this session (the switches, or no offer key). */
  "numbers_closed",
  /** The global purchase cap of the last 24 h is reached: later, maybe. */
  "daily_cap",
  /** The account's agent / number limit is reached. */
  "limit_reached",
  /** A purchase is already under way for this agent. */
  "claim_in_progress",
  /** The account is neither active nor in a running trial. */
  "account_inactive",
  /** The plan includes no connector number, the site gives none, or there is no such agent for this account. */
  "not_included",
] as const;
export type NumberUnavailableReason = (typeof NUMBER_UNAVAILABLE_REASONS)[number];
export type NumberAvailability = { ok: true } | { ok: false; reason: NumberUnavailableReason };

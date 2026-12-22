// Why an agent has (or cannot get) a number: the browser-safe kinds of
// lib/connectors/number-availability.ts (the server's one read).
export const NUMBER_UNAVAILABLE_REASONS = [
  "has_number",
  "trial_number_used",
  "paid_extra_unavailable",
  "numbers_closed",
  "daily_cap",
  "limit_reached",
  "claim_in_progress",
  "account_inactive",
  "not_included",
] as const;
export type NumberUnavailableReason = (typeof NUMBER_UNAVAILABLE_REASONS)[number];
export type NumberAvailability = { ok: true } | { ok: false; reason: NumberUnavailableReason };

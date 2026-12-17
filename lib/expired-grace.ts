// The EXPIRED-SUBSCRIPTION grace: the policy module (constants + one pure
// rule). PURE: no import, no clock of its own (`now` is always passed).
//
// The billing cron (app/api/cron/billing/route.ts, phase 2) turns an `active`
// account whose paid period ended (paid_until < now) into `expired`. From
// then on:
//   - for EXPIRED_GRACE_DAYS after paid_until, calls are still SERVED (the
//     owner sees a banner and can pay);
//   - from paid_until + EXPIRED_GRACE_DAYS on, the account is REFUSED like a
//     paused trial: every inbound call (phone / WhatsApp / web live test /
//     call-me) gets the 403 trial_exhausted (lib/agent/session-config/
//     trial-gate.ts), and nothing outbound is placed (campaign dispatch,
//     campaign test call, outbound agent live test: lib/expired-grace-gate.ts;
//     call-me: lib/call-me-gate.ts). The reception dashboard's full-screen
//     gate waits for the end of the grace too (lib/dashboard-gate.ts).
//   - an `expired` account with NO paid_until is refused at once: FAIL
//     CLOSED (there is no period end to count a grace from; the cron only
//     ever expires a row WITH paid_until, so this is a hand-edited row).
// Admins are exempt (never refused, no grace), as for the trial gate.
//
// The ONE rule for every reader: the call gates, the dispatcher and the
// owner banner (dashboard layout, vox billing) all read expiredGraceState.

export const EXPIRED_STATUS = "expired";

/** Days an expired PAID account keeps its calls after paid_until (VP decision). */
export const EXPIRED_GRACE_DAYS = 3;
export const EXPIRED_GRACE_MS = EXPIRED_GRACE_DAYS * 24 * 60 * 60 * 1000;

export type ExpiredGraceInput = {
  subscriptionStatus: string | null;
  paidUntil: Date | string | null;
  role?: string | null;
};

/**
 * - inGrace:     expired, and calls still served (now < graceEndsAt);
 * - graceEndsAt: paid_until + EXPIRED_GRACE_DAYS (null: not expired, an admin,
 *                or no paid_until);
 * - refused:     expired and calls refused now (now >= graceEndsAt, or no
 *                paid_until: fail closed).
 * Every other status, and an admin: all false / null (nothing changes).
 */
export type ExpiredGraceState = {
  inGrace: boolean;
  graceEndsAt: Date | null;
  refused: boolean;
};

const NOT_EXPIRED: ExpiredGraceState = Object.freeze({ inGrace: false, graceEndsAt: null, refused: false }) as ExpiredGraceState;

export function expiredGraceState(user: ExpiredGraceInput | null | undefined, now: Date): ExpiredGraceState {
  if (!user || user.role === "admin" || user.subscriptionStatus !== EXPIRED_STATUS) return { ...NOT_EXPIRED };
  const paidUntil = user.paidUntil == null ? null : new Date(user.paidUntil);
  if (!paidUntil || !Number.isFinite(paidUntil.getTime())) {
    // Fail closed: an expired account without a (valid) period end is refused.
    return { inGrace: false, graceEndsAt: null, refused: true };
  }
  const graceEndsAt = new Date(paidUntil.getTime() + EXPIRED_GRACE_MS);
  const refused = now.getTime() >= graceEndsAt.getTime();
  return { inGrace: !refused, graceEndsAt, refused };
}

/** The serializable form for a page payload (graceEndsAt as ISO). */
export type ExpiredGraceView = { inGrace: boolean; graceEndsAt: string | null; refused: boolean };

export function expiredGraceView(state: ExpiredGraceState): ExpiredGraceView {
  return { inGrace: state.inGrace, graceEndsAt: state.graceEndsAt ? state.graceEndsAt.toISOString() : null, refused: state.refused };
}

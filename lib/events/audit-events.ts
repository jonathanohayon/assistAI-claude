// AUDIT events: proof of what WE did (money taken or refused, phone numbers
// bought / released, the account's lifecycle, admin actions on an account).
// VP 17/12: this proof must SURVIVE the account's deletion. Import-free, pure.
//
// THE ONE LIST (never copied: the at-deletion scrub (lib/events/scrub.ts,
// lib/events/scrub-account.ts), the orphan scrub's JS decision and its SQL
// candidate filter (lib/events/orphan-scrub.ts, orphan-scrub-run.ts) all
// import it). Each name declares the EXACT metadata keys it keeps (a
// per-event keep spec, NOT a widening of the global SCRUB_KEEP_STRING_KEYS).
//
// The rule, for an audit name, in BOTH scrubs:
//   - message → the event's CODE (the name itself, auditMessage): a writer
//     already writes the code, so a current row is left byte-identical; an
//     older row loses its free text;
//   - metadata → only the spec's keys, each value kept only when it is a
//     null / boolean / finite number / SAFE string (AUDIT_SAFE_STRING: ids,
//     codes, ISO dates; no "@", "+", space or "/": no e-mail, phone, free
//     text), or an array of those (an unsafe item is dropped); objects go.
// Every other key goes, whatever an older version of the writer put there.
//
// THE WRITE CONTRACT (scripts/tests/audit-events.test.ts guards it by a
// static scan of every writer): message = the code; metadata = an inline
// object literal, keys within the spec, no spread, no personal value (no
// name, e-mail, phone, address, card, error text). Reviewed: no key of any
// spec matches lib/events/scrub.ts PERSONAL_KEY_RE (the test pins it).
//
// Kept apart from #818's ACCOUNTLESS_EVENTS (lib/event-classes.ts) on
// purpose: the TL reconciles the two lists once both land.

export type AuditSpec = { readonly reason: string; readonly keep: readonly string[] };

export const AUDIT_EVENTS = {
  // ── money ──────────────────────────────────────────────────────────────
  subscription_checkout_started: { reason: "a payment order opened at HYP: what was to be charged", keep: ["orderId", "plan", "period", "currency", "amount"] },
  subscription_paid: { reason: "money received: the HYP transaction, the amount and what it bought", keep: ["orderId", "plan", "period", "amount", "currency", "txnId", "lines"] },
  subscription_payment_failed: { reason: "a payment HYP declined (its CCode)", keep: ["orderId", "ccode"] },
  subscription_payment_rejected: { reason: "a payment we refused to activate (closed reason code): refund evidence", keep: ["orderId", "reason"] },
  subscription_payment_duplicate: { reason: "an HYP transaction replayed on another order, refused", keep: ["orderId", "txnId"] },
  renewal_reminder_sent: { reason: "the customer was told before the period ended (consumer notice)", keep: ["periodEnd"] },
  expired_number_warning_sent: { reason: "the customer was told their numbers will be released, and when (consumer notice)", keep: ["periodEnd", "releaseAt"] },
  // ── account lifecycle ──────────────────────────────────────────────────
  signup_verified: { reason: "account created and verified (e-mail sign-up): the trial starts", keep: [] },
  signup_google: { reason: "account created (Google sign-up): the trial starts", keep: ["plan"] },
  trial_reused: { reason: "account created with its trial already ended (one trial per e-mail)", keep: ["site"] },
  trial_paused: { reason: "trial ended (time or minutes): the account paused", keep: ["trialEndsAt", "cause", "previousTrialEndsAt", "trialSecondsUsed"] },
  trial_override_granted: { reason: "admin action: a fresh trial granted (the admin's id)", keep: ["by", "trialEndsAt"] },
  subscription_cancelled: { reason: "the customer stopped the renewal", keep: ["paidUntil"] },
  subscription_resumed: { reason: "the customer resumed the renewal", keep: [] },
  subscription_expired: { reason: "the paid period ended unrenewed", keep: ["paidUntil"] },
  subscription_downgrade_scheduled: { reason: "plan change scheduled by the customer", keep: ["from", "to", "period", "effectiveAt"] },
  subscription_downgrade_applied: { reason: "plan change applied by the billing cron", keep: ["from", "to", "period"] },
  subscription_schedule_cleared: { reason: "a scheduled plan change dropped (closed cause code)", keep: ["cause"] },
  admin_subscription_set: { reason: "admin action on an account's plan / access (on the admin's row: target id + changed field codes)", keep: ["targetUserId", "changed"] },
  internal_subscription_set: { reason: "ops action (INTERNAL_SECRET) on an account's status / plan / trial dates", keep: ["status", "plan", "clearTrialDates"] },
  self_account_deleted: { reason: "the account deletion record (by its owner)", keep: ["deletedUserId", "twilioReleased", "twilioFailed"] },
  tenant_deleted: { reason: "the account deletion record (by an admin, on the admin's row)", keep: ["deletedUserId", "twilioReleased", "twilioFailed"] },
  // ── phone numbers bought / released ───────────────────────────────────
  provision_success: { reason: "a number bought (legacy onboarding): its provider SID", keep: ["twilioSid", "countryCode", "trialStarted"] },
  twilio_number_released: { reason: "a legacy number released at the provider (SID)", keep: ["sid"] },
  twilio_number_release_failed: { reason: "a legacy number NOT released (SID): still billed until resolved", keep: ["sid"] },
  livekit_trunk_remove_failed: { reason: "a released legacy number left on the LiveKit trunk (SID)", keep: ["sid"] },
  trial_number_released: { reason: "a paused trial's legacy numbers released (counts)", keep: ["released", "failed"] },
  connector_number_claimed: { reason: "a connector number bought", keep: ["claimId", "connectorId", "provider", "accountId", "recheckMs"] },
  connector_number_purchase_failed: { reason: "a connector number purchase failed (no number kept)", keep: ["claimId", "connectorId", "provider", "released", "accountId"] },
  connector_number_rollback: { reason: "a connector number bought then released at once (rolled back)", keep: ["claimId", "connectorId", "provider", "released", "accountId"] },
  connector_number_released: { reason: "a connector number released", keep: ["claimId", "connectorId", "provider", "after", "accountId"] },
  connector_number_released_trial_end: { reason: "a connector number released at the trial's end", keep: ["claimId"] },
  connector_number_release_queued: { reason: "a connector number queued for release (trial end / deletion / 30 days after an unpaid subscription)", keep: ["claimId", "reason"] },
  connector_number_release_failed: { reason: "a connector number NOT released yet (retried by the cleanup)", keep: ["claimId", "connectorId", "accountId", "outcome"] },
  connector_deleted: { reason: "a connector removed and what happened to its number", keep: ["connectorId", "claimId", "release"] },
} as const satisfies Record<string, AuditSpec>;

export type AuditEventName = keyof typeof AUDIT_EVENTS;

/** Every audit name (the SQL lists are built from it). */
export const AUDIT_EVENT_NAMES: readonly AuditEventName[] = Object.keys(AUDIT_EVENTS) as AuditEventName[];

export function isAuditEvent(name: string): name is AuditEventName {
  return Object.prototype.hasOwnProperty.call(AUDIT_EVENTS, name);
}

/** The message an audit row carries: its code (the name). */
export function auditMessage(name: AuditEventName): string {
  return name;
}

/**
 * A string an audit row may keep: ids (uuid, provider SID, HYP Id), closed
 * codes, ISO dates. No "@" (e-mail), "+" or space (phone, free text), "/".
 */
export const AUDIT_SAFE_STRING = /^[A-Za-z0-9_.:=-]{1,80}$/;
/** The same pattern, as a jsonpath like_regex literal (orphan-scrub's SQL filter). */
export const AUDIT_SAFE_STRING_SOURCE = "^[A-Za-z0-9_.:=-]{1,80}$";

/** A provider / closed value made safe for an audit row: the value when AUDIT_SAFE_STRING, else null. */
export function auditCode(v: unknown): string | null {
  return typeof v === "string" && AUDIT_SAFE_STRING.test(v) ? v : null;
}

type Prim = null | boolean | number | string;
type AuditJson = Prim | Prim[];

function keepValue(v: unknown): AuditJson | undefined {
  if (v === null || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string") return AUDIT_SAFE_STRING.test(v) ? v : undefined;
  if (Array.isArray(v)) {
    return v.filter(
      (x): x is Prim =>
        x === null || typeof x === "boolean" || (typeof x === "number" && Number.isFinite(x)) || (typeof x === "string" && AUDIT_SAFE_STRING.test(x)),
    );
  }
  return undefined;
}

/** An audit row reduced to its spec: the code as message, the spec's keys only (see the rule above). */
export function scrubAuditEvent(name: AuditEventName, metadata: unknown): { message: string; metadata: Record<string, AuditJson> } {
  const out: Record<string, AuditJson> = {};
  const meta = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : {};
  for (const k of AUDIT_EVENTS[name].keep as readonly string[]) {
    if (!Object.prototype.hasOwnProperty.call(meta, k)) continue;
    const v = keepValue(meta[k]);
    if (v !== undefined) out[k] = v;
  }
  return { message: auditMessage(name), metadata: out };
}

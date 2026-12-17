// A failed transactional e-mail send (lib/email.ts, Resend), classified into
// a CLOSED `outcome` safe to store in an event. Pure: no I/O (its one
// import, lib/connectors/release-failure.ts, is import-free).
//
//   rejected        the supplier refused the message itself (validation,
//                   a bad address / sender / attachment / parameter)
//   rate_limited    rate limit or a daily / monthly quota
//   permission      a missing / invalid / restricted API key, no access
//   not_configured  our own refusal: no sender configured for the site
//   network         a thrown error with a socket code / abort / timeout
//   provider_error  everything else (incl. Resend's "application_error",
//                   which is also what it returns when its fetch fails)
//
// Read ONLY from structure, never from the free text after it:
//   - a SendResult error string "<name>: <message>" (lib/email.ts builds it
//     from Resend's { name, message }): the <name> token, looked up in a
//     fixed table (Resend's RESEND_ERROR_CODE_KEY list);
//   - a thrown error: lib/connectors/release-failure.ts rules (status,
//     socket code, error name).
// lib/email.ts's SendResult carries no HTTP status, so the class comes from
// Resend's error NAME (which Resend derives from the status).

import { classifyReleaseFailure } from "@/lib/connectors/release-failure";

export const EMAIL_FAILURES = ["rejected", "rate_limited", "permission", "not_configured", "network", "provider_error"] as const;
export type EmailFailure = (typeof EMAIL_FAILURES)[number];

const BY_NAME: Record<string, EmailFailure> = {
  validation_error: "rejected",
  missing_required_field: "rejected",
  invalid_attachment: "rejected",
  invalid_from_address: "rejected",
  invalid_parameter: "rejected",
  invalid_region: "rejected",
  invalid_idempotency_key: "rejected",
  invalid_idempotent_request: "rejected",
  method_not_allowed: "rejected",
  not_found: "rejected",
  security_error: "rejected",
  rate_limit_exceeded: "rate_limited",
  daily_quota_exceeded: "rate_limited",
  monthly_quota_exceeded: "rate_limited",
  concurrent_idempotent_requests: "rate_limited",
  missing_api_key: "permission",
  invalid_api_key: "permission",
  restricted_api_key: "permission",
  invalid_access: "permission",
  site_sender_not_configured: "not_configured",
  sender_not_configured: "not_configured",
};

export function classifyEmailFailure(err: unknown): EmailFailure {
  if (typeof err === "string") {
    const m = /^\s*([a-z_]{1,64})(?::|\s*$)/.exec(err);
    return (m && Object.prototype.hasOwnProperty.call(BY_NAME, m[1]) ? BY_NAME[m[1]] : undefined) ?? "provider_error";
  }
  if (err && typeof err === "object") {
    const outcome = classifyReleaseFailure(err);
    if (outcome === "network" || outcome === "rate_limited" || outcome === "permission") return outcome;
  }
  return "provider_error";
}

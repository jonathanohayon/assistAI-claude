// The message + metadata of the events (and the calls.whatsapp_error value)
// written when a supplier call fails: Twilio / LiveKit (numbers), Resend
// (e-mail), OpenAI (call summary). Each carries a CLOSED `outcome` and a
// fixed message; the supplier's error text is stored NOWHERE (it can quote a
// phone number, an address, a URL or the supplier's name). Pure: no I/O.
//
// The writers spread these into logEvent (lib/logger.ts, which also masks
// phone numbers / e-mails through lib/event-pii.ts eventForStorage).
// Behavioural test: scripts/tests/provider-text-codes.test.ts.

import { classifyReleaseFailure, type ReleaseFailureOutcome } from "@/lib/connectors/release-failure";
import { classifyEmailFailure } from "@/lib/email-failure";

export type FailureEvent = { message: string; metadata: Record<string, unknown> };

/** lib/connectors/numbers.ts proposeNumbers: the provider search threw. */
export function connectorNumberSearchFailedEvent(input: { country: string; provider: string }, error: unknown): FailureEvent {
  return {
    message: "Recherche de numéro échouée",
    metadata: { country: input.country, provider: input.provider, outcome: classifyReleaseFailure(error) },
  };
}

/**
 * lib/connectors/numbers.ts: the purchase got no answer (PurchaseUnknownError).
 * The event name IS the class (timeout / dropped connection / 5xx): the
 * provider result carries only text, so nothing of it is kept.
 */
export function connectorNumberPurchaseUnknownEvent(input: { claimId: string; connectorId: string; provider: string }): FailureEvent {
  return {
    message: "Achat du numéro sans réponse : vérification chez l'opérateur par le nettoyage",
    metadata: { claimId: input.claimId, connectorId: input.connectorId, provider: input.provider },
  };
}

/** lib/connectors/numbers.ts reconcileUnknownClaim: the provider lookup threw. */
export function connectorNumberLookupFailedEvent(input: { claimId: string; owner: Record<string, unknown> }, error: unknown): FailureEvent {
  return {
    message: "Vérification d'un achat sans réponse échouée (réessai)",
    metadata: { claimId: input.claimId, ...input.owner, outcome: classifyReleaseFailure(error) },
  };
}

/** app/api/cron/trial-cleanup: the trial warning e-mail was refused (SendResult.error). */
export function trialWarningFailedEvent(userId: string, sendError: string | undefined): FailureEvent {
  const outcome = classifyEmailFailure(sendError);
  return { message: `Échec envoi warning trial à ${userId} (${outcome})`, metadata: { outcome } };
}

/** app/api/cron/trial-cleanup: releasing a trial's numbers threw. */
export function trialNumberReleaseFailedEvent(userId: string, error: unknown): FailureEvent {
  const outcome = classifyReleaseFailure(error);
  return { message: `Libération numéro ${userId} échouée (${outcome})`, metadata: { outcome } };
}

/** app/api/onboarding/provision: the welcome e-mail was refused (SendResult.error). */
export function welcomeEmailFailedEvent(userId: string, sendError: string | undefined): FailureEvent {
  const outcome = classifyEmailFailure(sendError);
  return { message: `Envoi welcome email à ${userId} échoué (${outcome})`, metadata: { outcome } };
}

/** app/api/onboarding/provision: building / sending the welcome e-mail threw. */
export function welcomeEmailCrashedEvent(error: unknown): FailureEvent {
  const outcome = classifyEmailFailure(error);
  return { message: `Welcome email crashed (${outcome})`, metadata: { outcome } };
}

/** app/api/calls/end: the call summary (OpenAI) threw. */
export function summaryFailedOutcome(error: unknown): ReleaseFailureOutcome {
  return classifyReleaseFailure(error);
}

/** app/api/calls/end summary_failed: the event (call id + the closed outcome). */
export function summaryFailedEvent(callId: string, error: unknown): FailureEvent {
  return { message: "Résumé échoué", metadata: { callId, outcome: summaryFailedOutcome(error) } };
}

/**
 * The calls.whatsapp_error value after a failed summary: "summary: <outcome>",
 * then the WhatsApp codes already collected ("client: <code> | owner: <code>").
 * Also the `error` of calls/end's answer to the worker.
 */
export function summaryFailedWhatsappError(error: unknown, waError: string | null): string {
  const s = `summary: ${summaryFailedOutcome(error)}`;
  return waError ? `${s} | ${waError}` : s;
}

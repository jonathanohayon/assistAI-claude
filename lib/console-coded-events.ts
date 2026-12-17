// The coded WhatsApp / reminder events, OWNER view: the stored message is the
// event's code and `failure` a closed code (lib/whatsapp.ts WhatsAppFailure),
// so the owner's line is REBUILT from the catalogue in the viewer's language
// (messages/*.json ConsoleEvents, lib/console-theirs-events.ts ConsoleText):
// one sentence per event, with « : <reason> » when the failure is a known code,
// and without a reason otherwise. Metadata: the owner allow-list
// (lib/event-owner-metadata.ts: `failure` only). Admins keep the raw row.
// Unit-tested in scripts/tests/event-owner-metadata.test.ts.

import { consoleTextFr, type ConsoleEventKey, type ConsoleText } from "@/lib/console-theirs-events";
import { OWNER_WHATSAPP_FAILURES, ownerEventMetadata, type OwnerWhatsAppFailure } from "@/lib/event-owner-metadata";

export const CODED_EVENTS = [
  "appointment_reminder_sent",
  "appointment_reminder_failed",
  "whatsapp_failed_owner",
  "notify_failed",
  "whatsapp_failed_client",
  "owner_digest_failed",
  "whatsapp_undelivered_owner",
  "whatsapp_undelivered_client",
] as const satisfies readonly ConsoleEventKey[];
export type CodedEvent = (typeof CODED_EVENTS)[number];

/** failure code → its catalogue key (closed map). */
export const FAILURE_KEYS: Readonly<Record<OwnerWhatsAppFailure, ConsoleEventKey>> = {
  invalid_number: "failure_invalid_number",
  not_on_whatsapp: "failure_not_on_whatsapp",
  outside_window: "failure_outside_window",
  template_rejected: "failure_template_rejected",
  rate_limited: "failure_rate_limited",
  provider_error: "failure_provider_error",
};

export const isCodedEvent = (event: string): event is CodedEvent => (CODED_EVENTS as readonly string[]).includes(event);

/** The owner's sentence for a coded event and a failure (unknown / absent → no reason). */
export function codedSentence(event: CodedEvent, failure: unknown, text: ConsoleText = consoleTextFr): string {
  const known = typeof failure === "string" && (OWNER_WHATSAPP_FAILURES as readonly string[]).includes(failure);
  const reason = known ? text("reason_suffix", { reason: text(FAILURE_KEYS[failure as OwnerWhatsAppFailure]) }) : "";
  return text(event, { reason });
}

/** The owner's view of a coded event row, or null when the row is not one. */
export function codedView(r: { event: string; metadata: unknown }, text: ConsoleText = consoleTextFr): { message: string; metadata: Record<string, unknown> } | null {
  if (!isCodedEvent(r.event)) return null;
  const metadata = ownerEventMetadata(r.event, r.metadata);
  return { message: codedSentence(r.event, metadata.failure, text), metadata };
}

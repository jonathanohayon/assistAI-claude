// The delayed delivery check of a sent WhatsApp (moved out of
// app/api/calls/end/route.ts so it is driven by tests). Twilio answers 201
// ("accepted") and may later block the message (24 h window, sender not
// approved…) with status undelivered / failed: this reads the status a few
// seconds after the send and logs whatsapp_undelivered_<recipient> (an
// OWNER-VISIBLE event). Best-effort, never throws.
//
// The event stores a CLOSED code (`failure`, from Twilio's numeric
// error_code: lib/whatsapp.ts whatsAppDeliveryFailure), the status and that
// numeric code; never Twilio's error_message text.

import { familyEvent } from "@/lib/event-classes";
import { phoneFields } from "@/lib/event-pii";
import type { LogEvent } from "@/lib/logger";
import { checkTwilioMessageStatus, whatsAppDeliveryFailure } from "@/lib/whatsapp";

export const DELIVERY_CHECK_DELAY_MS = 8000;
const DELIVERED_STATUSES = ["queued", "sent", "delivered", "read", "accepted"];

export interface DeliveryCheckDeps {
  sleep: (ms: number) => Promise<void>;
  check: typeof checkTwilioMessageStatus;
  log: (e: LogEvent) => Promise<unknown>;
}

export async function verifyWhatsAppDelivery(
  input: {
    sid: string;
    recipient: "owner" | "client";
    /** null = not logged (the client's number never goes into events). */
    to: string | null;
    userId: string;
    callId: string;
  },
  deps: DeliveryCheckDeps,
): Promise<void> {
  const { sid, recipient, to, userId, callId } = input;
  await deps.sleep(DELIVERY_CHECK_DELAY_MS);
  const status = await deps.check(sid);
  if (!status) return;
  if (DELIVERED_STATUSES.includes(status.status)) return;
  await deps.log({
    source: "whatsapp",
    event: familyEvent("whatsapp_undelivered", recipient),
    // The event code: the console renders its own sentence from `failure`.
    message: familyEvent("whatsapp_undelivered", recipient),
    level: "error",
    userId,
    metadata: {
      callId,
      sid,
      ...phoneFields("to", to),
      status: status.status,
      errorCode: status.errorCode,
      failure: whatsAppDeliveryFailure(status.errorCode),
    },
  });
}

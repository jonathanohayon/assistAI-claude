// Counts the accounts created with Google whose callers no longer hear the
// account's name (lib/spoken-company-name.ts, case 3): ONE admin-only event
// per account (lib/once-per-account-event.ts), written from the call payload
// only (LIVE_INBOUND_EFFECTS), and only when the greeting really changes.
// No name, no e-mail, no metadata.

import { logEvent } from "@/lib/logger";
import { eventWritten, oncePerAccount } from "@/lib/once-per-account-event";

export const GOOGLE_NAME_EVENT = "google_name_not_said";

export const noteGoogleNameNotSaid = oncePerAccount({
  label: "google-name",
  alreadyWritten: (userId) => eventWritten(userId, GOOGLE_NAME_EVENT),
  write: (userId) =>
    logEvent({
      source: "tenant",
      event: "google_name_not_said",
      message: "Greeting said without the Google account's name",
      userId,
    }),
});

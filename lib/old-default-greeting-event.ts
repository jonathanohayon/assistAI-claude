// Counts the accounts whose stored greeting is one of our old defaults
// (lib/old-default-greetings.ts, treated as « Automatique »): ONE admin-only
// event per account (lib/once-per-account-event.ts), written from the call
// payload only (LIVE_INBOUND_EFFECTS), never from the dry run, the settings or
// the recording. No text, no name, nor which default it was.

import { logEvent } from "@/lib/logger";
import { eventWritten, oncePerAccount } from "@/lib/once-per-account-event";

export const OLD_DEFAULT_GREETING_EVENT = "old_default_greeting_replaced";

export interface OldDefaultGreetingDeps {
  alreadyWritten: (userId: string) => Promise<boolean>;
  logEvent: typeof logEvent;
}

const LIVE: OldDefaultGreetingDeps = {
  alreadyWritten: (userId) => eventWritten(userId, OLD_DEFAULT_GREETING_EVENT),
  logEvent,
};

export function oldDefaultGreetingNoter(deps: OldDefaultGreetingDeps = LIVE): (userId: string) => Promise<void> {
  return oncePerAccount({
    label: "old-default-greeting",
    alreadyWritten: deps.alreadyWritten,
    write: (userId) =>
      deps.logEvent({
        source: "tenant",
        event: "old_default_greeting_replaced",
        message: "Old default greeting treated as automatic",
        userId,
      }),
  });
}

export const noteOldDefaultGreeting = oldDefaultGreetingNoter();

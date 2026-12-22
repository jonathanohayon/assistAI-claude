// Counts the accounts whose callers hear Israel's date and time because the
// account has no zone stored (lib/account-timezone.ts): ONE admin-only event
// per account (lib/once-per-account-event.ts), at a real phone call only
// (LIVE_INBOUND_EFFECTS). Its only metadata is the site.

import { logEvent } from "@/lib/logger";
import { eventWritten, oncePerAccount } from "@/lib/once-per-account-event";

export const NO_TIME_ZONE_EVENT = "call_without_time_zone";

const noterFor = (site: "vox" | "reception") =>
  oncePerAccount({
    label: "no-time-zone",
    alreadyWritten: (userId) => eventWritten(userId, NO_TIME_ZONE_EVENT),
    write: (userId) =>
      logEvent({
        source: "tenant",
        event: "call_without_time_zone",
        message: "Call served with no time zone stored: Israel's was used",
        userId,
        metadata: { site },
      }),
  });

const NOTERS = { vox: noterFor("vox"), reception: noterFor("reception") };

/** An account with no site is a reception one. */
export const noteCallWithoutTimeZone = (userId: string, site: string | null): Promise<void> =>
  NOTERS[site === "vox" ? "vox" : "reception"](userId);

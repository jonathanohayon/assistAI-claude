// The company's name said to callers: ONE rule for the live greeting, the
// recorded one, the settings preview and the account contract. Server only.
//   1. the company sheet's name (lib/business.ts companyName);
//   2. else the account's name (users.display_name), as the welcome step saved it;
//   3. except on an account created with Google: sign-up stored the PERSON's
//      name there, and nothing records a later change → no name.
// The only mark of a Google sign-up is its audit event `signup_google`
// (lib/auth/google-sign-in.ts). Only an event actually FOUND silences the
// name: none, a failed read or a slow one → the name is said, as before.

import { and, eq } from "drizzle-orm";

import { companyName } from "@/lib/business";
import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";

/** The longest a call's start can wait for the read (it runs beside the call's other lookups). */
export const GOOGLE_SIGNUP_READ_MS = 300;

export interface SpokenCompanyName {
  /** '' = the greeting without a name. */
  name: string;
  /** Case 3: the account's name, not said ('' otherwise). Never logged. */
  withheld: string;
}

export interface GoogleSignupDeps {
  /** Was a signup_google event found? */
  read: (userId: string) => Promise<boolean>;
  timeoutMs: number;
}

const LIVE: GoogleSignupDeps = {
  // Index events_user_event_created_idx (user_id, event, created_at).
  read: async (userId) => {
    const rows = await db
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.userId, userId), eq(events.event, "signup_google")))
      .limit(1);
    return rows.length > 0;
  },
  timeoutMs: GOOGLE_SIGNUP_READ_MS,
};

/**
 * `google`: accounts whose event was found (a sign-up never changes: no more
 * read for them), also by a read that ended after its limit. `reading`: one
 * read at a time per account. Never rejects.
 */
export function spokenCompanyNameReader(deps: GoogleSignupDeps = LIVE) {
  const google = new Set<string>();
  const reading = new Map<string, Promise<boolean>>();

  const signedUpWithGoogle = async (userId: string): Promise<boolean> => {
    if (google.has(userId)) return true;
    let read = reading.get(userId);
    if (!read) {
      read = (async () => {
        try {
          const found = await deps.read(userId);
          if (found) google.add(userId);
          return found;
        } catch (e) {
          console.error("[spoken-name] sign-up not read:", (e as Error)?.name ?? "error");
          return false;
        } finally {
          reading.delete(userId);
        }
      })();
      reading.set(userId, read);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), deps.timeoutMs);
    });
    try {
      return await Promise.race([read, limit]);
    } finally {
      clearTimeout(timer);
    }
  };

  return async (account: { id: string; displayName: string | null }, business: unknown): Promise<SpokenCompanyName> => {
    const inSheet = companyName(business);
    if (inSheet) return { name: inSheet, withheld: "" };
    const own = (account.displayName ?? "").replace(/\s+/g, " ").trim();
    if (!own) return { name: "", withheld: "" };
    return (await signedUpWithGoogle(account.id)) ? { name: "", withheld: own } : { name: own, withheld: "" };
  };
}

export const spokenCompanyName = spokenCompanyNameReader();

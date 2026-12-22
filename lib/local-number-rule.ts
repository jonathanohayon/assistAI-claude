// How a client number written the local way ("0…", no country code) is read.
// The call worker writes an Israeli caller as "05…", so on an Israeli account
// "0…" is Israeli. On any other account it could be from any country: we never
// guess one, or a stranger in Israel gets another client's reminder.

import { canonicalTimeZone } from "@/lib/account-timezone";
import { JERUSALEM_TZ } from "@/lib/tz";

export type LocalNumberRule =
  /** "0…" → +972…. */
  | "israeli"
  /** "0…" can't be read: no number. */
  | "unknown";

/**
 * Israeli = the account's zone is Israel's (accountTimeZone: also when none is
 * set) AND none of its own numbers is from another country. +1 doesn't count:
 * Israeli accounts have one too.
 */
export function localNumberRule(timeZone: string, ownNumbers: readonly string[]): LocalNumberRule {
  if (canonicalTimeZone(timeZone) !== JERUSALEM_TZ) return "unknown";
  // phone_numbers.phone_number is E.164; its country_code is empty on a number an admin attached.
  // A WhatsApp one is stored with a "whatsapp:" prefix (lib/tenant.ts).
  const abroad = ownNumbers.some((n) => /^\+(?!972|1)\d/.test(n.replace(/^\s*whatsapp:/i, "").replace(/[\s()\-.]/g, "").replace(/^00/, "+")));
  return abroad ? "unknown" : "israeli";
}

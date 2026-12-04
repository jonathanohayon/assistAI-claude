// ADMIN_PHONE_NUMBERS: the platform admins' phone numbers, a comma list of
// E.164 numbers (e.g. "+15550000001,+15550000002"). The ONE reader of that
// variable. Used by the inbound payload's `callerIsAccountStaff`
// (lib/caller-staff.ts): an admin calling any account's number hears the
// OWNER variant of the provider-refusal message (worker A2b).
//
// Each entry is normalised with the repo's strict normaliser
// (lib/phone-utils.ts normalizePhoneStrict). An entry that is not a valid
// E.164 number is IGNORED, with ONE console error per distinct value of the
// variable (the count only: a number never reaches the log). Unset / empty
// → no admin number.

import { normalizePhoneStrict } from "@/lib/phone-utils";

export interface AdminPhoneNumbers {
  numbers: ReadonlySet<string>;
  invalid: number;
}

/** Pure parse: the valid normalised numbers + how many entries were ignored. */
export function parseAdminPhoneNumbers(raw: string | undefined | null): AdminPhoneNumbers {
  const numbers = new Set<string>();
  let invalid = 0;
  for (const entry of (raw ?? "").split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const e164 = normalizePhoneStrict(trimmed);
    if (e164) numbers.add(e164);
    else invalid++;
  }
  return { numbers, invalid };
}

let reported: string | null = null;

/** The admin numbers from the env; logs the ignored entries once per distinct value. */
export function adminPhoneNumbers(
  env: Record<string, string | undefined> = process.env,
  logError: (line: string) => void = (line) => console.error(line),
): ReadonlySet<string> {
  const raw = env.ADMIN_PHONE_NUMBERS ?? "";
  const parsed = parseAdminPhoneNumbers(raw);
  if (parsed.invalid > 0 && reported !== raw) {
    reported = raw;
    logError(`[admin-phone-numbers] ADMIN_PHONE_NUMBERS: ${parsed.invalid} invalid entr${parsed.invalid === 1 ? "y" : "ies"} ignored (expected a comma list of E.164 numbers)`);
  }
  return parsed.numbers;
}

/** Tests only: forget which value was already reported. */
export function resetAdminPhoneNumbersReport(): void {
  reported = null;
}

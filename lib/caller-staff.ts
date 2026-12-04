// `callerIsAccountStaff`, served on the INBOUND session payload only (phone,
// web LiveTest, call_me: lib/agent/session-config/inbound.ts). True when the
// caller's number is the account owner's (agent_configs.owner_whatsapp) or a
// platform admin's (ADMIN_PHONE_NUMBERS, lib/admin-phone-numbers.ts), both
// compared as normalised E.164. The worker (A2b) reads it to play the OWNER
// variant of the provider-refusal message ("the provider refused: check the
// credits and the key") instead of the neutral one.
//
// Always served as a boolean on inbound payloads. No caller number (web
// LiveTest, call_me), an unparsable one, or ANY error → false.

import { adminPhoneNumbers } from "@/lib/admin-phone-numbers";
import { normalizePhoneStrict } from "@/lib/phone-utils";

/** The caller as E.164, or null. Accepts the `whatsapp:` prefix the WhatsApp bridge may carry. */
function e164(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/^whatsapp:/i, "");
  return s ? normalizePhoneStrict(s) : null;
}

export interface CallerStaffInput {
  caller: string | null | undefined;
  ownerWhatsapp: string | null | undefined;
  env?: Record<string, string | undefined>;
}

export function callerIsAccountStaff(input: CallerStaffInput): boolean {
  const caller = e164(input.caller);
  if (!caller) return false;
  if (e164(input.ownerWhatsapp) === caller) return true;
  return adminPhoneNumbers(input.env ?? process.env).has(caller);
}

/** Fail-open wrapper for the call path: any error → false, never a throw. */
export function callerIsAccountStaffSafely(
  input: CallerStaffInput,
  decide: (input: CallerStaffInput) => boolean = callerIsAccountStaff,
): boolean {
  try {
    return decide(input) === true;
  } catch {
    return false;
  }
}

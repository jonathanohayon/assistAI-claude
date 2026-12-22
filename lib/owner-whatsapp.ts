// The owner's WhatsApp number (agent_configs.owner_whatsapp): what a save
// accepts, and whether the stored one can receive messages. PURE.

import type { LocalNumberRule } from "@/lib/local-number-rule";
import { normalizePhoneStrict } from "@/lib/phone-utils";

export type OwnerWhatsappParse = { ok: true; value: string } | { ok: false; error: "invalid_owner_whatsapp" };

const REFUSED = { ok: false, error: "invalid_owner_whatsapp" } as const;

/** The 0 of the local form, kept after the country code: no such number. */
const ZERO_AFTER_CODE = /^\+(?:972|33)0/;
const ISRAELI_LOCAL = /^0[1-9]\d{7,8}$/;

/** A full international number in E.164, or null. */
function international(raw: string): string | null {
  if (/\(\s*0\s*\)/.test(raw)) return null; // "+33 (0)6…": dropping the brackets alone would store another number
  const e164 = normalizePhoneStrict(raw.replace(/^whatsapp:/i, ""));
  return e164 && !ZERO_AFTER_CODE.test(e164) ? e164 : null;
}

/**
 * A number to save. "" clears it. The stored value sent back unchanged is
 * kept as it is: the form sends it on every save. "0…" is completed on an
 * Israeli account only (lib/local-number-rule.ts); the rule is read only then,
 * and a rule that can't be read completes nothing.
 */
export async function parseOwnerWhatsapp(
  raw: unknown,
  stored: string,
  rule: () => Promise<LocalNumberRule>,
): Promise<OwnerWhatsappParse> {
  if (typeof raw !== "string") return REFUSED;
  if (raw === stored) return { ok: true, value: stored };
  // Marks an app leaves around a copied number.
  const typed = raw.replace(/[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, "").trim();
  if (typed === "") return { ok: true, value: "" };
  const full = international(typed);
  if (full) return { ok: true, value: full };
  const local = typed.replace(/[\s\-.()/]/g, "");
  if (!ISRAELI_LOCAL.test(local)) return REFUSED;
  const israeli = (await rule().catch(() => "unknown" as const)) === "israeli";
  return israeli ? { ok: true, value: `+972${local.slice(1)}` } : REFUSED;
}

/** Is a number stored that can't receive messages? Nothing stored = false. */
export function ownerWhatsappInvalid(stored: string | null | undefined): boolean {
  const s = (stored ?? "").trim();
  return s !== "" && international(s) === null;
}

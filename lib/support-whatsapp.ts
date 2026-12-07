// SERVER ONLY. The support WhatsApp number, from the SUPPORT_WHATSAPP env
// (server-side, read per request). The number never lives in the repo: each
// server page/layout reads it here and passes it DOWN as a prop to whatever
// renders the link (components/marketing/SupportFab.tsx builds the href from
// that prop). No client module reads the env for it
// (scripts/tests/support-whatsapp.test.ts).
//
// Unset, empty or invalid → null: the support link is ABSENT, never a link to
// nowhere. Invalid also logs ONE warning per distinct value, masked (first two
// digits and the length), never the number. No DB or logger import, so any
// server file can use it.

/** E.164 without the "+": 7 to 15 digits, no leading zero. */
export const SUPPORT_WHATSAPP_RE = /^[1-9]\d{6,14}$/;

const warned = new Set<string>();

/** A value for a log line: its first two characters and its length; never the value itself. */
export function maskSupportWhatsapp(v: string): string {
  return `${v.slice(0, 2)}… (${v.length} chars)`;
}

/**
 * The support WhatsApp number (digits only, E.164 without "+"), or null when
 * unset, empty or invalid. Reads SUPPORT_WHATSAPP; when that is absent,
 * NEXT_PUBLIC_SUPPORT_WHATSAPP as a read-only alias.
 */
export function supportWhatsapp(env: Record<string, string | undefined> = process.env): string | null {
  // TODO(next release): remove the NEXT_PUBLIC_SUPPORT_WHATSAPP alias (kept one release, read here on the server only).
  // A blank SUPPORT_WHATSAPP counts as absent.
  const primary = (env.SUPPORT_WHATSAPP ?? "").trim();
  const v = primary !== "" ? primary : (env.NEXT_PUBLIC_SUPPORT_WHATSAPP ?? "").trim();
  if (v === "") return null;
  const digits = v.startsWith("+") ? v.slice(1) : v;
  if (SUPPORT_WHATSAPP_RE.test(digits)) return digits;
  if (!warned.has(v)) {
    warned.add(v);
    console.warn(`[support] SUPPORT_WHATSAPP=${maskSupportWhatsapp(v)} is not an E.164 number: the support WhatsApp link is hidden`);
  }
  return null;
}

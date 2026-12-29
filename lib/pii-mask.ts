// Client-safe half of lib/event-pii.ts: the masks only (no hashing, no I/O),
// so the browser can apply the storage rules to events stored before them.
// lib/event-pii.ts re-exports everything here; change the rules in one place.

/** Metadata paths whose value is the tenant's own line, kept in clear. */
export const KEPT_KEY_PATHS: readonly string[] = ["toNumber", "tenantLine", "origin.calledNumber"];

/** Email addresses anywhere in a string. */
export const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** International phone numbers (E.164, optionally spaced/dashed, optional whatsapp: prefix). */
const INTERNATIONAL_PHONE = String.raw`(?:whatsapp:)?\+[1-9](?:[\s().-]?\d){6,14}`;
/**
 * Israeli numbers in LOCAL form (W2): what the worker's toIsraeliLocal
 * (worker src/phone.ts: "+972…" → "0…") writes into events, e.g.
 * chatctx_snapshot's metadata.fromNumber and its perCallContext. With or
 * without separators (space, dot, dash; the prefix may sit in parentheses):
 *   mobile / VoIP   05x / 07x + 7 digits   050-123-4567, 0501234567, 077 123 4567
 *   landline        02/03/04/08/09 + 7     02-123-4567, 02-1234567, 031234567
 *   toll-free       01700 / 01800 + 6      01800123456 (the worker's form of +9721800…)
 * Bounded so a date, a time, a price or an id is not a number: no word
 * character or "+" right before or after, and no digit + "." / "," / ":" /
 * "/" / "-" glued on either side (09.12.2026, 10:30, 1,050.00, uuids).
 */
const LOCAL_IL_PHONE = String.raw`(?<![\w+]|\d[.,:/-])(?:\(?0(?:5\d|7\d|[2-489])\)?[\s.-]?\d{3}[\s.-]?\d{4}|\(?01[78]00\)?[\s.-]?\d{3}[\s.-]?\d{3})(?![\w]|[.,:/-]\d)`;
/** Phone numbers: international (E.164) or Israeli local. One group, so `^${PHONE_RE.source}$` anchors both. */
export const PHONE_RE = new RegExp(`(?:${INTERNATIONAL_PHONE}|${LOCAL_IL_PHONE})`, "g");

const digits = (v: string) => v.replace(/\D/g, "");

/** Last 4 digits of a phone number ("" when it has fewer than 4). */
export function last4(phone: string): string {
  const d = digits(phone);
  return d.length >= 4 ? d.slice(-4) : "";
}

/** Free text with every email address and phone number masked. */
export function maskPii(text: string): string {
  return text
    .replace(EMAIL_RE, "[email]")
    .replace(PHONE_RE, (m) => (last4(m) ? `…${last4(m)}` : "[phone]"));
}

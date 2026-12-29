// Client-safe half of lib/event-pii.ts: the masks only (no hashing, no I/O),
// so the browser can apply the storage rules to events stored before them.
// lib/event-pii.ts re-exports everything here; change the rules in one place.

/** Metadata paths whose value is the tenant's own line, kept in clear. */
export const KEPT_KEY_PATHS: readonly string[] = ["toNumber", "tenantLine", "origin.calledNumber"];

/**
 * What ends an address inside a text: a space or an invisible mark, a quote, a
 * bracket, or a sign that only sits between words. Everything else belongs to
 * it: accents, any alphabet, an apostrophe, a domain without a dot.
 */
const ADDRESS_END = String.raw`\s\0-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060-\u2069"\x60\u00ab\u00bb\u201c-\u201f<>()\[\]{},;:|\\/=?&@\u2026`;
const ADDRESS_CHAR = `[^${ADDRESS_END}]`;
/**
 * Email addresses anywhere in a string: everything around an "@", up to the
 * next ADDRESS_END on each side. The mark that closes the sentence (. ! ') and
 * an opening ' stay outside. Not an address: an "@" with nothing glued on one
 * side ("@name", "5 @ 3") and a version ("pkg@1.2.3").
 * A match starts only where a run starts, so a very long line is read once.
 */
export const EMAIL_RE = new RegExp(
  `(?:(?<!${ADDRESS_CHAR})(?!')|(?<=(?<!${ADDRESS_CHAR})'))${ADDRESS_CHAR}+@(?!\\d+\\.\\d+\\.\\d+(?!\\.*[^${ADDRESS_END}.]))${ADDRESS_CHAR}*[^${ADDRESS_END}.!'\\u2019]`,
  "g",
);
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

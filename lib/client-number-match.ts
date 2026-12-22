// Is it the same client number? ONE comparison, on whole numbers, whatever the
// way each is written. PURE. It never changes what is stored or sent.
//
//   0501234567 = 050-123-4567 = +972 50 123 4567 = 00972501234567
//
// "0X…" is compared as +972X…: the call worker writes an Israeli caller that
// way. Every other country is compared in full: +33 6 12… and 06 12… stay two
// different numbers (nothing says which country a "06…" is from).

/** Fewer digits than this is not a whole number: compared with nothing. */
export const WHOLE_NUMBER_MIN_DIGITS = 7;

// Marks an app or a Hebrew text leaves around a number, and no-break spaces.
const MARKS = /[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;

/** The digits a number is compared by, or null when it isn't a whole number. */
export function clientNumberKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.replace(MARKS, "").replace(/^(\s*(?:\+|00)[\d\s().-]*?)\(0\)/, "$1").replace(/[^\d+]/g, "");
  const digits = s.replace(/\+/g, "");
  if (digits.length < WHOLE_NUMBER_MIN_DIGITS) return null;
  if (s.startsWith("+")) return digits;
  if (digits.startsWith("00")) return digits.slice(2);
  return digits.startsWith("0") ? `972${digits.slice(1)}` : digits;
}

// The line the booking writes ("Tel : …"), as lib/reminders.ts reads it.
const PHONE_LINE = /(?<![\p{L}])(?:tel|t[ée]l[ée]phone|phone)\s*[:：](.*)/giu;

/**
 * Does this text (a calendar event's description) hold this whole number?
 * Never a part of a longer one. With a "Tel : …" line, that line alone counts:
 * it is the client's, and a note may name someone else's number. Without one
 * (typed by the owner), the whole text counts.
 */
export function textHasNumber(text: unknown, key: string): boolean {
  if (typeof text !== "string") return false;
  const plain = text
    .replace(MARKS, "")
    .replace(/<[^>]*>/g, "\n") // Google Calendar stores an edited description as HTML
    .replace(/&nbsp;|\u00A0|\u202F/g, " ")
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\b\d{1,2}[:hH]\d{2}\b/g, "\n"); // a time beside the number
  const lines = [...plain.matchAll(PHONE_LINE)].map((m) => m[1]);
  const runs = (lines.length ? lines.join("\n") : plain).match(/(?:\+|\d|\(\d)[\d ().-]*\d/g) ?? [];
  return runs.some((run) => clientNumberKey(run) === key);
}

/** The key of a "Clients" row's number: the whole number, else its digits as they are. */
export const clientRowKey = (raw: string): string => clientNumberKey(raw) ?? (raw ?? "").replace(/\D/g, "");

// The message a caller dictated for the business owner, rendered by CODE into
// the owner recap (WhatsApp + email), quoted word for word: the summary model
// only extracts it (`owner_message`, `caller_first_name` in the summary JSON,
// lib/summarize.ts); it never rewrites or shortens the quoted line.
//
//   fr  Message de Dana : « … »        /  Message d'un appelant : « … »
//   en  Message from Dana: "…"         /  Message from a caller: "…"
//   he  הודעה מאת Dana: "…"            /  הודעה ממתקשר: "…"
//
// No message (null, or a stored per-plan summary prompt without the field) =
// the recap exactly as before.

import type { RecapLocale } from "@/lib/owner-recap-email";

export interface OwnerMessage {
  /** The caller's exact words. */
  text: string;
  /** The first name the caller gave, null when none. */
  firstName: string | null;
}

/** A first name longer than this is clipped (it is a name, not the message). */
export const OWNER_MESSAGE_NAME_MAX = 60;

const WORDS: Record<
  RecapLocale,
  { named: (name: string) => string; anonymous: string; open: string; close: string; more: string }
> = {
  fr: {
    named: (n) => `Message de ${n} : `,
    anonymous: "Message d'un appelant : ",
    open: "« ",
    close: " »",
    more: "(suite dans le journal d'appels de votre tableau de bord)",
  },
  en: {
    named: (n) => `Message from ${n}: `,
    anonymous: "Message from a caller: ",
    open: '"',
    close: '"',
    more: "(continued in the call log on your dashboard)",
  },
  he: {
    named: (n) => `הודעה מאת ${n}: `,
    anonymous: "הודעה ממתקשר: ",
    open: '"',
    close: '"',
    more: "(ההמשך ביומן השיחות בלוח הבקרה)",
  },
};

/** At most `n` UTF-16 units, never splitting a surrogate pair. */
function clip(s: string, n: number): string {
  if (s.length <= n) return s;
  let cut = s.slice(0, Math.max(0, n));
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return cut;
}

/** A trimmed non-empty string, else null (anything not a string → null). */
function text(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  return t ? t : null;
}

/**
 * The summary JSON's fields → the message, or null. Absent / null / empty /
 * not a string `owner_message` = no message (fail-open: today's recap).
 */
export function parseOwnerMessage(ownerMessage: unknown, callerFirstName: unknown): OwnerMessage | null {
  const body = text(ownerMessage);
  if (!body) return null;
  const name = text(callerFirstName);
  return {
    text: body,
    firstName: name ? clip(name.replace(/\s+/g, " "), OWNER_MESSAGE_NAME_MAX) : null,
  };
}

function prefix(msg: OwnerMessage, locale: RecapLocale): string {
  const w = WORDS[locale];
  return msg.firstName ? w.named(msg.firstName) : w.anonymous;
}

/** The full quoted line, never cut. */
export function ownerMessageLine(msg: OwnerMessage, locale: RecapLocale): string {
  const w = WORDS[locale];
  return `${prefix(msg, locale)}${w.open}${msg.text}${w.close}`;
}

/**
 * The quoted line in at most `max` characters. It fits → the full line.
 * Otherwise the quote is cut, VISIBLY: "…" inside the quote, then a line
 * telling the owner the rest is in the call log (the transcript is there).
 */
export function ownerMessageLineWithin(msg: OwnerMessage, locale: RecapLocale, max: number): string {
  const full = ownerMessageLine(msg, locale);
  if (full.length <= max) return full;
  const w = WORDS[locale];
  const shell = `${prefix(msg, locale)}${w.open}…${w.close}\n${w.more}`;
  let kept = clip(msg.text, max - shell.length).trimEnd();
  // Prefer a word boundary when one is close to the cut.
  const space = kept.lastIndexOf(" ");
  if (space > 0 && kept.length - space < 20) kept = kept.slice(0, space).trimEnd();
  return `${prefix(msg, locale)}${w.open}${kept}…${w.close}\n${w.more}`;
}

/** The owner recap with the quoted line after the model's recap (email: never cut). */
export function withOwnerMessage(forOwner: string, msg: OwnerMessage | null, locale: RecapLocale): string {
  if (!msg) return forOwner;
  const line = ownerMessageLine(msg, locale);
  return forOwner.trim() ? `${forOwner}\n\n${line}` : line;
}

/** For the WhatsApp fitting: clips the model's recap with a visible "…". */
export function clipRecap(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${clip(s, Math.max(0, max - 1)).trimEnd()}…`;
}

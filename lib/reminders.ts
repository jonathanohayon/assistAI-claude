import { normalizePhoneStrict } from "@/lib/phone-utils";
import { isIsraeliLocal, type LocalNumberRule } from "@/lib/local-number-rule";
import { JERUSALEM_TZ } from "@/lib/tz";

// Rappel de RDV J-1 — utilitaires partagés par le cron
// /api/cron/appointment-reminders. WhatsApp uniquement (on ne capture que le
// téléphone du client). Les RDV vivent dans Google Calendar : on parse le
// contact + le centre depuis le summary/description de l'événement.

export type ReminderLang = "fr" | "he" | "en";

const compact = (raw: string) => raw.trim().replace(/[\s()\-.]/g, "");
/** Written the local way: "0…" with no country code ("00…" is international). */
const isLocal = (s: string) => /^0(?!0)/.test(s);
/** No "+", no "00", no leading 0, under 11 digits: "501234567", or a US "555 010 0123". Its country isn't written. */
const isShort = (s: string) => /^[1-9]\d{0,9}$/.test(s);

/** How "0…" is read. "compared": as Israeli, whatever it is; for a comparison only, never to send. */
export type LocalReading = LocalNumberRule | "compared";

/**
 * A client number in E.164, or null. `local` says how "0…" is read: every
 * caller states it. To send, only a surely Israeli number is completed
 * (lib/local-number-rule.ts isIsraeliLocal), on an Israeli account, and a
 * number with its country must be a valid one (lib/phone-utils.ts
 * normalizePhoneStrict: "+33 (0)6…" is +336…, "+33 06…" is refused).
 */
export function normalizeClientPhone(raw: string, local: LocalReading): string | null {
  if (!raw) return null;
  let s = compact(raw);
  if (isLocal(s) && local !== "compared" && !(local === "israeli" && isIsraeliLocal(s))) return null;
  if (isShort(s) && local !== "compared") return null;
  // "0…" is a surely Israeli number here (above): completed below.
  if (local !== "compared" && !isLocal(s)) return normalizePhoneStrict(/^\(?(\+|00)/.test(raw.trim()) ? raw : `+${raw}`);
  // A comparison reads the bracketed zero the same way, and stays lenient on the rest.
  if (/\(\s*0\s*\)/.test(raw)) {
    const strict = normalizePhoneStrict(raw);
    if (strict) return strict;
  }
  if (s.startsWith("+")) return /^\+\d{8,15}$/.test(s) ? s : null;
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  else if (s.startsWith("0")) s = `+972${s.slice(1)}`; // local IL → +972
  else s = `+${s}`;
  return /^\+\d{8,15}$/.test(s) ? s : null;
}

/**
 * Extrait nom / téléphone / centre d'un événement Google Calendar produit par
 * /api/calendar/book. Summary = "RDV <centre> — <nom>", description contient
 * "Centre : ..." et "Tel : ...". `written` = the number as it is in the event;
 * `noCountry` = there is a number, but it can't be sent to: no country code,
 * or not written correctly.
 */
export function parseEventContact(
  ev: { summary?: string | null; description?: string | null },
  local: LocalReading,
): { name: string; phone: string | null; center: string; written: string; noCountry: boolean } {
  const summary = ev.summary ?? "";
  const description = ev.description ?? "";

  // Nom : après le " — " du summary "RDV <centre> — <nom>".
  const nameMatch = summary.split(/—|–|-/).pop()?.trim() ?? "";
  const name = nameMatch && nameMatch !== summary ? nameMatch : "";

  const phoneMatch = description.match(
    /(?:tel|t[ée]l[ée]phone|phone)\s*[:：]\s*([+\d\s()\-.]+)/i,
  );
  const phone = phoneMatch ? normalizeClientPhone(phoneMatch[1], local) : null;
  const written = phoneMatch?.[1].trim().split("\n")[0].trim() ?? "";
  // A real number only ("0" alone is nothing to correct).
  const noCountry = !phone && !!phoneMatch && normalizeClientPhone(phoneMatch[1], "compared") !== null;

  const centerMatch = description.match(/(?:centre|center)\s*[:：]\s*(.+)/i);
  const center = centerMatch ? centerMatch[1].trim() : "";

  return { name, phone, center, written, noCountry };
}

/** Date "YYYY-MM-DD" → libellé localisé court (ex. "jeudi 12 juin"). */
export function formatDateLabel(date: string, lang: ReminderLang): string {
  const [Y, M, D] = date.split("-").map(Number);
  const localeTag = lang === "he" ? "he-IL" : lang === "en" ? "en-US" : "fr-FR";
  return new Intl.DateTimeFormat(localeTag, {
    timeZone: JERUSALEM_TZ,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(Date.UTC(Y, M - 1, D, 12)));
}

/** Texte du rappel (variable {{1}} du template WhatsApp). */
export function reminderText(
  lang: ReminderLang,
  opts: { name: string; dateLabel: string; time: string; center: string },
): string {
  const name = opts.name ? ` ${opts.name}` : "";
  const center = opts.center ? ` (${opts.center})` : "";
  if (lang === "he") {
    return `שלום${name}, תזכורת לתור שלך מחר ${opts.dateLabel} בשעה ${opts.time}${center}. נתראה! 😊`;
  }
  if (lang === "en") {
    return `Hi${name}, a friendly reminder of your appointment tomorrow ${opts.dateLabel} at ${opts.time}${center}. See you then! 😊`;
  }
  return `Bonjour${name}, petit rappel de votre rendez-vous demain ${opts.dateLabel} à ${opts.time}${center}. À demain ! 😊`;
}

/** One appointment of a number's day: its time ("HH:MM") and place. */
export interface ReminderSlot {
  time: string;
  center: string;
}

/** At most this many times are listed; the rest become "and N more". */
export const REMINDER_MAX_LISTED_SLOTS = 5;
/** Length cap of one place inside the list, and of the whole times label. */
export const REMINDER_CENTER_MAX = 60;
export const REMINDER_TIMES_LABEL_MAX = 300;

const LIST_LOCALE: Record<ReminderLang, string> = { fr: "fr-FR", en: "en-US", he: "he-IL" };

function clip(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

function moreLabel(lang: ReminderLang, n: number): string {
  if (lang === "he") return `עוד ${n}`;
  if (lang === "en") return `${n} more`;
  return n > 1 ? `${n} autres` : "1 autre";
}

/**
 * Times of several appointments as one localised list, plus the place:
 * - same place for all (or none) → "10:00 et 15:30", place once at the end;
 * - different places → each time carries its own: "10:00 (A) et 15:30 (B)".
 * Lists at most REMINDER_MAX_LISTED_SLOTS times; the label is capped at
 * REMINDER_TIMES_LABEL_MAX chars. Conjunction from Intl.ListFormat
 * (fr "et", en "and", he "ו-").
 */
export function reminderTimesLabel(
  lang: ReminderLang,
  slots: ReminderSlot[],
): { times: string; center: string } {
  const raw = slots.map((s) => s.center.trim());
  // Compared before clipping: two long places sharing a prefix stay distinct.
  const sameCenter = raw.every((c) => c === raw[0]);
  const centers = raw.map((c) => clip(c, REMINDER_CENTER_MAX));
  const shown = slots.slice(0, REMINDER_MAX_LISTED_SLOTS).map((s, i) =>
    !sameCenter && centers[i] ? `${s.time} (${centers[i]})` : s.time,
  );
  const extra = slots.length - shown.length;
  if (extra > 0) shown.push(moreLabel(lang, extra));
  const times = new Intl.ListFormat(LIST_LOCALE[lang], { type: "conjunction" }).format(shown);
  return { times: clip(times, REMINDER_TIMES_LABEL_MAX), center: sameCenter ? centers[0] : "" };
}

/**
 * Reminder text for a number with SEVERAL appointments tomorrow (value of
 * the template variable {{1}}; the template itself is unchanged). One
 * appointment → use reminderText, unchanged.
 */
export function reminderTextMany(
  lang: ReminderLang,
  opts: { name: string; dateLabel: string; slots: ReminderSlot[] },
): string {
  const { times, center: c } = reminderTimesLabel(lang, opts.slots);
  const name = opts.name ? ` ${opts.name}` : "";
  const center = c ? ` (${c})` : "";
  if (lang === "he") {
    return `שלום${name}, תזכורת לתורים שלך מחר ${opts.dateLabel} בשעות ${times}${center}. נתראה! 😊`;
  }
  if (lang === "en") {
    return `Hi${name}, a friendly reminder of your appointments tomorrow ${opts.dateLabel} at ${times}${center}. See you then! 😊`;
  }
  return `Bonjour${name}, petit rappel de vos rendez-vous demain ${opts.dateLabel} à ${times}${center}. À demain ! 😊`;
}

/**
 * SID du template Twilio Content pour le rappel, par langue, avec fallback :
 * REMINDER_<LANG> → REMINDER → CLIENT_<LANG> → CLIENT (le template client
 * récap est déjà approuvé Meta et n'a qu'une variable libre {{1}} → réutilisable).
 */
export function resolveReminderTemplateSid(lang: ReminderLang): string | undefined {
  const L = lang.toUpperCase();
  return (
    process.env[`WHATSAPP_REMINDER_TEMPLATE_SID_${L}`] ||
    process.env.WHATSAPP_REMINDER_TEMPLATE_SID ||
    process.env[`WHATSAPP_CLIENT_TEMPLATE_SID_${L}`] ||
    process.env.WHATSAPP_CLIENT_TEMPLATE_SID ||
    undefined
  );
}

// The owner recap line for an UNCONFIRMED WRITE: a booking / cancel / move /
// order the agent attempted during the call whose outcome the worker could
// not establish (the tool timed out, the connection dropped…). The owner is
// told at the TOP of the recap, so a request the caller believes was passed
// on is never silently lost.
//
// ── The call-end payload contract (POST /api/calls/end) ─────────────────
//
//   unconfirmedWrites?: Array<{
//     tool: "book" | "cancel" | "move" | "order";
//     outcome: "not_known" | "done";  // "done": an order only (see below)
//     date?: "YYYY-MM-DD";   // the tool's own resolved date (account's zone)
//     time?: "HH:MM";        // 24 h
//     eventId?: string;      // the calendar event id (cancel / move)
//   }>
//
//   - OPTIONAL. Absent, not an array, or empty = today's behaviour exactly
//     (no extra query, no line, the recap's skip paths unchanged).
//   - At most UNCONFIRMED_WRITES_MAX elements are read; the rest is ignored.
//   - Strict: an element that is not an object, has an unknown `tool`, an
//     `outcome` other than "not_known" (or "done" on an order), or a PRESENT field with the wrong
//     shape (an impossible date, a time outside 00:00–23:59, an empty or
//     over-long eventId) is dropped. Unknown extra keys are ignored.
//   - date / time are RAW values sent by the worker; they are formatted here,
//     in the recap's language, and never taken from the transcript or the
//     summary model.
//
// ── A fact beats a maybe ────────────────────────────────────────────────
// When the web holds the deterministic success event of THAT call for the
// write (book_success / cancel_success / reschedule_success), the line says
// it happened (*_DONE); otherwise it says it could not be confirmed
// (*_NOT_KNOWN). An order has no such event: the worker says it was recorded
// (outcome "done"), else the line only says to check (ORDER_NOT_KNOWN); an
// account with nowhere to record orders (no Google, or no orders sheet) has no
// sheet to check: it was not recorded (ORDER_NOT_RECORDED).
//
// ── Rendering ───────────────────────────────────────────────────────────
// One line per write, at most UNCONFIRMED_LINES_SHOWN, then "and {n} more".
// A date without a time drops only the time part; a time without a date, or
// no date, → the short form (a time alone is ambiguous).

export const UNCONFIRMED_WRITES_MAX = 20;
export const UNCONFIRMED_LINES_SHOWN = 3;
const EVENT_ID_MAX = 200;

export type UnconfirmedTool = "book" | "cancel" | "move" | "order";
const TOOLS: readonly UnconfirmedTool[] = ["book", "cancel", "move", "order"];

export interface UnconfirmedWrite {
  tool: UnconfirmedTool;
  /** "done": an order that was recorded, but not confirmed to the caller. */
  outcome: "not_known" | "done";
  date?: string;
  time?: string;
  eventId?: string;
}

export type UnconfirmedLineKey =
  | "BOOK_DONE"
  | "BOOK_NOT_KNOWN"
  | "CANCEL_DONE"
  | "CANCEL_NOT_KNOWN"
  | "MOVE_DONE"
  | "MOVE_NOT_KNOWN"
  | "ORDER_DONE"
  | "ORDER_NOT_KNOWN"
  | "ORDER_NOT_RECORDED";

/** A resolved line: which sentence, with the write's own raw date / time. */
export interface UnconfirmedLine {
  key: UnconfirmedLineKey;
  date?: string;
  time?: string;
}

export type UnconfirmedLocale = "fr" | "he" | "en";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A real calendar date "YYYY-MM-DD" (2026-02-30 is not). */
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = DATE_RE.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function isHhMm(v: unknown): v is string {
  return typeof v === "string" && TIME_RE.test(v);
}

function parseOne(raw: unknown): UnconfirmedWrite | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  if (!(TOOLS as readonly unknown[]).includes(e.tool)) return null;
  if (e.outcome !== "not_known" && !(e.outcome === "done" && e.tool === "order")) return null;
  const out: UnconfirmedWrite = { tool: e.tool as UnconfirmedTool, outcome: e.outcome };
  if (e.date !== undefined) {
    if (!isIsoDate(e.date)) return null;
    out.date = e.date;
  }
  if (e.time !== undefined) {
    if (!isHhMm(e.time)) return null;
    out.time = e.time;
  }
  if (e.eventId !== undefined) {
    if (typeof e.eventId !== "string" || e.eventId.trim() === "" || e.eventId.length > EVENT_ID_MAX) return null;
    out.eventId = e.eventId;
  }
  return out;
}

/** The body's `unconfirmedWrites` → the valid entries (see the contract above). */
export function parseUnconfirmedWrites(raw: unknown): UnconfirmedWrite[] {
  if (!Array.isArray(raw)) return [];
  const out: UnconfirmedWrite[] = [];
  for (const item of raw.slice(0, UNCONFIRMED_WRITES_MAX)) {
    const w = parseOne(item);
    if (w) out.push(w);
  }
  return out;
}

/** A tool event of the call (lib/calls/core.ts JoinEvent, the fields read here). */
export interface CallToolEvent {
  event: string;
  metadata: Record<string, unknown> | null;
}

const meta = (e: CallToolEvent, k: string): unknown => (e.metadata ? e.metadata[k] : undefined);

function hasSuccess(w: UnconfirmedWrite, events: readonly CallToolEvent[]): boolean {
  const sameId = (e: CallToolEvent) => w.eventId !== undefined && meta(e, "eventId") === w.eventId;
  const sameSlot = (e: CallToolEvent, dateKey: string, timeKey: string) =>
    w.date !== undefined && w.time !== undefined && meta(e, dateKey) === w.date && meta(e, timeKey) === w.time;
  switch (w.tool) {
    case "book":
      return events.some((e) => e.event === "book_success" && (sameId(e) || sameSlot(e, "date", "time")));
    case "cancel":
      return events.some((e) => e.event === "cancel_success" && sameId(e));
    case "move":
      return events.some((e) => e.event === "reschedule_success" && (sameId(e) || sameSlot(e, "newDate", "newTime")));
    default:
      return false;
  }
}

/**
 * Each write → its line: *_DONE when the call's own success event proves it,
 * else *_NOT_KNOWN; an order → ORDER_DONE when the worker says so.
 * `ordersKept: false` = the account has nowhere to record an order. Date / time are always the
 * write's own (never the event's, never the transcript's).
 */
export function resolveUnconfirmedLines(writes: readonly UnconfirmedWrite[], events: readonly CallToolEvent[], ordersKept = true): UnconfirmedLine[] {
  return writes.map((w) => {
    if (w.tool === "order") return { key: w.outcome === "done" ? "ORDER_DONE" : ordersKept ? "ORDER_NOT_KNOWN" : "ORDER_NOT_RECORDED" };
    const done = hasSuccess(w, events);
    const key: UnconfirmedLineKey =
      w.tool === "book" ? (done ? "BOOK_DONE" : "BOOK_NOT_KNOWN")
      : w.tool === "cancel" ? (done ? "CANCEL_DONE" : "CANCEL_NOT_KNOWN")
      : done ? "MOVE_DONE" : "MOVE_NOT_KNOWN";
    return { key, ...(w.date ? { date: w.date } : {}), ...(w.time ? { time: w.time } : {}) };
  });
}

// ── The sentences (approved text, verbatim) ────────────────────────────
// FULL: with {day} and {time}. SHORT: the missing-argument form. TIME_PART:
// the segment removed when the date has no time.

type Sentences = { full: string; short: string };

const LINES: Record<UnconfirmedLocale, Record<UnconfirmedLineKey, Sentences>> = {
  fr: {
    BOOK_DONE: {
      full: "À vérifier : un rendez-vous a été enregistré le {day} à {time} pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
      short: "À vérifier : un rendez-vous a été enregistré pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
    },
    BOOK_NOT_KNOWN: {
      full: "À vérifier : une demande de rendez-vous pour le {day} à {time} n'a pas pu être confirmée pendant cet appel. Vérifiez votre agenda et rappelez la personne.",
      short: "À vérifier : une demande de rendez-vous n'a pas pu être confirmée pendant cet appel. Vérifiez votre agenda et rappelez la personne.",
    },
    CANCEL_DONE: {
      full: "À vérifier : le rendez-vous du {day} à {time} a été annulé pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
      short: "À vérifier : un rendez-vous a été annulé pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
    },
    CANCEL_NOT_KNOWN: {
      full: "À vérifier : une demande d'annulation du rendez-vous du {day} à {time} n'a pas pu être confirmée. Vérifiez votre agenda et rappelez la personne.",
      short: "À vérifier : une demande d'annulation de rendez-vous n'a pas pu être confirmée. Vérifiez votre agenda et rappelez la personne.",
    },
    MOVE_DONE: {
      full: "À vérifier : un rendez-vous a été déplacé au {day} à {time} pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
      short: "À vérifier : un rendez-vous a été déplacé pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
    },
    MOVE_NOT_KNOWN: {
      full: "À vérifier : une demande de déplacement de rendez-vous vers le {day} à {time} n'a pas pu être confirmée. Vérifiez votre agenda et rappelez la personne.",
      short: "À vérifier : une demande de déplacement de rendez-vous n'a pas pu être confirmée. Vérifiez votre agenda et rappelez la personne.",
    },
    ORDER_DONE: {
      full: "À vérifier : une commande a été enregistrée pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
      short: "À vérifier : une commande a été enregistrée pendant cet appel, mais nous n'avons pas pu le confirmer à la personne. Rappelez-la pour confirmer.",
    },
    ORDER_NOT_KNOWN: {
      full: "À vérifier : une commande n'a pas pu être confirmée pendant cet appel. Vérifiez votre tableau de commandes et rappelez la personne.",
      short: "À vérifier : une commande n'a pas pu être confirmée pendant cet appel. Vérifiez votre tableau de commandes et rappelez la personne.",
    },
    ORDER_NOT_RECORDED: {
      full: "À vérifier : une commande n'a pas pu être enregistrée pendant cet appel. Rappelez la personne.",
      short: "À vérifier : une commande n'a pas pu être enregistrée pendant cet appel. Rappelez la personne.",
    },
  },
  en: {
    BOOK_DONE: {
      full: "To check: an appointment was booked for {day} at {time} during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
      short: "To check: an appointment was booked during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
    },
    BOOK_NOT_KNOWN: {
      full: "To check: a booking request for {day} at {time} could not be confirmed during this call. Check your calendar and call the person back.",
      short: "To check: a booking request could not be confirmed during this call. Check your calendar and call the person back.",
    },
    CANCEL_DONE: {
      full: "To check: the appointment on {day} at {time} was cancelled during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
      short: "To check: an appointment was cancelled during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
    },
    CANCEL_NOT_KNOWN: {
      full: "To check: a request to cancel the appointment on {day} at {time} could not be confirmed. Check your calendar and call the person back.",
      short: "To check: a request to cancel an appointment could not be confirmed. Check your calendar and call the person back.",
    },
    MOVE_DONE: {
      full: "To check: an appointment was moved to {day} at {time} during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
      short: "To check: an appointment was moved during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
    },
    MOVE_NOT_KNOWN: {
      full: "To check: a request to move an appointment to {day} at {time} could not be confirmed. Check your calendar and call the person back.",
      short: "To check: a request to move an appointment could not be confirmed. Check your calendar and call the person back.",
    },
    ORDER_DONE: {
      full: "To check: an order was recorded during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
      short: "To check: an order was recorded during this call, but we couldn't confirm it to the caller. Call them back to confirm.",
    },
    ORDER_NOT_KNOWN: {
      full: "To check: an order could not be confirmed during this call. Check your orders spreadsheet and call the person back.",
      short: "To check: an order could not be confirmed during this call. Check your orders spreadsheet and call the person back.",
    },
    ORDER_NOT_RECORDED: {
      full: "To check: an order could not be recorded during this call. Call the person back.",
      short: "To check: an order could not be recorded during this call. Call the person back.",
    },
  },
  he: {
    BOOK_DONE: {
      full: "לבדיקה: במהלך השיחה נקבע תור ל{day} בשעה {time}, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
      short: "לבדיקה: במהלך השיחה נקבע תור, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
    },
    BOOK_NOT_KNOWN: {
      full: "לבדיקה: בקשה לתור ל{day} בשעה {time} לא אושרה במהלך השיחה. בדקו את היומן שלכם וחזרו אל הפונה.",
      short: "לבדיקה: בקשה לתור לא אושרה במהלך השיחה. בדקו את היומן שלכם וחזרו אל הפונה.",
    },
    CANCEL_DONE: {
      full: "לבדיקה: התור של {day} בשעה {time} בוטל במהלך השיחה, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
      short: "לבדיקה: תור בוטל במהלך השיחה, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
    },
    CANCEL_NOT_KNOWN: {
      full: "לבדיקה: בקשה לבטל את התור של {day} בשעה {time} לא אושרה. בדקו את היומן שלכם וחזרו אל הפונה.",
      short: "לבדיקה: בקשה לבטל תור לא אושרה. בדקו את היומן שלכם וחזרו אל הפונה.",
    },
    MOVE_DONE: {
      full: "לבדיקה: במהלך השיחה הוזז תור ל{day} בשעה {time}, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
      short: "לבדיקה: במהלך השיחה הוזז תור, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
    },
    MOVE_NOT_KNOWN: {
      full: "לבדיקה: בקשה להזיז תור ל{day} בשעה {time} לא אושרה. בדקו את היומן שלכם וחזרו אל הפונה.",
      short: "לבדיקה: בקשה להזיז תור לא אושרה. בדקו את היומן שלכם וחזרו אל הפונה.",
    },
    ORDER_DONE: {
      full: "לבדיקה: במהלך השיחה נרשמה הזמנה, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
      short: "לבדיקה: במהלך השיחה נרשמה הזמנה, אך לא הצלחנו לאשר זאת מול הפונה. חזרו אל הפונה כדי לאשר.",
    },
    ORDER_NOT_KNOWN: {
      full: "לבדיקה: הזמנה לא אושרה במהלך השיחה. בדקו את גיליון ההזמנות שלכם וחזרו אל הפונה.",
      short: "לבדיקה: הזמנה לא אושרה במהלך השיחה. בדקו את גיליון ההזמנות שלכם וחזרו אל הפונה.",
    },
    ORDER_NOT_RECORDED: {
      full: "לבדיקה: לא הצלחנו לרשום הזמנה במהלך השיחה. חזרו אל הפונה.",
      short: "לבדיקה: לא הצלחנו לרשום הזמנה במהלך השיחה. חזרו אל הפונה.",
    },
  },
};

/** The segment dropped when the date has no time. */
const TIME_PART: Record<UnconfirmedLocale, string> = { fr: " à {time}", en: " at {time}", he: " בשעה {time}" };

const MORE: Record<UnconfirmedLocale, string> = { fr: "et {n} autres", en: "and {n} more", he: "ועוד {n}" };

const INTL_LOCALE: Record<UnconfirmedLocale, string> = { fr: "fr-FR", en: "en-GB", he: "he-IL" };

/**
 * {day}: the date-only value in the recap's language — fr "lundi 14 décembre",
 * en "Monday 14 December", he "יום שני, 14 בדצמבר". The date is a calendar
 * date already resolved in the account's zone by the tool: it is formatted at
 * noon UTC in UTC, so no process or account zone can shift it.
 */
export function formatRecapDay(date: string, locale: UnconfirmedLocale): string {
  const m = DATE_RE.exec(date);
  if (!m) return date;
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(at);
}

export function renderUnconfirmedLine(line: UnconfirmedLine, locale: UnconfirmedLocale): string {
  const s = LINES[locale][line.key];
  if (!line.date || !isIsoDate(line.date)) return s.short;
  const day = formatRecapDay(line.date, locale);
  const tpl = line.time && isHhMm(line.time) ? s.full : s.full.replace(TIME_PART[locale], "");
  return tpl.replace("{day}", day).replace("{time}", line.time ?? "");
}

/**
 * The block placed at the top of the recap: one line each (at most
 * UNCONFIRMED_LINES_SHOWN), then "and {n} more"; one per text line. '' when
 * there is no line.
 */
export function renderUnconfirmedBlock(lines: readonly UnconfirmedLine[] | null | undefined, locale: UnconfirmedLocale): string {
  if (!lines || lines.length === 0) return "";
  const shown = lines.slice(0, UNCONFIRMED_LINES_SHOWN).map((l) => renderUnconfirmedLine(l, locale));
  const rest = lines.length - shown.length;
  if (rest > 0) shown.push(MORE[locale].replace("{n}", String(rest)));
  return shown.join("\n");
}

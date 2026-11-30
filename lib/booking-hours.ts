// G1a: bookings only inside each place's opening hours. PURE (no DB, no
// clock, no network): the routes (lib/booking-hours-load.ts) feed it the
// account's places and the request.
//
// The place of a request:
//   1. `location_id` (new, additive) → that place of THIS account; an id the
//      account doesn't have (unknown, or another account's) → unknown_location
//      (one neutral answer for both: no oracle);
//   2. else the EXACT name the current worker sends in `location`;
//   3. else the account's single place;
//   4. several places, none given → location_required (the agent asks which);
//   5. no place at all → "no place" = today's 09:00–18:00 behaviour.
// A place's day is closed, or [openTime, closeTime) wall-clock in the zone
// passed by the caller (Asia/Jerusalem today; G2 adds the account's zone). A
// place whose hours are malformed or close <= open is INVALID: the routes
// treat it as "no place" and alert the admins once per account per day.

import type { DayHours, WeekDay, WeeklyHours } from "@/lib/business";

/** `iso` + `n` calendar days (same arithmetic as lib/calendar-conflict addDaysIso, kept here so this module stays pure). */
export function addDaysIso(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map((s) => Number(s));
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}

/** One of the account's places, as the hours code and `calendarPlaces` see it. */
export interface CalendarPlace {
  id: string;
  name: string;
  hours: WeeklyHours;
}

/** A place read from the stored business JSON: hours NOT yet validated. */
export interface RawPlace {
  id: string;
  name: string;
  hours: unknown;
}

export type BookingLang = "fr" | "he" | "en";

/** The account's language for the spoken refusals ('fr' when unknown). */
export function bookingLang(v: unknown): BookingLang {
  return v === "he" || v === "en" ? v : "fr";
}

const WEEK: readonly WeekDay[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The places of a stored business JSON (entries without a string id + name are skipped). */
export function readPlaces(business: unknown): RawPlace[] {
  if (!business || typeof business !== "object") return [];
  const centres = (business as { centres?: unknown }).centres;
  if (!Array.isArray(centres)) return [];
  const out: RawPlace[] = [];
  for (const c of centres) {
    if (!c || typeof c !== "object") continue;
    const r = c as { id?: unknown; name?: unknown; hours?: unknown };
    const id = typeof r.id === "string" ? r.id.trim() : "";
    const name = typeof r.name === "string" ? r.name.trim() : "";
    if (!id || !name) continue;
    out.push({ id, name, hours: r.hours });
  }
  return out;
}

function validDay(d: unknown): d is DayHours {
  if (!d || typeof d !== "object") return false;
  const r = d as Partial<DayHours>;
  if (typeof r.open !== "boolean") return false;
  if (!r.open) return true;
  if (typeof r.openTime !== "string" || typeof r.closeTime !== "string") return false;
  if (!TIME_RE.test(r.openTime) || !TIME_RE.test(r.closeTime)) return false;
  return r.closeTime > r.openTime;
}

/** Hours with all 7 days well-formed, and close > open on every open day. */
export function validHours(h: unknown): h is WeeklyHours {
  if (!h || typeof h !== "object") return false;
  return WEEK.every((d) => validDay((h as Record<string, unknown>)[d]));
}

export type PlaceChoice =
  | { kind: "none" }
  | { kind: "place"; place: CalendarPlace }
  | { kind: "invalid"; place: RawPlace }
  | { kind: "unknown_location" }
  | { kind: "location_required" };

function chosen(p: RawPlace): PlaceChoice {
  return validHours(p.hours) ? { kind: "place", place: { id: p.id, name: p.name, hours: p.hours } } : { kind: "invalid", place: p };
}

/** Which of the account's places a request is about (see the header). */
export function resolveCentre(body: Record<string, unknown>, places: RawPlace[]): PlaceChoice {
  if (places.length === 0) return { kind: "none" };
  const id = typeof body.location_id === "string" ? body.location_id.trim() : "";
  if (id) {
    const hit = places.find((p) => p.id === id);
    return hit ? chosen(hit) : { kind: "unknown_location" };
  }
  const name = typeof body.location === "string" ? body.location.trim() : "";
  if (name) {
    const hit = places.find((p) => p.name === name);
    if (hit) return chosen(hit);
  }
  if (places.length === 1) return chosen(places[0]);
  return { kind: "location_required" };
}

/** Day of week of a real YYYY-MM-DD (civil, no zone involved). */
export function weekDayOf(date: string): WeekDay {
  const [y, m, d] = date.split("-").map(Number);
  return WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** The place's window on `date`, or null when it is closed that day. */
export function dayWindow(place: CalendarPlace, date: string): { open: string; close: string } | null {
  const d = place.hours[weekDayOf(date)];
  return d.open ? { open: d.openTime, close: d.closeTime } : null;
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

export type HoursRefusal =
  | { code: "closed_day"; date: string; nextDates: string[] }
  | { code: "outside_hours"; date: string; open: string; close: string };

/** Default number of next open dates a closed_day refusal lists. */
export const NEXT_DATES_COUNT = 3;

/**
 * The next `count` dates after `date` (and not before `today`) on which the
 * place is open, within `horizonDays` days (the list-dates horizon).
 */
export function nextOpenDates(place: CalendarPlace, date: string, today: string, count: number, horizonDays: number): string[] {
  const start = addDaysIso(date, 1) < today ? today : addDaysIso(date, 1);
  const out: string[] = [];
  for (let i = 0; i < horizonDays && out.length < count; i++) {
    const d = addDaysIso(start, i);
    if (dayWindow(place, d)) out.push(d);
  }
  return out;
}

/**
 * Is a `duration`-minute booking at `time` on `date` inside the place's
 * hours? null = yes. Without `time` (availability), only the closed day is
 * checked. A service running past closing (or past midnight) is outside.
 */
export function checkHours(
  place: CalendarPlace,
  date: string,
  time: string | null,
  duration: number,
  ctx: { today: string; horizonDays: number },
): HoursRefusal | null {
  const win = dayWindow(place, date);
  if (!win) {
    return { code: "closed_day", date, nextDates: nextOpenDates(place, date, ctx.today, NEXT_DATES_COUNT, ctx.horizonDays) };
  }
  if (time === null) return null;
  const s = toMin(time);
  if (s < toMin(win.open) || s + duration > toMin(win.close)) {
    return { code: "outside_hours", date, open: win.open, close: win.close };
  }
  return null;
}

// ── Spoken messages ────────────────────────────────────────────────────
// ONE builder. A `message` is read to the caller by the worker (it speaks
// the web's message when the code is allow-listed and the body holds no 7+
// digit run). So: the account's language, dates read out in words, never a
// code, an id or a 7+ digit run.

const LOCALE: Record<BookingLang, string> = { fr: "fr-FR", he: "he-IL", en: "en-US" };

function dateParts(date: string, lang: BookingLang): { weekday: string; month: string; day: number } {
  const [y, m, d] = date.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d, 12));
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALE[lang], { ...o, timeZone: "UTC" }).format(at);
  return { weekday: fmt({ weekday: "long" }), month: fmt({ month: "long" }), day: d };
}

const enOrdinal = (n: number) => {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
};

/** A date read out in words: "mardi 1er décembre", "Tuesday December 1st", "יום שלישי 1 בדצמבר". */
export function dateInWords(date: string, lang: BookingLang): string {
  const { weekday, month, day } = dateParts(date, lang);
  if (lang === "fr") return `${weekday} ${day === 1 ? "1er" : day} ${month}`;
  if (lang === "en") return `${weekday} ${month} ${enOrdinal(day)}`;
  return `${weekday} ${day} ב${month}`;
}

/** A wall-clock time read out: "9 h", "17 h 30" / "9 AM", "5:30 PM" / "9:00". */
export function timeInWords(hhmm: string, lang: BookingLang): string {
  const [h, m] = hhmm.split(":").map(Number);
  if (lang === "fr") return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
  if (lang === "en") {
    const h12 = h % 12 === 0 ? 12 : h % 12;
    const suffix = h < 12 ? "AM" : "PM";
    return m ? `${h12}:${String(m).padStart(2, "0")} ${suffix}` : `${h12} ${suffix}`;
  }
  return `${h}:${String(m).padStart(2, "0")}`;
}

function joinWords(items: string[], lang: BookingLang): string {
  if (items.length <= 1) return items.join("");
  const head = items.slice(0, -1).join(", ");
  const last = items[items.length - 1];
  if (lang === "fr") return `${head} et ${last}`;
  if (lang === "en") return `${head} and ${last}`;
  // "ו" sticks to a Hebrew word; before a Latin name or a digit it takes a hyphen.
  return /^[\u0590-\u05FF]/.test(last) ? `${head} ו${last}` : `${head} ו-${last}`;
}

const DIGIT_RUN = /\d{7,}/;

export type MessageInput =
  | { code: "unknown_location" }
  | { code: "location_required"; names: string[] }
  | HoursRefusal;

/** The spoken text of a refusal, in the account's language. */
export function refusalMessage(r: MessageInput, lang: BookingLang): string {
  switch (r.code) {
    case "unknown_location":
      return {
        fr: "Je ne trouve pas ce lieu parmi nos établissements. Lequel de nos établissements souhaitez-vous ?",
        en: "I can't find that place among our locations. Which of our locations would you like?",
        he: "לא מצאתי את המקום הזה בין הסניפים שלנו. באיזה סניף תרצו?",
      }[lang];
    case "location_required": {
      // Names only when they are safe to speak (no 7+ digit run).
      const names = r.names.filter((n) => n && !DIGIT_RUN.test(n));
      const list = names.length === r.names.length && names.length > 0 ? joinWords(names, lang) : "";
      if (lang === "fr") return list ? `Nous avons plusieurs établissements : ${list}. Lequel souhaitez-vous ?` : "Nous avons plusieurs établissements. Lequel souhaitez-vous ?";
      if (lang === "en") return list ? `We have several locations: ${list}. Which one would you like?` : "We have several locations. Which one would you like?";
      return list ? `יש לנו כמה סניפים: ${list}. באיזה סניף תרצו?` : "יש לנו כמה סניפים. באיזה סניף תרצו?";
    }
    case "outside_hours": {
      const day = dateInWords(r.date, lang);
      const o = timeInWords(r.open, lang);
      const c = timeInWords(r.close, lang);
      if (lang === "fr") return `Ce créneau est en dehors de nos horaires : le ${day}, nous sommes ouverts de ${o} à ${c}.`;
      if (lang === "en") return `That time is outside our opening hours: on ${day} we are open from ${o} to ${c}.`;
      return `השעה הזו מחוץ לשעות הפעילות שלנו: ב${day} אנחנו פתוחים מ-${o} עד ${c}.`;
    }
    case "closed_day": {
      const day = dateInWords(r.date, lang);
      const next = joinWords(r.nextDates.map((d) => dateInWords(d, lang)), lang);
      if (lang === "fr")
        return next
          ? `Nous sommes fermés le ${day}. Prochains jours d'ouverture : ${next}.`
          : `Nous sommes fermés le ${day}, et aucun autre jour d'ouverture n'est prévu dans les prochaines semaines.`;
      if (lang === "en")
        return next
          ? `We are closed on ${day}. Our next opening days are ${next}.`
          : `We are closed on ${day}, and there are no other opening days in the coming weeks.`;
      return next ? `אנחנו סגורים ב${day}. ימי הפעילות הבאים: ${next}.` : `אנחנו סגורים ב${day}, ואין ימי פעילות נוספים בשבועות הקרובים.`;
    }
  }
}

/** The HTTP answer of a refusal (status + body). */
export function refusalResponse(r: MessageInput, lang: BookingLang): { status: number; body: Record<string, unknown> } {
  const message = refusalMessage(r, lang);
  switch (r.code) {
    case "unknown_location":
      return { status: 400, body: { error: "unknown_location", message } };
    case "location_required":
      return { status: 409, body: { error: "location_required", message } };
    case "outside_hours":
      return { status: 409, body: { error: "outside_hours", message, open: r.open, close: r.close } };
    case "closed_day":
      return { status: 409, body: { error: "closed_day", message, next_dates: r.nextDates } };
  }
}

const SERVED_DAYS: readonly WeekDay[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** The hours as served: the 7 days, the 3 fields each, nothing else. */
function servedHours(h: WeeklyHours): WeeklyHours {
  const out = {} as WeeklyHours;
  for (const d of SERVED_DAYS) out[d] = { open: h[d].open, openTime: h[d].openTime, closeTime: h[d].closeTime };
  return out;
}

/**
 * The `calendarPlaces` entries served to the worker: id, name, hours ONLY (no
 * address, no e-mail). A place whose hours are invalid is served with
 * `hours: null`: the routes give it today's 09:00-18:00 window.
 */
export function calendarPlacesOf(business: unknown): Array<{ id: string; name: string; hours: WeeklyHours | null }> {
  return readPlaces(business).map((p) => ({ id: p.id, name: p.name, hours: validHours(p.hours) ? servedHours(p.hours) : null }));
}

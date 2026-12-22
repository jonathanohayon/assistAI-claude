// The appointment edit form's dates (calendar-table.tsx). Pure, browser-safe.
//
// The form shows AND saves in the account's zone: the browser's own zone never
// decides an hour. A date the owner did not change is not sent at all, so
// saving a title leaves the appointment at its exact moment.

export interface EditState {
  summary: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  description: string;
}

/** The wall-clock date and time (YYYY-MM-DD, HH:MM) of `iso` in `timeZone`; undefined = the browser's own zone. */
export function wallTime(iso: string, timeZone: string | undefined): { date: string; time: string } {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return { date: "", time: "" };
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

type Appointment = { summary: string; description: string; start: string; end: string };

/** The form as it opens on this appointment. */
export function openEdit(e: Appointment, timeZone: string): EditState {
  const s = wallTime(e.start, timeZone);
  const en = wallTime(e.end, timeZone);
  return { summary: e.summary, startDate: s.date, startTime: s.time, endDate: en.date, endTime: en.time, description: e.description };
}

/** What the save sends (PUT /api/dashboard/calendar): the dates only when one of them was changed. */
export function editBody(edit: EditState, e: Appointment, timeZone: string): Partial<EditState> {
  const was = openEdit(e, timeZone);
  const { summary, description } = edit;
  const moved = (["startDate", "startTime", "endDate", "endTime"] as const).some((k) => edit[k] !== was[k]);
  return moved ? edit : { summary, description };
}

/** Whether this browser would read other hours than the account's: the form then names the zone. */
export function readsOtherHours(e: Pick<Appointment, "start" | "end">, timeZone: string): boolean {
  return [e.start, e.end].some((iso) => JSON.stringify(wallTime(iso, undefined)) !== JSON.stringify(wallTime(iso, timeZone)));
}

/** The zone in the reader's words (« heure d’Israël »), else its technical name. */
export function zoneLabel(timeZone: string, locale: string): string {
  try {
    const parts = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "longGeneric" }).formatToParts(new Date());
    return parts.find((p) => p.type === "timeZoneName")?.value || timeZone;
  } catch {
    return timeZone;
  }
}

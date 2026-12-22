// The account's time zone in the company sheet (reception): the logic of
// TimeZoneRow.tsx, pure over injected I/O (scripts/tests/reception-time-zone.test.ts).
//
//   GET   /api/account/time-zone             → { timeZone, effective }
//   GET   /api/account/time-zone?bookings=1  → the same + upcomingBookings: number | null
//         (a live calendar read: null = it could not be read in time)
//   PATCH /api/account/time-zone             → saveTimeZone (components/vox/time-zone-client.ts)
//
// The route always answers for the SIGNED-IN account: never call it for an
// admin viewing a customer.
import { zoneLabel } from "@/app/[locale]/dashboard/calendar/appointment-edit";
import { filterTimeZones, TIME_ZONE_PATH, timeZoneOutcome, type VoxFetch } from "@/components/vox/time-zone-client";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The zone the account uses now, or null: not available to it, or no answer (the row is then absent). */
export async function loadZone(fetch: VoxFetch): Promise<string | null> {
  try {
    const res = await fetch(TIME_ZONE_PATH, { credentials: "same-origin", cache: "no-store" });
    const r = timeZoneOutcome(res.status, (await res.json()) as Record<string, unknown>);
    return r.kind === "ok" ? r.effective : null;
  } catch {
    return null;
  }
}

/** Upcoming appointments the agent booked; null = unknown (warn without a number). */
export async function loadBookings(fetch: VoxFetch): Promise<number | null> {
  try {
    const res = await fetch(`${TIME_ZONE_PATH}?bookings=1`, { credentials: "same-origin", cache: "no-store" });
    if (res.status !== 200) return null;
    const n = ((await res.json()) as { upcomingBookings?: unknown }).upcomingBookings;
    return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

/** `p`, or null once `ms` have passed. */
export function within(p: Promise<number | null>, ms: number): Promise<number | null> {
  return Promise.race([p, new Promise<null>((done) => setTimeout(() => done(null), ms))]);
}

/** Do the two zones show another time at any moment of the coming year? (Paris and Brussels: no.) */
export function clocksDiffer(a: string, b: string, now = Date.now()): boolean {
  if (a === b) return false;
  try {
    const [fa, fb] = [a, b].map(
      (timeZone) =>
        new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" }),
    );
    for (let d = 0; d <= 366; d++) if (fa.format(now + d * DAY_MS) !== fb.format(now + d * DAY_MS)) return true;
    return false;
  } catch {
    return true;
  }
}

/** Intl names no city: the likeliest ones for our owners, by hand. The others keep the zone's own (English) name. */
const CITIES: Record<string, { fr?: string; he: string }> = {
  "Asia/Jerusalem": { fr: "Jérusalem", he: "ירושלים" },
  "Europe/Paris": { he: "פריז" },
  "Europe/London": { fr: "Londres", he: "לונדון" },
  "Europe/Brussels": { fr: "Bruxelles", he: "בריסל" },
  "Europe/Zurich": { he: "ציריך" },
  "Europe/Luxembourg": { he: "לוקסמבורג" },
  "Europe/Madrid": { he: "מדריד" },
  "Europe/Rome": { he: "רומא" },
  "Europe/Berlin": { he: "ברלין" },
  "America/New_York": { he: "ניו יורק" },
  "America/Toronto": { he: "טורונטו" },
  "America/Los_Angeles": { he: "לוס אנג'לס" },
};

/** The zone's city: « New York », never « America/New_York ». */
export function zoneCity(zone: string, locale: string): string {
  const known = CITIES[zone]?.[locale as "fr" | "he"];
  return known ?? zone.split("/").pop()!.replaceAll("_", " ");
}

/** The zone's time in words. French names some « heure : Royaume-Uni »: only the place is kept. */
export function zoneName(zone: string, locale: string): string {
  return zoneLabel(zone, locale).replace(/^heure\s*:\s*/, "");
}

/** « Paris, heure d'Europe centrale » */
export const zoneText = (zone: string, locale: string) => `${zoneCity(zone, locale)}, ${zoneName(zone, locale)}`;

/** This device's zone when it is worth proposing, else null. A bare "UTC" is a browser hiding its zone. */
export function zoneToPropose(device: string | undefined, account: string, dismissed: boolean, now?: number): string | null {
  if (dismissed || !device || !device.includes("/") || device.startsWith("Etc/")) return null;
  return clocksDiffer(device, account, now) ? device : null;
}

/** Remembered per pair: « Keep » holds until one of the two zones changes. */
export const dismissKey = (device: string, account: string) => `tz-keep:${device}:${account}`;

export type ZoneOption = { zone: string; city: string; name: string };

export const zoneOptions = (zones: readonly string[], locale: string): ZoneOption[] => zones.map((zone) => ({ zone, city: zoneCity(zone, locale), name: zoneName(zone, locale) }));

/** Options whose city, name or technical name holds every typed word (« londres », « royaume-uni », « europe/london »). */
export function searchZones(options: readonly ZoneOption[], query: string): ZoneOption[] {
  const text = (s: string) => s.replace(/['’]/g, " ");
  const byText = new Map(options.map((o) => [text(`${o.zone} ${o.city} ${o.name}`), o]));
  return filterTimeZones([...byText.keys()], text(query)).map((k) => byText.get(k)!);
}

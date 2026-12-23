// G2: the account's time zone (users.time_zone, migration 0072).
//
// ONE resolver, accountTimeZone(user) → an IANA zone name:
//   - NULL / undefined / ""          → "Asia/Jerusalem" (today's behaviour,
//                                      byte-identical for every account that
//                                      never set one);
//   - a name Intl accepts            → that name;
//   - anything else stored           → "Asia/Jerusalem" + ONE admin alert per
//                                      account per day (never a failed call).
//
// F4: on a VOX account the stored zone is display-only for now: the
// resolvers below see NULL there (callPathStoredTimeZone).
//
// Who uses it: the calendar routes (slots, the past check, the Google reads
// and writes, the closed_day / outside_hours dates) and the inbound session
// config (a `timeZone` key, ABSENT when the stored value is NULL so the
// payload stays byte-identical).
//
// Who writes it: an admin (PATCH /api/admin/users/[userId] { timeZone }) and the
// owner of a vox or reception account (PATCH /api/account/time-zone).

import { fireSafely } from "@/lib/agent/fire-safely";
import { JERUSALEM_TZ } from "@/lib/tz";

export const DEFAULT_TIME_ZONE = JERUSALEM_TZ;

const DAY_MS = 24 * 60 * 60 * 1000;

// An IANA-shaped name ("UTC", "Europe/Paris", "Etc/GMT+3"): Intl also takes
// offsets ("+01:00") that Google Calendar does not, so those are refused.
const IANA_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;

/** The canonical name of an IANA zone this runtime knows, or null (Intl throws RangeError on an unknown one). */
export function canonicalTimeZone(name: unknown): string | null {
  if (typeof name !== "string" || name.length > 64 || !IANA_SHAPE.test(name)) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: name }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** Is `name` an IANA zone this runtime knows? */
export function isValidTimeZone(name: unknown): name is string {
  return canonicalTimeZone(name) !== null;
}

/**
 * F4 (VP decision, 04/12): on a VOX account users.time_zone is DISPLAY-ONLY
 * for now (lib/display-timezone.ts). The call path (the calendar tools and
 * the worker session config) behaves as if the stored value were NULL,
 * exactly today's behaviour; one later worker release makes the call path
 * consistent. THE one place this rule lives: accountTimeZone and
 * timeZoneField read the stored zone only through here, and their loaders
 * hand them the account's `site` (lib/tenant.ts: the whole users row;
 * lib/google.ts getTenantGoogleClients: site read with time_zone).
 * `site` is REQUIRED in every input type (the users.site column, even when
 * null): tsc makes each caller read it, so none skips this rule silently.
 * Reception / leads: the stored value, unchanged (G2).
 */
export function callPathStoredTimeZone(user: { timeZone?: string | null; site: string | null }): string | null | undefined {
  return user.site === "vox" ? null : user.timeZone;
}

/** Dedup key: one "unreadable time zone" alert per account per day. */
export const timeZoneInvalidAlertKey = (userId: string) => `time_zone_invalid:${userId}`;

export type TimeZoneAlert = (args: {
  key: string;
  subject: string;
  body: string;
  dedupMs: number;
  severity?: "warning" | "critical";
}) => Promise<unknown>;

/**
 * The account's zone. `user.timeZone` is the stored users.time_zone (NULL,
 * or undefined when the caller did not read it, = Asia/Jerusalem). An
 * invalid stored value → Asia/Jerusalem + one alert (when `alert` is given).
 * Never throws.
 */
export function accountTimeZone(
  user: { id: string; timeZone?: string | null; site: string | null },
  alert?: TimeZoneAlert,
): string {
  const stored = callPathStoredTimeZone(user);
  if (stored === null || stored === undefined || stored === "") return DEFAULT_TIME_ZONE;
  if (isValidTimeZone(stored)) return stored;
  if (alert) {
    void fireSafely(() =>
      alert({
        key: timeZoneInvalidAlertKey(user.id),
        subject: "Account time zone unreadable",
        body: `Account ${user.id} has a stored time zone that is not a valid IANA name. Its calendar and calls use Asia/Jerusalem until it is fixed (admin: PATCH the account's timeZone).`,
        dedupMs: DAY_MS,
        severity: "warning",
      }),
    );
  }
  return DEFAULT_TIME_ZONE;
}

/**
 * The session-config field: `{ timeZone }` only when the stored value is set
 * (the resolved zone: an invalid stored value serves Asia/Jerusalem + the
 * alert); `{}` when NULL, so the payload of every existing account is
 * byte-identical. Never throws.
 */
export function timeZoneField(
  user: { id: string; timeZone?: string | null; site: string | null },
  alert?: TimeZoneAlert,
): { timeZone?: string } {
  const stored = callPathStoredTimeZone(user);
  if (stored === null || stored === undefined || stored === "") return {};
  return { timeZone: accountTimeZone(user, alert) };
}

export type TimeZoneWrite =
  /** The body does not carry `timeZone`: the stored value is kept. */
  | { kind: "absent" }
  /** Store this (null = clear, back to Asia/Jerusalem). */
  | { kind: "set"; value: string | null }
  | { kind: "invalid"; error: string };

/**
 * The admin write of `timeZone`, from the RAW parsed body (absent ≠ empty):
 * absent → keep; "" / null → clear; an IANA name Intl accepts → store its
 * canonical spelling ("europe/paris" → "Europe/Paris");
 * anything else → 400 naming the field.
 */
export function parseTimeZoneWrite(body: unknown): TimeZoneWrite {
  if (!body || typeof body !== "object" || !("timeZone" in body)) return { kind: "absent" };
  const v = (body as { timeZone?: unknown }).timeZone;
  if (v === null || v === "") return { kind: "set", value: null };
  const canonical = canonicalTimeZone(v);
  if (canonical) return { kind: "set", value: canonical };
  return { kind: "invalid", error: "timeZone: an IANA time zone name is expected (e.g. Europe/Paris), or \"\" / null to clear" };
}

// F4: the account's DISPLAY time zone (vox), the PURE part. Server-side
// module (no DB import, no env read; safe in a unit test). The DB reader is
// lib/display-timezone-load.ts (loadDisplayTimeZone).
//
// Field: the existing users.time_zone (G2, migration 0072). NO migration.
//
//   displayTimeZone({ timeZone, site }) → an IANA zone name, never throws:
//     a valid stored zone → its canonical name;
//     NULL / empty / invalid / an offset ("+01:00") → the SITE default.
//
// A stored zone is also the one the account's calls and calendar use
// (lib/account-timezone.ts accountTimeZone). With NONE stored they keep
// Asia/Jerusalem whatever the site, while a vox page shows Europe/Paris.
//
// Who writes users.time_zone on a VOX account:
//   - the sign-up's password step (POST /api/auth/set-password { timeZone }),
//     signupTimeZoneValue() below;
//   - the tenant settings route (PATCH /api/account/time-zone), vox and reception;
//   - the admin (PATCH /api/admin/users/[userId] { timeZone }), unchanged.
// On a RECEPTION account the column also drives the BOOKING zone (G2). F4 kept it
// admin-only; since 22/12 its owner sets it through the same settings route
// (decided by tamaraAlbert, PM). The sign-up still stores nothing there.
// On a LEADS account the verification stores one zone, the site's
// (CALL_CENTRES_TIME_ZONE), whatever is sent; no other tenant path writes it.

import { canonicalTimeZone } from "@/lib/account-timezone";
import { CALL_CENTRES_TIME_ZONE } from "@/lib/call-centres-api/site";
import type { Site } from "@/lib/sites";

export const SITE_DEFAULT_TIME_ZONE = {
  reception: "Asia/Jerusalem",
  vox: "Europe/Paris",
  leads: "Asia/Jerusalem",
} as const;

/** The default zone of a site; anything unknown → the reception default. */
export function siteDefaultTimeZone(site: unknown): string {
  return site === "vox" || site === "leads" || site === "reception" ? SITE_DEFAULT_TIME_ZONE[site] : SITE_DEFAULT_TIME_ZONE.reception;
}

/** The zone dates and times are SHOWN in for this account. Pure; never throws. */
export function displayTimeZone(user: { timeZone: string | null | undefined; site: Site }): string {
  try {
    return canonicalTimeZone(user?.timeZone) ?? siteDefaultTimeZone(user?.site);
  } catch {
    return siteDefaultTimeZone(user?.site);
  }
}

/**
 * What the verification of an account (lib/auth/signup-setup.ts) stores in
 * users.time_zone, from the raw value the sign-up's password step was sent:
 *   vox                → the canonical name, or NULL when absent / invalid /
 *                        not a string (the sign-up NEVER fails on a zone);
 *   leads              → CALL_CENTRES_TIME_ZONE, whatever the value;
 *   reception          → `undefined` = store NOTHING: there the column is the
 *                        BOOKING zone (G2).
 */
export function signupTimeZoneValue(site: Site, raw: unknown): string | null | undefined {
  if (site === "leads") return CALL_CENTRES_TIME_ZONE;
  if (site !== "vox") return undefined;
  try {
    return canonicalTimeZone(raw);
  } catch {
    return null;
  }
}

export type TimeZoneSettingsBody =
  | { ok: true; value: string | null }
  | { ok: false; error: "invalid_time_zone" };

/**
 * PATCH /api/account/time-zone's body: `{ timeZone: string | null }`, the key
 * REQUIRED. null → back to the site default (NULL stored); a valid IANA name
 * → its canonical spelling; anything else (absent key, "", an offset, an
 * unknown name, not an object) → invalid_time_zone.
 */
export function parseTimeZoneSettingsBody(body: unknown): TimeZoneSettingsBody {
  if (!body || typeof body !== "object" || Array.isArray(body) || !("timeZone" in body)) {
    return { ok: false, error: "invalid_time_zone" };
  }
  const v = (body as { timeZone: unknown }).timeZone;
  if (v === null) return { ok: true, value: null };
  const canonical = canonicalTimeZone(v);
  return canonical ? { ok: true, value: canonical } : { ok: false, error: "invalid_time_zone" };
}

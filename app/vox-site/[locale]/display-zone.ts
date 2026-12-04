// F4: the vox pages' ONE door to the account's DISPLAY time zone. SERVER ONLY.
//
// Every vox date and time is shown in the account's zone: users.time_zone
// when it is a valid IANA name, else the vox site default. Both facts are
// tamaraVlad's (lib/display-timezone.ts: SITE_DEFAULT_TIME_ZONE, the pure
// rule; lib/display-timezone-load.ts: loadDisplayTimeZone, the DB reader).
// Vox code names no zone of its own (scripts/tests/vox-account-timezone.test.ts).
//
// Never throws: a failed read is the site default (the reader's own rule).
import { SITE_DEFAULT_TIME_ZONE } from "@/lib/display-timezone";

/** The vox site default, for a signed-out page and as every fallback. */
export const VOX_DEFAULT_TIME_ZONE: string = SITE_DEFAULT_TIME_ZONE.vox;

/** The display zone of the signed-in vox account (`null` = signed out → the site default). */
export async function loadVoxDisplayZone(userId: string | null): Promise<string> {
  if (!userId) return VOX_DEFAULT_TIME_ZONE;
  try {
    const { loadDisplayTimeZone } = await import("@/lib/display-timezone-load");
    return await loadDisplayTimeZone(userId, "vox");
  } catch {
    return VOX_DEFAULT_TIME_ZONE;
  }
}

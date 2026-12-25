// F4: the browser side of « Fuseau horaire » on "/compte/parametres", pure
// over injected I/O so the unit suite drives every branch
// (scripts/tests/vox-account-timezone.test.ts).
//
// The ONE route: PATCH /api/account/time-zone { timeZone: string | null }
// (the session's account, vox only; null = back to the site default) →
//   200 { timeZone, effective } | 400 invalid_time_zone | 401 | 409 account_changed |
//   403 (email_unverified, or time_zone_not_editable on a non-vox account).
// Same origin, JSON body, like every other vox write (connect-src 'self').
//
// Client-safe: imports nothing (no zone of its own: the site default reaches
// the page from the server).

export const TIME_ZONE_PATH = "/api/account/time-zone";

export type VoxFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** What the page says after a save. "ok" carries the server's stored + effective zones. */
export type TimeZoneSaveOutcome =
  | { kind: "ok"; timeZone: string | null; effective: string }
  | { kind: "invalid" }
  | { kind: "signed_out" }
  | { kind: "account_changed" }
  | { kind: "forbidden" }
  | { kind: "generic" };

/** The sentence key of a refused save (Vox.account.settings.timeZone.errors.*). */
export type TimeZoneError = Exclude<TimeZoneSaveOutcome["kind"], "ok"> | "pick";

/** The page's outcome for a PATCH answer. Every 403 reads the same calm "not available" sentence. */
export function timeZoneOutcome(status: number, body: Record<string, unknown>): TimeZoneSaveOutcome {
  if (status === 200 && typeof body.effective === "string" && body.effective && (body.timeZone === null || typeof body.timeZone === "string")) {
    return { kind: "ok", timeZone: body.timeZone as string | null, effective: body.effective };
  }
  if (status === 400) return { kind: "invalid" };
  if (status === 401) return { kind: "signed_out" };
  if (status === 409 && body.error === "account_changed") return { kind: "account_changed" };
  if (status === 403) return { kind: "forbidden" };
  return { kind: "generic" };
}

const readJson = async (res: Response): Promise<Record<string, unknown>> => {
  try {
    const body = (await res.json()) as unknown;
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** PATCH { timeZone } (exactly that key; null = the site default). The network → "generic". */
export async function saveTimeZone(timeZone: string | null, deps: { fetch: VoxFetch }): Promise<TimeZoneSaveOutcome> {
  try {
    const res = await deps.fetch(TIME_ZONE_PATH, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timeZone }),
    });
    return timeZoneOutcome(res.status, await readJson(res));
  } catch {
    return { kind: "generic" };
  }
}

/** Every IANA zone this browser knows (Intl.supportedValuesOf), [] when it cannot list them. */
export function supportedTimeZones(): string[] {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** A zone id as words: "America/New_York" → "america new york". */
const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[_/\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The zones matching what the visitor typed: every word of the query found in
 * the zone's id, case, accents, "_" and "/" ignored ("new york", "NEW_YORK",
 * "america york" all find America/New_York). An empty query → every zone.
 */
export function filterTimeZones(zones: readonly string[], query: string): string[] {
  const q = words(query);
  if (!q) return [...zones];
  const parts = q.split(" ");
  return zones.filter((z) => {
    const w = words(z);
    return parts.every((p) => w.includes(p));
  });
}

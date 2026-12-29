// Synchronisation Calendar → Sheet "Clients" pour un tenant.
//
// Use case : le proprio crée un événement manuellement dans Google Calendar
// (app mobile, web, etc.). Notre sync détecte les events récents, extrait
// les contacts (depuis le champ description que book_appointment écrit déjà
// au format "Tel : XXX" / "Email : YYY") et les upsert dans la sheet
// Clients via le helper dedupe.
//
// Stratégie :
//   - Read Calendar events de J-7 à J+30 (window glissante pour capter les
//     créations passées + futures).
//   - Pour chaque event, extraire { name, phone, email } depuis summary +
//     description.
//   - upsertByKey dans Clients (dedupe par nom + tel normalisés).
//   - Best-effort : skip les events sans téléphone identifiable.
//
// V1 = Calendar → Clients uniquement. Sheet → Calendar = V2 (manual RDV
// entry depuis dashboard form, avec datetime explicite).

import { accountTimeZone } from "@/lib/account-timezone";
import { accountRule, CLIENTS_HEADERS, CLIENTS_SHEET_TITLE, newRowNumber, upsertClient } from "@/lib/clients-sheet";
import { ensureSheet } from "@/lib/sheets-helpers";
import { getTenantGoogleClients } from "@/lib/google";
import { googleFailureFacts, googleFailureLine, type GoogleOutcome, type GoogleResource } from "@/lib/google-failure";

/** Replaceable in tests. */
export const syncTenantDeps = { getTenantGoogleClients };

export interface SyncTenantResult {
  ok: boolean;
  reason?: string;
  scanned: number;
  inserted: number;
  updated: number;
  skipped: number;
  errors: string[];
  /**
   * W2: the FIRST Google failure, classified from its status / reason code
   * (lib/google-failure.ts), never from the error's text. The tenant console
   * shows it when it is the customer's side (sheet_not_found, …).
   */
  outcome?: GoogleOutcome;
}

/** Records one failure: its step and closed facts in errors[], the first one's in `outcome`. Never the error's text. */
function fail(result: SyncTenantResult, step: string, e: unknown, resource: GoogleResource) {
  const facts = googleFailureFacts(e, resource);
  result.errors.push(`${step}: ${googleFailureLine(facts)}`);
  if (!result.outcome) result.outcome = facts.outcome;
}

/**
 * Extrait les coordonnées d'un event Calendar.
 * book_appointment écrit le summary "RDV Jérusalem — Sarah" et la description :
 *   Soin du visage
 *   Centre : Jérusalem
 *   Tel : 0500000123
 *   Email : sarah@...
 *
 * On parse :
 *   - name : depuis summary après le " — " (séparateur), fallback summary entier
 *   - phone : depuis ligne "Tel : ..." OU "Téléphone : ..."
 *   - email : depuis ligne "Email : ..." OU "E-mail : ..."
 */
const parseEvent = (
  event: { summary?: string | null; description?: string | null },
): { name: string; phone: string; email: string } | null => {
  const summary = (event.summary ?? "").trim();
  const description = (event.description ?? "").trim();

  // Name : après " — " ou " - " si présent (book_appointment format), sinon summary brut
  let name = summary;
  const dashSplit = summary.split(/\s+[—–-]\s+/);
  if (dashSplit.length >= 2 && dashSplit[1]) {
    name = dashSplit[dashSplit.length - 1]?.trim() ?? summary;
  }

  // Phone : "Tel:" / "Téléphone:" / "Tél:" / "Phone:" — case insensitive
  const phoneMatch = description.match(
    /(?:tel|t[ée]l[ée]phone|phone)\s*[:：]\s*([+\d\s()\-.]+)/i,
  );
  const phone = phoneMatch?.[1]?.trim() ?? "";

  // Email
  const emailMatch = description.match(
    /(?:e[-\s]?mail|email)\s*[:：]\s*([^\s\n]+@[^\s\n]+)/i,
  );
  const email = emailMatch?.[1]?.trim() ?? "";

  if (!phone || !name) return null;
  return { name, phone, email };
};

/**
 * Synchronise les events Calendar récents vers la sheet Clients du tenant.
 * Best-effort : retourne un résumé, ne throw jamais.
 */
export async function syncTenantCalendarToSheet(
  userId: string,
): Promise<SyncTenantResult> {
  const result: SyncTenantResult = {
    ok: false,
    scanned: 0,
    inserted: 0,
    updated: 0,
    skipped: 0,
    errors: [],
  };

  const google = await syncTenantDeps.getTenantGoogleClients(userId);
  if (!google) {
    result.reason = "no_google_credentials";
    return result;
  }
  if (!google.sheetId) {
    result.reason = "no_sheet_id";
    return result;
  }
  const spreadsheetId = google.sheetId;
  const timeZone = accountTimeZone({ id: userId, timeZone: google.timeZone });

  // Window : J-7 → J+30 pour capter les créations passées récentes ET les
  // futurs RDV. Zone-agnostic (UTC dates).
  const now = new Date();
  const timeMin = new Date(now.getTime() - 7 * 24 * 3600 * 1000).toISOString();
  const timeMax = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString();

  let events: Array<{ summary?: string | null; description?: string | null }> = [];
  try {
    const res = await google.calendar.events.list({
      calendarId: google.calendarId,
      timeMin,
      timeMax,
      singleEvents: true,
      maxResults: 250,
      orderBy: "startTime",
      timeZone,
    });
    events = res.data.items ?? [];
  } catch (e) {
    fail(result, "events.list", e, "calendar");
    result.reason = "calendar_fetch_failed";
    return result;
  }

  // Ensure la sheet Clients existe avec les bons headers.
  try {
    await ensureSheet({
      sheets: google.sheets,
      spreadsheetId,
      title: CLIENTS_SHEET_TITLE,
      headers: CLIENTS_HEADERS,
    });
  } catch (e) {
    fail(result, "ensureSheet", e, "sheet");
    return result;
  }

  result.scanned = events.length;
  const stamp = now.toLocaleString("fr-FR", { timeZone });
  const rule = accountRule(userId, timeZone);

  for (const event of events) {
    const parsed = parseEvent(event);
    if (!parsed) {
      result.skipped++;
      continue;
    }
    try {
      const upsert = await upsertClient({
        sheets: google.sheets,
        spreadsheetId,
        // The note says where the row comes from.
        client: { ...parsed, phone: await newRowNumber(parsed.phone, rule), notes: `Sync depuis Calendar` },
        stamp,
        mergeNotes: (existing, next) => (existing.includes(next) ? existing : `${existing} | ${next}`),
      });
      if (upsert.action === "inserted") result.inserted++;
      else result.updated++;
    } catch (e) {
      fail(result, "upsert", e, "sheet");
    }
  }

  result.ok = true;
  return result;
}

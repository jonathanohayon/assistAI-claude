// The "Clients" tab: one row per client (name + phone). Written after a call
// (app/api/sheets/contact) and from the calendar (lib/sync-tenant.ts).

import type { sheets_v4 } from "@googleapis/sheets";

import { clientRowKey } from "@/lib/client-number-match";
import type { LocalNumberRule } from "@/lib/local-number-rule";
import { loadLocalNumberRule } from "@/lib/local-number-rule-load";
import { forceTextPhone, normalizeName, upsertByKey } from "@/lib/sheets-helpers";

export const CLIENTS_SHEET_TITLE = "Clients";
export const CLIENTS_HEADERS = ["Nom", "Téléphone", "Email", "Notes", "Premier contact", "Dernière mise à jour"];

/** Replaceable in tests. */
export const clientsSheetDeps = { loadLocalNumberRule };

/** The account's rule, read at most once and only when needed. Not readable, or no account → "unknown". */
export function accountRule(userId: string | null, timeZone: string): () => Promise<LocalNumberRule> {
  let rule: Promise<LocalNumberRule> | undefined;
  return () => (rule ??= userId ? clientsSheetDeps.loadLocalNumberRule(userId, timeZone).catch(() => "unknown" as const) : Promise.resolve("unknown"));
}

const ISRAELI = /^(?:\+|00)972(\d{8,9})$/;

/**
 * A new row's number: +972… becomes 0… on an Israeli account, as its owner
 * writes it. Anything else stays as given: a "0…" on another account may be
 * from any country.
 */
export async function newRowNumber(phone: string, rule: () => Promise<LocalNumberRule>): Promise<string> {
  const local = ISRAELI.exec(phone.replace(/[^\d+]/g, ""));
  return local && (await rule()) === "israeli" ? `0${local[1]}` : phone;
}

/** Adds the client, or updates its row. `mergeNotes(existing, next)` = the notes kept. */
export function upsertClient(o: {
  sheets: sheets_v4.Sheets;
  spreadsheetId: string;
  client: { name: string; phone: string; email: string; notes: string };
  stamp: string;
  mergeNotes: (existing: string, next: string) => string;
}) {
  const { name, phone, email, notes } = o.client;
  return upsertByKey({
    sheets: o.sheets,
    spreadsheetId: o.spreadsheetId,
    sheetTitle: CLIENTS_SHEET_TITLE,
    keyColumnIndexes: [0, 1], // name + phone
    normalize: (col, value) => (col === 0 ? normalizeName(value) : clientRowKey(value)),
    newRow: [name, forceTextPhone(phone), email, notes, o.stamp, o.stamp],
    mergeFn: (existing, next) => [
      existing[0] ?? next[0], // the name already there (the caller may misspell)
      forceTextPhone(existing[1] ?? "") || next[1], // the number as it is already written
      next[2] || existing[2] || "",
      o.mergeNotes(existing[3] ?? "", next[3] ?? ""),
      existing[4] ?? next[4], // first contact
      next[5],
    ],
  });
}

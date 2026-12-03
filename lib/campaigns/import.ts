// Parsing serveur des imports de contacts (CSV / Google Sheets).
// SERVER-ONLY (papaparse + clients Google). Renvoie toujours la même
// forme { headers, rows } — le client construit ensuite le mapping colonnes.
// Excel files are refused (CSV only): the `xlsx` package carried a high
// advisory with no fix on npm and was removed. See uploadKind below.

import Papa from "papaparse";

import { getTenantGoogleClients } from "@/lib/google";
import { MAX_CONTACTS_PER_IMPORT } from "./constants";

export type ParsedSheet = {
  headers: string[];
  rows: string[][];
};

const cap = (rows: string[][]) => rows.slice(0, MAX_CONTACTS_PER_IMPORT);

// Détermine si la 1ère ligne est un header (heuristique : contient un libellé
// connu OU aucune cellule ne ressemble à un numéro de téléphone).
function looksLikeHeader(row: string[]): boolean {
  const joined = row.join(" ").toLowerCase();
  if (/phone|tel|téléphone|mobile|number|numéro|name|nom|email|טלפון|שם/.test(joined))
    return true;
  // Si aucune cellule ne commence par +/0/chiffre → probablement un header.
  return !row.some((c) => /^[+0-9]/.test(c.trim()));
}

function normalizeRows(matrix: string[][]): ParsedSheet {
  const clean = matrix
    .map((r) => r.map((c) => (c == null ? "" : String(c).trim())))
    .filter((r) => r.some((c) => c.length > 0));
  if (!clean.length) return { headers: [], rows: [] };

  let headers: string[];
  let body: string[][];
  if (looksLikeHeader(clean[0])) {
    headers = clean[0].map((h, i) => h || `col${i + 1}`);
    body = clean.slice(1);
  } else {
    headers = clean[0].map((_, i) => `col${i + 1}`);
    body = clean;
  }
  // Pad chaque ligne à la longueur des headers.
  body = body.map((r) => {
    const out = [...r];
    while (out.length < headers.length) out.push("");
    return out.slice(0, headers.length);
  });
  return { headers, rows: cap(body) };
}

export function parseCsv(text: string): ParsedSheet {
  const res = Papa.parse<string[]>(text, {
    skipEmptyLines: true,
  });
  const matrix = (res.data ?? []).filter(Array.isArray) as string[][];
  return normalizeRows(matrix);
}

// ── CSV only ─────────────────────────────────────────────────────────────
// An uploaded file is accepted as CSV only when its name or type says CSV AND
// it is not a spreadsheet by extension AND its first bytes are not a ZIP
// (.xlsx / .ods) or OLE (.xls) container. A spreadsheet renamed to .csv is
// therefore refused by the content sniff. Nothing is parsed when refused.

const SPREADSHEET_EXT = /\.(xlsx|xlsm|xlsb|xltx|xltm|xls|xlt|ods)$/i;
// "PK\x03\x04" (local file header), "PK\x05\x06" (empty archive), "PK\x07\x08" (spanned).
const ZIP_MAGICS = [
  [0x50, 0x4b, 0x03, 0x04],
  [0x50, 0x4b, 0x05, 0x06],
  [0x50, 0x4b, 0x07, 0x08],
];
// OLE2 compound file (legacy .xls).
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

const startsWith = (bytes: Uint8Array, magic: number[]) =>
  bytes.length >= magic.length && magic.every((b, i) => bytes[i] === b);

/** True when the bytes are a ZIP or OLE container (an Excel / ODS workbook). */
export function isSpreadsheetBytes(bytes: Uint8Array): boolean {
  return ZIP_MAGICS.some((m) => startsWith(bytes, m)) || startsWith(bytes, OLE_MAGIC);
}

/** "csv" when the upload may be parsed as CSV, else "refused". */
export function uploadKind(file: { name: string; type: string; bytes: Uint8Array }): "csv" | "refused" {
  const name = file.name.toLowerCase();
  if (SPREADSHEET_EXT.test(name)) return "refused";
  if (isSpreadsheetBytes(file.bytes)) return "refused";
  if (name.endsWith(".csv") || file.type === "text/csv") return "csv";
  return "refused";
}

const CSV_ONLY_MESSAGES = {
  fr: "Importez un fichier CSV.",
  en: "Upload a CSV file.",
  he: "העלו קובץ CSV.",
} as const;

/** The csv_only message in the account's language (users.locale), French by default. */
export function csvOnlyMessage(locale: string | null | undefined): string {
  return locale && locale in CSV_ONLY_MESSAGES
    ? CSV_ONLY_MESSAGES[locale as keyof typeof CSV_ONLY_MESSAGES]
    : CSV_ONLY_MESSAGES.fr;
}

// Import depuis le Google Sheet du tenant. Réutilise le client OAuth existant.
export async function fetchSheet(
  userId: string,
  spreadsheetId: string,
  range: string,
): Promise<ParsedSheet | { notConnected: true }> {
  const clients = await getTenantGoogleClients(userId);
  if (!clients) return { notConnected: true };
  // Si spreadsheetId vide → on retombe sur le sheet par défaut du tenant.
  const sheetId = spreadsheetId || clients.sheetId;
  if (!sheetId) return { notConnected: true };

  const res = await clients.sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: range || "A:Z",
  });
  const matrix = (res.data.values ?? []) as string[][];
  return normalizeRows(matrix);
}

// Extrait un spreadsheetId depuis une URL Google Sheets ou renvoie l'entrée
// telle quelle si c'est déjà un ID.
export function extractSpreadsheetId(input: string): string {
  const m = input.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return m ? m[1] : input.trim();
}

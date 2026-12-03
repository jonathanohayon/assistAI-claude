// Campaign contact import is CSV only: the `xlsx` package (high advisory, no
// fix on npm) is gone. Pure checks of the upload classifier and the localized
// message, plus source guards (no xlsx import anywhere, no xlsx dependency,
// the route refuses before parsing, the screen accepts .csv only).
// The real route against a throwaway Postgres: scripts/tests/campaign-import-csv-only-db.test.ts.
// Mock data only (+1555 numbers).
// Run with:  npx tsx scripts/tests/campaign-import-csv-only.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { csvOnlyMessage, isSpreadsheetBytes, parseCsv, uploadKind } from "../../lib/campaigns/import";

const ROOT = path.resolve(__dirname, "..", "..");
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");

// A real ZIP local-file header (what every .xlsx starts with) and an OLE2 header (.xls).
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 0x08, 0x00]);
const OLE = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
const CSV = new TextEncoder().encode("phone,name\n+15550109002,Mock B\n");

let n = 0;
const t = (name: string, fn: () => void) => {
  fn();
  n++;
  console.log(`ok - ${name}`);
};

t("ZIP and OLE magic bytes are spreadsheets; CSV text is not", () => {
  assert.equal(isSpreadsheetBytes(ZIP), true);
  assert.equal(isSpreadsheetBytes(new Uint8Array([0x50, 0x4b, 0x05, 0x06])), true);
  assert.equal(isSpreadsheetBytes(OLE), true);
  assert.equal(isSpreadsheetBytes(CSV), false);
  assert.equal(isSpreadsheetBytes(new Uint8Array([0x50, 0x4b])), false);
  assert.equal(isSpreadsheetBytes(new Uint8Array()), false);
});

t("an .xlsx / .xls upload is refused by extension", () => {
  assert.equal(uploadKind({ name: "mock.xlsx", type: "", bytes: ZIP }), "refused");
  assert.equal(uploadKind({ name: "MOCK.XLS", type: "application/vnd.ms-excel", bytes: OLE }), "refused");
  // Even with CSV bytes and a text/csv type, the spreadsheet extension wins.
  assert.equal(uploadKind({ name: "mock.xlsx", type: "text/csv", bytes: CSV }), "refused");
  assert.equal(uploadKind({ name: "mock.ods", type: "", bytes: CSV }), "refused");
});

t("a workbook renamed to .csv is refused by the content sniff", () => {
  assert.equal(uploadKind({ name: "mock.csv", type: "text/csv", bytes: ZIP }), "refused");
  assert.equal(uploadKind({ name: "mock.csv", type: "text/csv", bytes: OLE }), "refused");
});

t("a CSV upload is accepted as today (by .csv name or by text/csv type)", () => {
  assert.equal(uploadKind({ name: "mock.csv", type: "text/csv", bytes: CSV }), "csv");
  assert.equal(uploadKind({ name: "MOCK.CSV", type: "", bytes: CSV }), "csv");
  assert.equal(uploadKind({ name: "contacts", type: "text/csv", bytes: CSV }), "csv");
  assert.deepEqual(parseCsv(new TextDecoder().decode(CSV)), { headers: ["phone", "name"], rows: [["+15550109002", "Mock B"]] });
});

t("a file that is neither CSV nor a known workbook is refused (CSV only)", () => {
  assert.equal(uploadKind({ name: "mock.txt", type: "text/plain", bytes: CSV }), "refused");
  assert.equal(uploadKind({ name: "mock", type: "", bytes: CSV }), "refused");
});

t("the csv_only message is in the account's language, French by default", () => {
  assert.equal(csvOnlyMessage("fr"), "Importez un fichier CSV.");
  assert.equal(csvOnlyMessage("en"), "Upload a CSV file.");
  assert.equal(csvOnlyMessage("he"), "העלו קובץ CSV.");
  assert.equal(csvOnlyMessage("de"), "Importez un fichier CSV.");
  assert.equal(csvOnlyMessage(null), "Importez un fichier CSV.");
  assert.equal(csvOnlyMessage("__proto__"), "Importez un fichier CSV.");
});

// ── Source guards ─────────────────────────────────────────────────────────
const SKIP = new Set(["node_modules", ".next", ".git", ".tmp", "scratchpad"]);
function* sources(dir: string): Generator<string> {
  for (const e of readdirSync(dir)) {
    if (SKIP.has(e)) continue;
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.(ts|tsx|js|mjs|cjs|jsx)$/.test(e)) yield p;
  }
}

t("no xlsx import or require anywhere in the code", () => {
  const re = /(from\s+["']xlsx["']|require\(\s*["']xlsx["']\s*\)|import\(\s*["']xlsx["']\s*\))/;
  const hits: string[] = [];
  for (const top of ["app", "lib", "components", "scripts", "auth.ts", "proxy.ts", "middleware.ts"]) {
    let st;
    try {
      st = statSync(path.join(ROOT, top));
    } catch {
      continue;
    }
    const files = st.isDirectory() ? [...sources(path.join(ROOT, top))] : [path.join(ROOT, top)];
    for (const f of files) if (re.test(readFileSync(f, "utf8"))) hits.push(path.relative(ROOT, f));
  }
  assert.deepEqual(hits.filter((f) => !f.endsWith("campaign-import-csv-only.test.ts")), []);
});

t("xlsx is not a dependency (package.json and the lock)", () => {
  const pkg = JSON.parse(read("package.json"));
  for (const k of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"])
    assert.equal(pkg[k]?.xlsx, undefined, `${k}.xlsx`);
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.packages?.["node_modules/xlsx"], undefined);
  assert.equal(lock.packages?.[""]?.dependencies?.xlsx, undefined);
});

t("the route refuses before parsing, with 400 csv_only", () => {
  const src = read("app/api/dashboard/campaigns/[id]/import/route.ts");
  assert.doesNotMatch(src, /parseXlsx/);
  const kind = src.indexOf("uploadKind(");
  const refuse = src.indexOf('error: "csv_only"');
  const parse = src.indexOf("parseCsv(new TextDecoder");
  assert.ok(kind > 0 && refuse > kind && parse > refuse, "uploadKind → csv_only → parseCsv order");
  assert.match(src, /status: 400/);
});

t("the screen accepts .csv only and handles csv_only", () => {
  const src = read("app/[locale]/dashboard/campaigns/contacts-import-step.tsx");
  assert.match(src, /accept="\.csv,text\/csv"/);
  assert.doesNotMatch(src, /\.xlsx|\.xls/);
  assert.match(src, /"csv_only"/);
  for (const l of ["fr", "en", "he"]) {
    const m = JSON.parse(read(`messages/${l}.json`)).DashboardCampaigns;
    assert.ok(m.fileFormat?.includes("CSV"), `${l} fileFormat`);
    assert.ok(m.fileCsvOnly?.includes("CSV"), `${l} fileCsvOnly`);
    assert.doesNotMatch(JSON.stringify([m.tabFile, m.fileDrop, m.upsellBullet2]), /Excel/);
  }
});

console.log(`\n${n} checks passed`);

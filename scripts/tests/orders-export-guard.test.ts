// The orders page's export to the customer's own spreadsheet: not offered when the orders already come from it,
// and a spreadsheet that holds orders is said as such (nothing changed), never as « Exporté » or a plain failure.
// Run with:  npx tsx scripts/tests/orders-export-guard.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { exportOffered, exportOutcome } from "../../app/[locale]/dashboard/crm/orders-export";

const ROOT = join(__dirname, "..", "..");

assert.equal(exportOffered("sheet"), false, "read from the spreadsheet → no button");
assert.equal(exportOffered("calendar"), true);

assert.equal(exportOutcome(200, undefined), "synced");
assert.equal(exportOutcome(409, "sheet_not_empty"), "sheetNotEmpty");
assert.equal(exportOutcome(400, "no_orders_sheet"), "noSheet");
// The same status for another reason is not the same sentence.
assert.equal(exportOutcome(409, "google_not_connected"), "error");
assert.equal(exportOutcome(500, "sheet_not_empty"), "error");
assert.equal(exportOutcome(409, undefined), "error");

const WORDS = {
  fr: "Votre tableau contient déjà des commandes : rien n'a été modifié.",
  en: "Your sheet already holds orders: nothing was changed.",
  he: "בגיליון שלך כבר יש הזמנות: שום דבר לא השתנה.",
};
for (const [l, words] of Object.entries(WORDS)) {
  const m = JSON.parse(readFileSync(join(ROOT, `messages/${l}.json`), "utf8"));
  assert.equal(m.DashboardCrm.ordersSheetNotEmpty, words, l);
}

const table = readFileSync(join(ROOT, "app/[locale]/dashboard/crm/orders-table.tsx"), "utf8");
assert.match(table, /\{exportOffered\(source\) && \(\s*<button/, "the button follows the source");
assert.match(table, /sync === "sheetNotEmpty" && \([\s\S]{0,300}t\("ordersSheetNotEmpty"\)/, "the refusal has its sentence");

console.log("orders-export-guard: ok");

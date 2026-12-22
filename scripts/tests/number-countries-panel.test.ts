// The admin console's list of number countries: each closed country under the
// test that closed it. The page is admin-only on the server.
// Run with:  npx tsx scripts/tests/number-countries-panel.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { NumberCountriesPanel } from "../../app/admin/number-countries-panel";
import { hits } from "../tenant-bundle-match.mjs";

const text = (list: Parameters<typeof NumberCountriesPanel>[0]["list"]) =>
  renderToStaticMarkup(createElement(NumberCountriesPanel, { list })).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

const list = {
  at: Date.UTC(2026, 11, 22, 19, 23),
  inUse: true,
  open: [{ code: "US", type: "local" as const, monthlyUsd: 1.15 }],
  closed: [
    { code: "FR", reason: "documents" as const, test: "address" as const, type: "local" as const },
    { code: "GB", reason: "documents" as const, test: "regulation" as const, type: "national" as const, rules: { asking: 2, free: 1, unclear: 0 } },
    { code: "DE", reason: "unavailable" as const, test: "unread" as const },
  ],
};
const seen = text(list);
for (const part of ["22 décembre 2026", "21:23", "Ouverts (1)", "US (local, 1.15 $/mois)", "Une adresse est demandée (1) : FR (local)", "GB (national ; demandent 2, rien 1, pas clair 0)", "Pas pu être lu (1) : DE"])
  assert.ok(seen.includes(part), `« ${part} » in « ${seen} »`);
assert.ok(!seen.includes("trop ancienne"));
assert.ok(text({ ...list, inUse: false }).includes("trop ancienne, seul Israël est proposé"));
assert.ok(text({ ...list, open: [], closed: [{ code: "FR", reason: "documents" }] }).includes("cause pas encore enregistrée : FR"), "a list stored before the tests were kept");
assert.ok(text(null).includes("Aucune liste enregistrée"));
assert.deepEqual([...hits(seen).keys()], [], "no supplier name");

const page = readFileSync(new URL("../../app/admin/page.tsx", import.meta.url), "utf8");
assert.ok(page.indexOf("await requireAdminPage()") < page.indexOf("await numberCountriesForAdmin()"), "the admin check comes first");
console.log("number-countries-panel: ok");

// Every place that writes to campaigns or to their contacts. The campaigns of
// the call-centres app live in the same tables: each writer either refuses
// them, or does what is said here. A new one turns this red: decide what it
// does with them, then add it.
// Run with:  npx tsx scripts/tests/campaign-writers-guard.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** file → [writes to campaigns, writes to contacts]. */
const KNOWN: Record<string, [number, number]> = {
  // The dashboard's: one of the app's is refused (lib/campaigns/managed-campaign.ts).
  "app/api/dashboard/campaigns/route.ts": [1, 0], // makes one: never with the app's mark
  "app/api/dashboard/campaigns/[id]/route.ts": [2, 0],
  "app/api/dashboard/campaigns/[id]/status/route.ts": [1, 1],
  "app/api/dashboard/campaigns/[id]/contacts/route.ts": [0, 1],
  "app/api/dashboard/campaigns/[id]/test-call/route.ts": [0, 2],
  // The app's own.
  "lib/call-centres-api/campaign-writes.ts": [3, 0],
  "lib/call-centres-api/campaign-brake.ts": [3, 0],
  "lib/call-centres-api/dial-check.ts": [5, 2], // pauses, and counts wrong texts: its own keys of the window only; only contacts it claimed
  "lib/call-centres-api/check-turn.ts": [1, 3], // counts timeouts: its own key of the window only; only contacts of its turn
  // The dialler's: it takes none of the app's campaigns, their shared hours are empty.
  "lib/campaigns/claim.ts": [0, 2],
  "lib/campaigns/dispatch.ts": [0, 3], // only contacts it claimed
  "lib/campaigns/release.ts": [1, 1], // ends a running campaign with nobody left, no other column
  // A call's progress and result.
  "app/api/agent/campaign-progress/route.ts": [0, 1],
  "app/api/agent/campaign-result/route.ts": [0, 2],
};

const writes = (text: string, table: string, name: string) =>
  [
    new RegExp(`\\.(insert|update|delete)\\(\\s*(\\w+\\.)?${table}\\s*\\)`, "g"),
    new RegExp(`\\b(UPDATE(\\s+ONLY)?|INSERT\\s+INTO|DELETE\\s+FROM|MERGE\\s+INTO|TRUNCATE(\\s+TABLE)?)\\s+("?public"?\\.)?"?${name}"?(?![\\w"])`, "gi"),
    new RegExp(`\\b(UPDATE|INTO|FROM)\\s+\\$\\{\\s*(\\w+\\.)?${table}\\s*\\}\\s*(SET|\\(|VALUES)`, "gi"),
  ].reduce((n, pattern) => n + (text.match(pattern)?.length ?? 0), 0);

// The patterns see each way of writing, and no reading.
for (const text of ["db.update(campaigns)", "tx\n.delete( schema.campaigns )", "UPDATE campaigns c", 'insert into "campaigns" (', "UPDATE ${campaigns} SET"]) assert.equal(writes(text, "campaigns", "campaigns"), 1, text);
for (const text of ["db.select().from(campaigns)", "FROM campaigns c", "UPDATE campaigns_old", "FROM ${campaigns} WHERE"]) assert.equal(writes(text, "campaigns", "campaigns"), 0, text);

const found: Record<string, [number, number]> = {};
for (const root of ["app", "lib", "components", "scripts"]) {
  for (const entry of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    const file = join(root, entry);
    // Under scripts, what runs in production is .mjs; the rest is tests and local checks.
    if (file.startsWith("scripts/tests/") || !(root === "scripts" ? /\.mjs$/ : /\.(tsx?|mjs)$/).test(file)) continue;
    const text = readFileSync(file, "utf8");
    const n: [number, number] = [writes(text, "campaigns", "campaigns"), writes(text, "campaignContacts", "campaign_contacts")];
    if (n[0] + n[1] > 0) found[file] = n;
  }
}
assert.deepEqual(found, KNOWN);
console.log("ALL CAMPAIGN-WRITERS-GUARD TESTS PASSED");

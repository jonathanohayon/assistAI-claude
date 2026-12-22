// What a reception account reads (calendar, orders, sheets, digest) is in ITS
// zone: none of these files names Israel's on its own, each asks
// accountTimeZone. lib/reminders.ts and the reminders' job are not listed:
// they still say Israel's time until the night rule PR.
// Run with:  npx tsx scripts/tests/reception-zone-readers.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const FILES = [
  "app/api/calendar/cancel/route.ts",
  "app/api/calls/end/route.ts",
  "app/api/dashboard/calendar/route.ts",
  "app/api/dashboard/orders/route.ts",
  "app/api/orders/record/route.ts",
  "app/api/sheets/call-log/route.ts",
  "app/api/sheets/contact/route.ts",
  "lib/sync-tenant.ts",
];
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
const fixedZone = (s: string) => /Asia\/Jerusalem|JERUSALEM_TZ|DEFAULT_TIME_ZONE/.test(code(s));

assert.ok(fixedZone('const f = { timeZone: "Asia/Jerusalem" };'), "probe");
assert.ok(!fixedZone('// "Asia/Jerusalem"\nconst f = 1;'), "probe: comments do not count");
for (const f of FILES) {
  const src = readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
  assert.ok(!fixedZone(src), `${f}: no zone of its own`);
  assert.match(code(src), /accountTimeZone\(\{/, `${f}: asks the account's`);
}
console.log("reception-zone-readers: ok");

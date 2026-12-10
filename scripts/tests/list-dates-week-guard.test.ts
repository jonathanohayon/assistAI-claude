// list-dates must be able to return a WHOLE WEEK.
//
// The voice worker answers « quels jours avez-vous de la place cette semaine /
// la semaine prochaine ? » by calling POST /api/calendar/list-dates with
// `after` = the range's first day and `count` = 10, then keeping only the dates
// inside the 7-day range. That is complete only while:
//   - LIST_DATES_MAX ≥ 7: a 7-day range has at most 7 open dates, and `count`
//     is clamped to LIST_DATES_MAX (app/api/calendar/list-dates/route.ts);
//   - LIST_DATES_HORIZON_DAYS ≥ 14: "next week" can start up to 7 days ahead
//     and lasts 7 days, and the route never looks past the horizon;
//   - `after` is INCLUSIVE: the day list starts AT `after` (the week's first
//     day is never dropped).
// Lowering either bound, or making `after` exclusive, would silently truncate
// weeks on calls: this test fails first.
//
// Run with: npx tsx scripts/tests/list-dates-week-guard.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

async function main() {
  const { LIST_DATES_MAX, LIST_DATES_HORIZON_DAYS, addDaysIso } = await import("../../lib/calendar-conflict");

  assert.ok(LIST_DATES_MAX >= 7, `LIST_DATES_MAX must stay ≥ 7 (a whole week), got ${LIST_DATES_MAX}`);
  assert.ok(LIST_DATES_HORIZON_DAYS >= 14, `LIST_DATES_HORIZON_DAYS must stay ≥ 14 (next week ends ≤ 13 days ahead), got ${LIST_DATES_HORIZON_DAYS}`);
  console.log(`ok: LIST_DATES_MAX ${LIST_DATES_MAX} ≥ 7, LIST_DATES_HORIZON_DAYS ${LIST_DATES_HORIZON_DAYS} ≥ 14`);

  // `after` is INCLUSIVE: the route's day list starts at `after` itself (i = 0).
  // Behaviour of the helper it uses, then the route's exact construction.
  assert.equal(addDaysIso("2026-12-13", 0), "2026-12-13", "day 0 is `after` itself");
  const src = readFileSync(join(__dirname, "..", "..", "app/api/calendar/list-dates/route.ts"), "utf8");
  assert.match(
    src,
    /Array\.from\(\{ length: LIST_DATES_HORIZON_DAYS \}, \(_, i\) => addDaysIso\(first, i\)\)/,
    "the day list is built from `first` at offset 0 (inclusive)",
  );
  assert.match(src, /const first = afterDate \?\? /, "`first` is `after` itself when given");
  console.log("ok: `after` is inclusive (the day list starts at `after`, offset 0)");

  console.log("\nALL LIST-DATES WEEK GUARD TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

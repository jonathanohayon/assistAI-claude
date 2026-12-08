// The wire inventory (W1): every tenant-reachable path that sent exception /
// upstream text, as found on web main a46687d (wire step 1 inventory), with
// its status. scripts/tests/wire-words.test.ts drives each one through its
// error path and checks the bytes on the wire against scripts/wire-words.mjs.
//
//   fixed          → its wire bytes must carry NO listed word (green).
//   known_failure  → its wire bytes DO carry a listed word today. If one
//                    stops leaking, the harness goes red until the entry is
//                    moved to "fixed" here: the list shrinks deliberately.
//
// The source scan (same test) lists every route file that sends e.message /
// String(e) / an upstream body: a file outside `files` below fails it.

export type WireStatus = "fixed" | "known_failure";

export type WireEntry = {
  /** The inventory number (wire step 1). */
  n: number;
  status: WireStatus;
  /** file:line of the leak (main a46687d). */
  where: string;
  /** Route files this entry covers (repo-relative): the source scan's allow-list. */
  files: string[];
};

export const WIRE_INVENTORY: WireEntry[] = [
  { n: 1, status: "known_failure", where: "app/api/dashboard/scan-website/route.ts:93-99 + lib/knowledge/learn.ts:59,85-86", files: ["app/api/dashboard/scan-website/route.ts"] },
  { n: 2, status: "known_failure", where: "app/api/session/route.ts:141-146; :283, :288 → sessionError :327-328", files: ["app/api/session/route.ts"] },
  {
    n: 3,
    status: "known_failure",
    where: "app/api/calendar/{book :160-174,:222-231; cancel :65-74; find :79-82; availability :82-85; reschedule :203-206}, app/api/sheets/contact :137-146",
    files: [
      "app/api/calendar/book/route.ts",
      "app/api/calendar/cancel/route.ts",
      "app/api/calendar/find/route.ts",
      "app/api/calendar/availability/route.ts",
      "app/api/calendar/reschedule/route.ts",
      "app/api/sheets/contact/route.ts",
    ],
  },
  { n: 4, status: "fixed", where: "app/api/dashboard/calendar/route.ts PUT :137-142, DELETE :174-179", files: ["app/api/dashboard/calendar/route.ts"] },
  { n: 5, status: "known_failure", where: "app/api/google/calendars/route.ts:47-52", files: ["app/api/google/calendars/route.ts"] },
  { n: 6, status: "known_failure", where: "app/api/dashboard/sheets/route.ts:179-181", files: ["app/api/dashboard/sheets/route.ts"] },
  { n: 7, status: "known_failure", where: "app/api/dashboard/sync-now/route.ts:65 (errors[] from lib/sync-tenant.ts:137,151,201)", files: ["app/api/dashboard/sync-now/route.ts"] },
  { n: 8, status: "known_failure", where: "app/api/dashboard/hyp/create-payment/route.ts:212-214", files: ["app/api/dashboard/hyp/create-payment/route.ts"] },
  { n: 9, status: "known_failure", where: "app/api/dashboard/campaigns/[id]/test-call/route.ts:110-118", files: ["app/api/dashboard/campaigns/[id]/test-call/route.ts"] },
  { n: 10, status: "known_failure", where: "app/api/dashboard/campaigns/[id]/import/route.ts:97-101", files: ["app/api/dashboard/campaigns/[id]/import/route.ts"] },
  { n: 11, status: "known_failure", where: "app/api/dashboard/campaigns/learn/route.ts:57-61", files: ["app/api/dashboard/campaigns/learn/route.ts"] },
  { n: 12, status: "fixed", where: "app/api/onboarding/search/route.ts:27-31", files: ["app/api/onboarding/search/route.ts"] },
  { n: 13, status: "fixed", where: "app/api/onboarding/provision/route.ts :108-118, :236-249, :251-266", files: ["app/api/onboarding/provision/route.ts"] },
  { n: 14, status: "fixed", where: "app/api/onboarding/profile/route.ts:72-74", files: ["app/api/onboarding/profile/route.ts"] },
  { n: 15, status: "fixed", where: "app/api/onboarding/google/callback/route.ts:121-131", files: ["app/api/onboarding/google/callback/route.ts"] },
  { n: 16, status: "fixed", where: "app/api/dashboard/events/route.ts:21-106 → app/[locale]/dashboard/logs/logs-view.tsx (stored events)", files: ["app/api/dashboard/events/route.ts"] },
];

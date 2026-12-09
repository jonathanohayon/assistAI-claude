// The agent calendar / sheets routes after W2: the WORKER (internal secret)
// gets byte-identical responses to main 3718869 on every case, success and
// each error; a TENANT SESSION gets the same bytes except where the route
// failed on Google (5xx), where it gets the fixed code and nothing of the
// upstream text (lib/api/safe-error.ts agentRouteErrorResponse).
//
// Why: these routes are on the CALL PATH. The worker's tool code reads their
// bodies (tools/calendar.ts makePost), so W2 must not change one byte of what
// it gets (VP / PM, 09/12).
//
// The fixture scripts/tests/fixtures/agent-routes-worker-bytes.main-3718869.json
// is RECORDED FROM MAIN'S CODE: scripts/agent-routes-worker-bytes-record.sh
// checks out the pinned SHA in a throw-away worktree (removed by trap), runs
// THIS file there with RECORD_FIXTURE_TO=<path>, and writes the fixture here.
//
// The handlers run for real, outside Next (the calendar-anon-401 seam): the
// session reader and the DB lookups are swapped through lib/google.ts
// `agentCallerDeps`, the tenant's Google clients are in-memory fakes (one
// API can be made to throw a googleapis-shaped error), outbound HTTP is
// blocked. No DB, no network.
//
// Run with:  npx tsx scripts/tests/agent-routes-worker-bytes.test.ts

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";

import { NextRequest } from "next/server";

const SECRET = "test-internal-secret";
process.env.INTERNAL_SECRET = SECRET;
delete process.env.DATABASE_URL;

// Frozen clock (2029-12-03 10:00 UTC); the test dates are in 2030.
const FIXED = Date.UTC(2029, 11, 3, 10, 0, 0);
const RealDate = Date;
class FixedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(FIXED);
    else super(...(args as [number]));
  }
  static now() {
    return FIXED;
  }
}
globalThis.Date = FixedDate as DateConstructor;

const outbound: string[] = [];
const block = (mod: typeof http | typeof https, proto: string) => {
  const deny = ((...args: unknown[]) => {
    const a = args[0] as { hostname?: string; host?: string } | string | URL;
    const host = typeof a === "string" ? a : a instanceof URL ? a.host : (a?.hostname ?? a?.host ?? "?");
    outbound.push(`${proto}${host}`);
    throw new Error(`outbound request blocked in test: ${proto}${host}`);
  }) as typeof http.request;
  mod.request = deny;
  mod.get = deny as unknown as typeof http.get;
};
block(http, "http://");
block(https, "https://");
globalThis.fetch = (async (input: unknown) => {
  outbound.push(`fetch:${String(input)}`);
  throw new Error(`outbound fetch blocked in test: ${String(input)}`);
}) as typeof fetch;

/** googleapis-shaped failures (GaxiosError: message + response). Mock text. */
const FAILURES = {
  // A revoked / expired refresh token.
  invalid_grant: () =>
    Object.assign(new Error("invalid_grant"), { response: { status: 400, data: { error: "invalid_grant", error_description: "Token has been expired or revoked." } } }),
  // The API disabled in the project (names Google, a project id, an env var).
  api_disabled: () =>
    Object.assign(
      new Error("Google Calendar API has not been used in project 123456789 before or it is disabled (GOOGLE_CLIENT_SECRET)."),
      { response: { status: 403, data: { error: { code: 403, status: "PERMISSION_DENIED", errors: [{ reason: "accessNotConfigured" }] } } } },
    ),
} as const;
type FailureName = keyof typeof FAILURES;

/** In-memory Google clients for one tenant; `failOn` makes that API throw. */
function fakeGoogle(userId: string, failOn: { api: string; failure: FailureName } | null) {
  const rec = (api: string, data: unknown) => async () => {
    if (failOn && failOn.api === api) throw FAILURES[failOn.failure]();
    return { data };
  };
  const existing = {
    id: "evt-1",
    summary: "RDV — Mock Client",
    description: "Rendez-vous\nTel : +15555550123",
    start: { dateTime: "2030-01-07T11:00:00+02:00" },
    end: { dateTime: "2030-01-07T11:30:00+02:00" },
  };
  const calendar = {
    events: {
      list: rec("calendar.events.list", { items: [existing] }),
      insert: rec("calendar.events.insert", { id: "evt-new", htmlLink: "https://calendar.example.test/evt-new" }),
      get: rec("calendar.events.get", existing),
      patch: rec("calendar.events.patch", { ...existing, id: "evt-1" }),
      delete: rec("calendar.events.delete", {}),
    },
  };
  const sheets = {
    spreadsheets: {
      get: rec("sheets.spreadsheets.get", { sheets: [{ properties: { title: "Clients", sheetId: 11 } }] }),
      batchUpdate: rec("sheets.spreadsheets.batchUpdate", { replies: [] }),
      values: {
        get: rec("sheets.spreadsheets.values.get", { values: [["Nom", "Téléphone"], ["Mock Client", "'+15555550123", "", "first", "01/12/2029", "01/12/2029"]] }),
        update: rec("sheets.spreadsheets.values.update", {}),
        append: rec("sheets.spreadsheets.values.append", {}),
      },
    },
  };
  return { calendar, sheets, calendarId: `cal-${userId}`, sheetId: `sheet-${userId}`, timeZone: null, site: "reception" };
}

const PHONE_OK = "+15555550100";
const PHONE_NO_GOOGLE = "+15555550101";
const USER_OK = "user-worker-mock";
const USER_NO_GOOGLE = "user-no-google-mock";
const SESSION_USER = "user-session-mock";
const DATE = "2030-01-07";

type Case = {
  key: string;
  mod: string;
  route: string;
  body: Record<string, unknown>;
  /** Default: the worker dials PHONE_OK; "unknown" / "no_google" pick the refusal paths. */
  tenant?: "ok" | "unknown" | "no_google";
  failOn?: { api: string; failure: FailureName };
};
const M = {
  availability: "../../app/api/calendar/availability/route",
  book: "../../app/api/calendar/book/route",
  find: "../../app/api/calendar/find/route",
  cancel: "../../app/api/calendar/cancel/route",
  reschedule: "../../app/api/calendar/reschedule/route",
  contact: "../../app/api/sheets/contact/route",
};
const BOOK = { name: "Mock Client", phone: "+15555550123", date: DATE, time: "14:00", duration: 30 };
const RESCHED = { eventId: "evt-1", newDate: DATE, newTime: "15:00" };
const CONTACT = { name: "Mock Client", phone: "+15555550123", notes: "second" };

const CASES: Case[] = [];
const add = (route: string, mod: string, label: string, body: Record<string, unknown>, extra: Partial<Case> = {}) =>
  CASES.push({ key: `${route} :: ${label}`, mod, route, body, ...extra });
// Each route: success, validation, unknown tenant, no Google, and every Google call failing (both failures).
const routes: Array<[string, string, Record<string, unknown>, Array<[string, Record<string, unknown>]>, string[]]> = [
  ["calendar/availability", M.availability, { date: DATE, duration: 30 }, [["no date", {}], ["bad date", { date: "2030-02-30" }]], ["calendar.events.list"]],
  [
    "calendar/book",
    M.book,
    BOOK,
    [
      ["missing fields", { name: "Mock Client" }],
      ["bad date", { ...BOOK, date: "2030-02-30" }],
      ["past slot", { ...BOOK, date: "2029-12-01" }],
      ["conflict", { ...BOOK, time: "11:00" }],
    ],
    ["calendar.events.list", "calendar.events.insert"],
  ],
  ["calendar/find", M.find, { phone: "+15555550123" }, [["no phone", {}], ["bad date", { phone: "+15555550123", date: "2030-13-01" }]], ["calendar.events.list"]],
  ["calendar/cancel", M.cancel, { eventId: "evt-1" }, [["no eventId", {}]], ["calendar.events.get", "calendar.events.delete"]],
  [
    "calendar/reschedule",
    M.reschedule,
    RESCHED,
    [
      ["missing fields", { eventId: "evt-1" }],
      ["bad date", { ...RESCHED, newDate: "2030-02-30" }],
      ["past slot", { ...RESCHED, newDate: "2029-12-01" }],
      ["conflict", { ...RESCHED, newTime: "11:00", eventId: "evt-other" }],
    ],
    ["calendar.events.get", "calendar.events.list", "calendar.events.patch"],
  ],
  ["sheets/contact", M.contact, CONTACT, [["missing fields", { name: "Mock Client" }]], ["sheets.spreadsheets.get", "sheets.spreadsheets.values.get", "sheets.spreadsheets.values.update"]],
];
for (const [route, mod, ok, invalid, apis] of routes) {
  add(route, mod, "success", ok);
  for (const [label, body] of invalid) add(route, mod, label, body);
  add(route, mod, "unknown tenant", ok, { tenant: "unknown" });
  add(route, mod, "no google", ok, { tenant: "no_google" });
  for (const api of apis) for (const failure of Object.keys(FAILURES) as FailureName[]) add(route, mod, `${api} throws ${failure}`, ok, { failOn: { api, failure } });
}

type Caller = "worker" | "session";
type Captured = { status: number; bytes: string };

async function main() {
  const google = await import("../../lib/google");
  const deps = google.agentCallerDeps as unknown as Record<string, unknown>;
  let sessionUser: string | null = null;
  let current: Case | null = null;
  deps.auth = async () => (sessionUser ? { user: { id: sessionUser }, expires: "2099-01-01T00:00:00.000Z" } : null);
  deps.emailVerified = async () => true;
  deps.resolveTenantByPhone = async (phone: string) =>
    phone === PHONE_OK ? { user: { id: USER_OK } } : phone === PHONE_NO_GOOGLE ? { user: { id: USER_NO_GOOGLE } } : null;
  deps.getTenantGoogleClients = async (userId: string) => {
    if (userId === USER_NO_GOOGLE) return null;
    if (userId === SESSION_USER && current?.tenant === "no_google") return null;
    return userId === USER_OK || userId === SESSION_USER ? fakeGoogle(userId, current?.failOn ?? null) : null;
  };

  async function run(c: Case, caller: Caller): Promise<Captured> {
    current = c;
    sessionUser = caller === "session" ? SESSION_USER : null;
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (caller === "worker") {
      headers["x-internal-secret"] = SECRET;
      headers["x-tenant-phone"] = c.tenant === "unknown" ? "+15555550199" : c.tenant === "no_google" ? PHONE_NO_GOOGLE : PHONE_OK;
    }
    const { POST } = await import(c.mod);
    const res: Response = await POST(new NextRequest(`https://example.test/api/${c.route}`, { method: "POST", headers, body: JSON.stringify(c.body) }));
    return { status: res.status, bytes: await res.text() };
  }

  const got: Record<string, Captured> = {};
  for (const c of CASES) {
    got[`${c.key} :: worker`] = await run(c, "worker");
    // A session has no "unknown tenant" (it is its own tenant).
    if (c.tenant !== "unknown") got[`${c.key} :: session`] = await run(c, "session");
  }

  if (process.env.RECORD_FIXTURE_TO) {
    writeFileSync(process.env.RECORD_FIXTURE_TO, JSON.stringify(got, null, 2) + "\n");
    console.log(`recorded ${Object.keys(got).length} responses to ${process.env.RECORD_FIXTURE_TO}`);
    return;
  }

  const fixturePath = path.join(__dirname, "fixtures", "agent-routes-worker-bytes.main-3718869.json");
  assert.ok(existsSync(fixturePath), "fixture missing: run scripts/agent-routes-worker-bytes-record.sh");
  const main3718869 = JSON.parse(readFileSync(fixturePath, "utf8")) as Record<string, Captured>;
  assert.deepEqual(Object.keys(got).sort(), Object.keys(main3718869).sort(), "the same cases as recorded on main");

  const { wireWords } = await import("../wire-words.mjs");
  let workerSame = 0;
  let sessionCoded = 0;
  for (const [k, now] of Object.entries(got)) {
    const before = main3718869[k];
    if (k.endsWith(":: worker")) {
      // (A) the worker: byte-identical to main, every case.
      assert.deepEqual(now, before, `worker bytes changed: ${k}`);
      workerSame++;
      continue;
    }
    if (before.status >= 500) {
      // The tenant session on a Google failure: the fixed code, no upstream word.
      const code = k.startsWith("sheets/contact") ? "internal" : "calendar_unavailable";
      assert.equal(now.status, before.status, `session status kept: ${k}`);
      assert.equal(now.bytes, JSON.stringify({ error: code }), `session gets the code: ${k}`);
      assert.deepEqual(wireWords(now.bytes), [], `session: no listed word: ${k}`);
      sessionCoded++;
    } else {
      assert.deepEqual(now, before, `session bytes changed on a non-failure case: ${k}`);
    }
  }

  // The fixture really covers the failures: main sent Google's text to BOTH callers.
  const mainWorker5xx = Object.entries(main3718869).filter(([k, v]) => k.endsWith(":: worker") && v.status >= 500);
  assert.ok(mainWorker5xx.length >= 20, `only ${mainWorker5xx.length} worker failure cases`);
  for (const [k, v] of mainWorker5xx) {
    // Probe: the word list sees the upstream text in main's (and the worker's) bytes.
    if (k.includes("api_disabled")) assert.ok((wireWords(v.bytes) as string[]).includes("google"), `probe: main's bytes carry Google's text: ${k}`);
  }
  assert.ok(sessionCoded >= 20, `only ${sessionCoded} session failure cases`);
  assert.equal(got["calendar/book :: success :: worker"].status, 200);
  assert.deepEqual(outbound, [], `outbound requests attempted: ${outbound.join(", ")}`);
  console.log(`agent-routes-worker-bytes: ${workerSame} worker responses byte-identical to main 3718869; ${sessionCoded} session failures → the code`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

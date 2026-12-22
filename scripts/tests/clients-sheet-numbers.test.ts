// The "Clients" tab: one client = one row, however their number is written.
// The real contact route and the real calendar copy (lib/sync-tenant.ts), on
// an in-memory sheet and calendar.
// Made-up names and numbers only; any outbound request is blocked.
// Run with:  npx tsx scripts/tests/clients-sheet-numbers.test.ts

import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";

import { NextRequest } from "next/server";

process.env.INTERNAL_SECRET = "test-internal-secret";
delete process.env.DATABASE_URL;
const deny = (() => {
  throw new Error("outbound request blocked in test");
}) as never;
http.request = https.request = http.get = https.get = globalThis.fetch = deny;

async function main() {
  const google = await import("../../lib/google");
  const sheet = await import("../../lib/clients-sheet");
  const { POST } = await import("../../app/api/sheets/contact/route");
  const deps = google.agentCallerDeps as unknown as Record<string, unknown>;

  let rows: string[][] = [];
  let ruleReads = 0;
  // As Google does: a leading apostrophe forces text and isn't read back.
  const stored = (r: string[]) => r.map((c) => String(c ?? "").replace(/^'/, ""));
  const sheets = {
    spreadsheets: {
      get: async () => ({ data: { sheets: [{ properties: { title: "Clients", sheetId: 1 } }] } }),
      values: {
        get: async () => ({ data: { values: rows } }),
        update: async ({ range, requestBody }: { range: string; requestBody: { values: string[][] } }) => {
          assert.match(requestBody.values[0][1], /^'/, "the number is written as text");
          rows[Number(/!A(\d+):/.exec(range)![1]) - 1] = stored(requestBody.values[0]);
          return { data: {} };
        },
        append: async ({ requestBody }: { requestBody: { values: string[][] } }) => {
          rows.push(stored(requestBody.values[0]));
          return { data: {} };
        },
      },
    },
  };
  deps.auth = async () => null;
  deps.resolveTenantByPhone = async () => ({ user: { id: "user-mock" } });
  deps.getTenantGoogleClients = async () => ({ calendar: {}, sheets, calendarId: "cal", sheetId: "sheet" });
  const setRule = (rule: "israeli" | "unknown" | Error) => {
    ruleReads = 0;
    sheet.clientsSheetDeps.loadLocalNumberRule = async () => {
      ruleReads++;
      if (rule instanceof Error) throw rule;
      return rule;
    };
  };
  const start = (...existing: string[][]) => {
    rows = [sheet.CLIENTS_HEADERS, ...existing];
  };
  const save = async (name: string, phone: string, notes = "") => {
    const res = await POST(new NextRequest("https://example.test/api/sheets/contact", { method: "POST", headers: { "content-type": "application/json", "x-internal-secret": "test-internal-secret", "x-tenant-phone": "+15555550100" }, body: JSON.stringify({ name, phone, notes }) }));
    assert.equal(res.status, 200, await res.clone().text());
    return ((await res.json()) as { action: string }).action;
  };
  const numbers = () => rows.slice(1).map((r) => r[1]);
  const row = (name: string, phone: string) => [name, phone, "", "first", "01/01/2030", "01/01/2030"];

  // One client, two ways of writing: one row, and the number already there stays.
  setRule("israeli");
  for (const [there, given] of [["0500000123", "+972500000123"], ["+972500000123", "0500000123"], ["050-000-0123", "00972500000123"]]) {
    start(row("Mock Client", there));
    assert.equal(await save("mock  client", given, "second"), "updated", `${there} / ${given}`);
    assert.deepEqual(numbers(), [there]);
    assert.equal(rows[1][3], "first | second");
    assert.equal(rows[1][4], "01/01/2030", "first contact kept");
  }

  // Same name, another number: two clients.
  start(row("Mock Client", "0500000123"));
  assert.equal(await save("Mock Client", "0500000124"), "inserted");
  assert.deepEqual(numbers(), ["0500000123", "0500000124"]);
  // Same number, another name: two clients, as before.
  assert.equal(await save("Other Client", "0500000123"), "inserted");

  // Known limit: a French number written both ways stays two rows.
  start(row("Mock Client", "+33600000012"));
  assert.equal(await save("Mock Client", "0600000012"), "inserted");

  // A new row: 0… on an Israeli account; as given anywhere else.
  const added = async (phone: string) => {
    start();
    assert.equal(await save("Mock Client", phone), "inserted");
    return numbers()[0];
  };
  assert.equal(await added("+972 50-000-0123"), "0500000123");
  assert.equal(await added("+33600000012"), "+33600000012");
  setRule("israeli");
  assert.equal(await added("0500000123"), "0500000123");
  assert.equal(ruleReads, 0, "nothing to decide, nothing read");
  for (const rule of ["unknown", new Error("not readable")] as const) {
    setRule(rule);
    assert.equal(await added("+972500000123"), "+972500000123");
    assert.equal(await added("0600000012"), "0600000012");
  }

  // The rule is read at most once per run.
  setRule("israeli");
  const rule = sheet.accountRule("user-mock", "Asia/Jerusalem");
  assert.deepEqual(await Promise.all(["+972500000123", "+972500000124"].map((p) => sheet.newRowNumber(p, rule))), ["0500000123", "0500000124"]);
  assert.equal(ruleReads, 1);
  assert.equal(await sheet.accountRule(null, "Asia/Jerusalem")(), "unknown");
  assert.equal(ruleReads, 1);
  // ── The calendar copy, which runs by itself on every account ──
  const { syncTenantCalendarToSheet, syncTenantDeps } = await import("../../lib/sync-tenant");
  let events: { summary: string; description?: string }[] = [];
  const calendar = { events: { list: async () => ({ data: { items: events } }) } };
  syncTenantDeps.getTenantGoogleClients = (async () => ({ calendar, sheets, calendarId: "cal", sheetId: "sheet", timeZone: "Asia/Jerusalem" })) as never;
  const sync = async () => {
    const r = await syncTenantCalendarToSheet("user-mock");
    assert.deepEqual([r.ok, r.errors], [true, []]);
    return [r.scanned, r.inserted, r.updated, r.skipped];
  };
  const booking = (name: string, tel: string) => ({ summary: `RDV Paris — ${name}`, description: `Soin\nTel : ${tel}\nEmail : client@example.test` });
  /** All but the last column, the time of the last update. */
  const kept = () => rows.map((r) => r.slice(0, 5));
  const NOTE = "Sync depuis Calendar";

  setRule("israeli");
  for (const [there, inEvent] of [["0500000123", "+972500000123"], ["+972500000123", "0500000123"]]) {
    start(row("Mock Client", there));
    events = [booking("Mock Client", inEvent)];
    assert.deepEqual(await sync(), [1, 0, 1, 0]);
    assert.deepEqual(kept().slice(1), [["Mock Client", there, "client@example.test", `first | ${NOTE}`, "01/01/2030"]]);
    const once = kept();
    assert.deepEqual(await sync(), [1, 0, 1, 0]);
    assert.deepEqual(kept(), once, "a second run adds nothing, its note included");
  }

  // From an empty sheet: two bookings of one client, another client of the same name, one event with no number.
  start();
  events = [booking("Mock Client", "+972500000123"), booking("Mock Client", "0500000123"), booking("Mock Client", "0500000124"), { summary: "Lunch" }];
  assert.deepEqual(await sync(), [4, 2, 1, 1]);
  assert.deepEqual(numbers(), ["0500000123", "0500000124"]);
  assert.deepEqual(rows.slice(1).map((r) => r[3]), [NOTE, NOTE]);
  const once = kept();
  assert.deepEqual(await sync(), [4, 0, 3, 1]);
  assert.deepEqual(kept(), once);

  // Not an Israeli account: every number as given.
  setRule("unknown");
  start();
  events = [booking("Mock Client", "+972500000123"), booking("Other Client", "0600000012")];
  assert.deepEqual(await sync(), [2, 2, 0, 0]);
  assert.deepEqual(numbers(), ["+972500000123", "0600000012"]);
  console.log("clients-sheet-numbers: ok");
}
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

// POST /api/calendar/find compares whole phone numbers. The handler runs for
// real, outside Next, as the worker; Google is an in-memory fake that records
// every call; any outbound request is blocked. Made-up numbers only.
// Run with:  npx tsx scripts/tests/calendar-find-numbers.test.ts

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

const start = { dateTime: "2030-03-02T11:00:00+02:00" };
const ev = (id: string, description?: string) => ({ id, summary: `RDV ${id}`, description, start, end: start, location: "not returned" });
const EVENTS = [
  ev("local", "Rendez-vous\nTel : 0500000123"),
  ev("intl", "Rendez-vous\nTel : +972500000456"),
  ev("french", "Rendez-vous\nTel : +33600000012"),
  ev("typed", "Sam 050-000-0789, rappeler"),
  ev("longer", "dossier 0500000123456"),
  ev("noted", "Avec Sam 0500000999\nTel : 0500000321"),
  ev("none"),
];

async function main() {
  const google = await import("../../lib/google");
  const deps = google.agentCallerDeps as unknown as Record<string, unknown>;
  let reads = 0;
  deps.auth = async () => null;
  deps.resolveTenantByPhone = async () => (reads++, { user: { id: "user-mock" } });
  deps.getTenantGoogleClients = async () => (reads++, { calendar: { events: { list: async () => (reads++, { data: { items: EVENTS } }) } }, sheets: {}, calendarId: "cal", sheetId: null });
  const { POST } = await import("../../app/api/calendar/find/route");
  const find = async (phone: unknown) => {
    reads = 0;
    const res = await POST(new NextRequest("https://example.test/api/calendar/find", { method: "POST", headers: { "content-type": "application/json", "x-internal-secret": "test-internal-secret", "x-tenant-phone": "+15555550100" }, body: JSON.stringify({ phone }) }));
    return { status: res.status, body: (await res.json()) as { error?: string; message?: string; events?: { eventId: string }[] } };
  };
  const ids = async (phone: string) => {
    const r = await find(phone);
    assert.equal(r.status, 200, phone);
    return r.body.events!.map((e) => e.eventId);
  };

  // Either form finds either form.
  for (const p of ["0500000123", "+972500000123", "050-000-0123"]) assert.deepEqual(await ids(p), ["local"], p);
  for (const p of ["0500000456", "+972 50 000 0456"]) assert.deepEqual(await ids(p), ["intl"], p);
  assert.deepEqual(await ids("+33 6 00 00 00 12"), ["french"]);
  assert.deepEqual(await ids("0600000012"), [], "a French number is compared in full");
  assert.deepEqual(await ids("0500000789"), ["typed"], "typed by the owner, no Tel line");
  assert.deepEqual(await ids("0500000321"), ["noted"]);
  for (const p of ["0500000999", "0000123", "500000123", "0123456", "+15555550123"]) assert.deepEqual(await ids(p), [], p);

  // Not a whole number: refused before anything is read.
  for (const p of ["unknown", "anonymous", " ", "0123", "5", "+972", 500000123, { a: 1 }, ["0500000123"], true]) {
    const r = await find(p);
    assert.equal(r.status, 400, JSON.stringify(p));
    assert.equal(r.body.error, "phone_incomplete");
    assert.match(r.body.message ?? "", /numéro de téléphone complet/);
    assert.equal(r.body.events, undefined);
    assert.equal(reads, 0, `${JSON.stringify(p)}: nothing read`);
  }
  for (const p of ["", null, undefined]) {
    const r = await find(p);
    assert.deepEqual([r.status, reads], [400, 0], String(p));
  }

  // The same four fields as before.
  const one = await find("0500000123");
  assert.deepEqual(one.body, { events: [{ eventId: "local", summary: "RDV local", start: start.dateTime, end: start.dateTime }] });
  console.log("calendar-find-numbers: ok");
}
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

// A client number written "0…" is never given a country we don't know
// (lib/local-number-rule.ts): who is reminded, what the owner is told, what
// the orders page and its Sheet export show. No Google, Twilio or database.
// Run with:  npx tsx scripts/tests/local-number-rule.test.ts

import assert from "node:assert/strict";
import * as nodeModule from "node:module";

import { NextRequest } from "next/server";

import { type ReminderDeps, type ReminderLogEvent, remindTenant } from "../../lib/appointment-reminders-run";
import { sheetPhoneToE164 } from "../../lib/contacts/loyalty-join";
import { eventsForViewer } from "../../lib/engine-visibility";
import { parsePhone, verificationMethod } from "../../lib/forwarding-test";
import { localNumberRule, type LocalNumberRule } from "../../lib/local-number-rule";
import { clientPhoneKey, visitChangeFromEvent } from "../../lib/loyalty";
import { normalizeClientPhone, parseEventContact } from "../../lib/reminders";
import type { OrdersState } from "./fixtures/orders-route/doubles";

// registerHooks (Node >= 22.15) is missing from the repo's @types/node.
type Resolve = (spec: string, ctx: unknown, next: (spec: string, ctx: unknown) => unknown) => unknown;
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: Resolve }) => void };

for (const k of Object.keys(process.env)) if (k.startsWith("TWILIO") || k.startsWith("WHATSAPP")) delete process.env[k];

const IL = "Asia/Jerusalem";
const booked = (id: string, tel: string) => ({ id, summary: "RDV A — Dana", description: `Coupe\nCentre : A\nTel : ${tel}`, start: { dateTime: "2030-01-15T08:00:00.000Z" } });

async function run(events: ReturnType<typeof booked>[], rule: LocalNumberRule) {
  const sentTo: string[] = [];
  const recorded: string[] = [];
  const logs: ReminderLogEvent[] = [];
  const deps: ReminderDeps = {
    listEvents: async () => events,
    alreadyReminded: async () => [],
    callNumber: async () => null,
    localNumbers: async () => rule,
    holdsPlace: async () => true,
    consume: async () => ({ ok: true }) as Awaited<ReturnType<ReminderDeps["consume"]>>,
    send: async (o) => (sentTo.push(o.to), { ok: true, sid: "SM" }),
    record: async (r) => void recorded.push(r.eventId),
    log: async (e) => void logs.push(e),
  };
  const counts = await remindTenant({ id: "t", primaryLanguage: "fr" }, "2030-01-15", deps);
  return { sentTo, recorded, counts, told: logs.filter((l) => l.event === "reminders_no_country_code") };
}

async function main() {
  // ── The rule ───────────────────────────────────────────────────────────
  for (const [zone, numbers, rule] of [
    [IL, [], "israeli"],
    [IL, ["+97230000000"], "israeli"],
    [IL, ["+97230000000", "+15550001000"], "israeli"], // +1 doesn't count
    [IL, ["+33100000000"], "unknown"],
    [IL, ["+97230000000", "+33 1 00 00 00 00"], "unknown"],
    ["Europe/Paris", [], "unknown"],
    ["Europe/Paris", ["+97230000000"], "unknown"],
    ["America/New_York", ["+15550001000"], "unknown"],
  ] as const) assert.equal(localNumberRule(zone, numbers), rule, `${zone} ${numbers}`);

  // ── Reading a number ───────────────────────────────────────────────────
  assert.equal(normalizeClientPhone("050-000-0000", "israeli"), "+972500000000");
  assert.equal(normalizeClientPhone("06 00 00 00 00", "unknown"), null);
  // To send on an Israeli account: only a surely Israeli number is completed.
  assert.equal(normalizeClientPhone("03-000-0000", "israeli"), "+97230000000");
  for (const raw of ["06 00 00 00 00", "07 00 00 00 00", "077-000-0000", "01 00 00 00 00", "050 000 000"]) {
    assert.equal(normalizeClientPhone(raw, "israeli"), null, raw);
    assert.equal(normalizeClientPhone(raw, "compared"), `+972${raw.replace(/\D/g, "").slice(1)}`, `${raw}: a comparison still finds it`);
  }
  // No "+" and under 11 digits (a US number is written with 10): no country in it, on any account. From 11 on, as before.
  for (const rule of ["israeli", "unknown"] as const) {
    assert.equal(normalizeClientPhone("50-000-0123", rule), null);
    assert.equal(normalizeClientPhone("(555) 010-0123", rule), null, "US, without its 1");
    assert.equal(normalizeClientPhone("1 555 010 0123", rule), "+15550100123");
    assert.equal(normalizeClientPhone("97230000000", rule), "+97230000000");
    assert.equal(normalizeClientPhone("33600000000", rule), "+33600000000");
    assert.equal(normalizeClientPhone("+45 00 00 00 00", rule), "+4500000000", "with its \"+\": as given");
    const short = await run([booked("a", "500000123"), booked("b", "33600000003"), booked("c", "12345"), booked("d", "555 010 0123")], rule);
    assert.deepEqual([short.sentTo, short.counts.noCountry, short.told.map((l) => l.metadata)], [["+33600000003"], 2, [{ count: 2 }]], "their owner is told");
  }
  assert.equal(normalizeClientPhone("500000123", "compared"), "+500000123", "comparisons: as before");
  for (const rule of ["israeli", "unknown", "compared"] as const) {
    assert.equal(normalizeClientPhone("+33 6 00 00 00 00", rule), "+33600000000");
    assert.equal(normalizeClientPhone("0033600000000", rule), "+33600000000", "00… has its country");
  }

  // ── The zero after the country code ────────────────────────────────────
  for (const rule of ["israeli", "unknown", "compared"] as const) {
    for (const raw of ["+33 (0)6 00 00 00 00", "+33(0)600000000", "0033 (0)6 00 00 00 00", "(+33) (0)6 00 00 00 00"])
      assert.equal(normalizeClientPhone(raw, rule), "+33600000000", `${raw} (${rule})`);
    assert.equal(normalizeClientPhone("+972 (0)50-000-0000", rule), "+972500000000");
  }
  // To send: a wrong number is refused, never repaired. A comparison reads it as before.
  for (const [raw, compared] of [
    ["+33 06 00 00 00 00", "+330600000000"],
    ["0033 06 00 00 00 00", "+330600000000"],
    ["330600000000", "+330600000000"],
    ["+33 6 00 00 00", "+336000000"],
    ["+44 (0)20 0000 0000", "+4402000000000"],
  ] as const) {
    for (const rule of ["israeli", "unknown"] as const) {
      assert.equal(normalizeClientPhone(raw, rule), null, raw);
      const r = await run([booked("a", raw)], rule);
      assert.deepEqual([r.sentTo, r.recorded, r.counts.noCountry, r.told.length], [[], [], 1, 1], `${raw}: not sent, its owner is told`);
    }
    assert.equal(normalizeClientPhone(raw, "compared"), compared, raw);
  }
  const zero = await run([booked("a", "+33 (0)6 00 00 00 03")], "unknown");
  assert.deepEqual([zero.sentTo, zero.told.length], [["+33600000003"], 0], "reminded on the right number");

  // ── Who is reminded ────────────────────────────────────────────────────
  const calendar = [booked("a", "06 00 00 00 01"), booked("b", "0600000001"), booked("c", "0600000002"), booked("d", "+33600000003"), booked("e", "—")];
  const abroad = await run(calendar, "unknown");
  assert.deepEqual(abroad.sentTo, ["+33600000003"], "never a +972 number");
  assert.deepEqual(abroad.recorded, ["d"], "not recorded: reminded once the number is corrected");
  assert.equal(abroad.counts.noCountry, 3);
  assert.equal(abroad.counts.skipped, 4);
  assert.deepEqual(abroad.told.map((l) => [l.userId, l.level, l.message, l.metadata]), [["t", "warn", "reminders_no_country_code", { count: 2 }]], "one event, one per number, no number in it");
  const israeli = await run([booked("a", "050-000-0000")], "israeli");
  assert.deepEqual([israeli.sentTo, israeli.told.length], [["+972500000000"], 0], "Israel: as today");
  // An Israeli account (or one that never set its zone): a number that may be French is not sent to, its owner is told.
  const mixed = await run([booked("a", "050-000-0000"), booked("b", "06 00 00 00 01"), booked("c", "07 00 00 00 02"), booked("d", "+972770000003"), booked("e", "0")], "israeli");
  assert.deepEqual(mixed.sentTo, ["+972500000000", "+972770000003"]);
  assert.deepEqual(mixed.recorded, ["a", "d"], "the others are reminded once their number is corrected");
  assert.equal(mixed.counts.noCountry, 2);
  assert.deepEqual(mixed.told.map((l) => l.metadata), [{ count: 2 }]);
  assert.equal((await run([booked("d", "+33600000003")], "unknown")).told.length, 0, "nothing missed: no event");
  assert.equal((await run([booked("z", "0")], "unknown")).told.length, 0, "not a number: nothing to correct");

  // ── What the owner reads ───────────────────────────────────────────────
  const row = (metadata: unknown) => ({ id: "1", event: "reminders_no_country_code", level: "warn", message: "reminders_no_country_code", metadata });
  const [seen] = eventsForViewer([row({ count: 2, phone: "0600000001" })], false);
  assert.equal(seen.message, "Rappels non envoyés : 2. Le numéro du client n'a pas d'indicatif de pays ou est mal écrit. Corrigez-le dans le rendez-vous (ex. +33 6…, sans le 0).");
  assert.deepEqual(seen.metadata, { count: 2 });
  for (const bad of [{}, { count: 0 }, { count: "2" }, null]) assert.equal(eventsForViewer([row(bad)], false)[0].message, "Un événement a été enregistré.");

  // ── Comparisons only: today's reading on every account ─────────────────
  const visit = visitChangeFromEvent(booked("a", "0500000000"));
  assert.equal(visit?.kind === "upsert" && visit.clientPhone, "+972500000000");
  assert.equal(clientPhoneKey("0500000000"), "+972500000000");
  assert.equal(parsePhone("050-000-0000"), "+972500000000");
  assert.equal(verificationMethod("sip:0500000000@x", "+972500000000"), "diversion");
  assert.equal(sheetPhoneToE164("0500000000"), "+972500000000");

  // ── The orders page and its export, through the real route ─────────────
  assert.equal(parseEventContact({ description: "Tel : 06 00 00 00 00\nCentre : A" }, "unknown").written, "06 00 00 00 00");
  const doubles = new URL("./fixtures/orders-route/doubles.ts", import.meta.url).href;
  const doubled = new Set(["@/lib/api/auth-guards", "@/lib/api/verified-gate", "@/lib/api/site-guard", "@/lib/google", "@/lib/local-number-rule-load", "@/lib/sheets-helpers", "@/lib/tenant-sheets"]);
  registerHooks({ resolve: (spec, ctx, next) => (doubled.has(spec) ? { url: doubles, shortCircuit: true } : next(spec, ctx)) });
  const state: OrdersState = { timeZone: "Europe/Paris", numbers: [], events: [booked("a", "06 00 00 00 01"), booked("d", "+33 6 00 00 00 03"), booked("e", "12"), { ...booked("f", ""), description: "Coupe" }], sheetId: "", written: [] };
  (globalThis as unknown as { __orders: OrdersState }).__orders = state;
  const route = await import("../../app/api/dashboard/orders/route");
  const req = () => new NextRequest("http://test.local/api/dashboard/orders");
  const phones = async () => ((await (await route.GET(req())).json()) as { orders: { phone: string }[] }).orders.map((o) => o.phone);
  assert.deepEqual(await phones(), ["06 00 00 00 01", "+33600000003", "12", ""], "as written when it can't be read");
  state.sheetId = "sheet";
  assert.equal((await route.POST(req())).status, 200);
  assert.deepEqual(state.written.map((w) => [w.valueInputOption, w.values.map((v) => v[3])]), [["USER_ENTERED", ["'06 00 00 00 01", "+33600000003", "'12", ""]]], "text: Sheets would drop the 0");
  // The export never replaces existing rows.
  assert.equal(state.written[0].insertDataOption, "INSERT_ROWS", "added on new rows, never over a row written meanwhile");
  state.written = [];
  state.rows = [["12/11/2026", "10:00", "Mock", "", "2× Mock item", ""]];
  const refused = await route.POST(req());
  assert.deepEqual([refused.status, await refused.json(), state.written], [409, { error: "sheet_not_empty" }, []]);
  state.rows = [["", "", "", "", "Mock item"]];
  assert.equal((await route.POST(req())).status, 409, "one filled cell is a row");
  state.unreadable = true;
  const unread = await route.POST(req());
  assert.deepEqual([unread.status, await unread.json(), state.written], [502, { error: "sheet_unreadable" }, []]);
  state.unreadable = false;
  state.rows = [["", " "]];
  assert.deepEqual([(await route.POST(req())).status, state.written.length], [200, 1], "blank rows only: an empty tab");
  state.written = [];
  state.events = [];
  const none = await route.POST(req());
  assert.deepEqual([none.status, await none.json(), state.written], [200, { ok: true, count: 0 }, []]);
  state.sheetId = "";
  state.timeZone = null;
  state.events = [booked("a", "050-000-0000")];
  assert.deepEqual(await phones(), ["+972500000000"], "Israel: as today");
  console.log("local-number-rule: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

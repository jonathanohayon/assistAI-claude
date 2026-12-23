// Connectors B1, the pure parts: the limits parser (hard ceiling 10), the
// catalogue row additive key + the admin write gate cases (omitted =
// unchanged), the entitlement table (trial 1, paid 5, clamp, orders_closed),
// the legacy card derivation, the row view (no secret), the page assembly,
// and source guards (client-safe types, no
// secret selected, no call path reads connectors yet). C1b: the
// extra-connector price key (parser, absent = identical bytes, admin gate
// cases), canAdd.price per case, the deletable rule. Mock data only.
// Run with:  npx tsx scripts/tests/connectors.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { canAddConnector, maxConnectors } from "../../lib/connectors/entitlement";
import { connectorRowView, legacyConnectorView } from "../../lib/connectors/legacy";
import {
  DEFAULT_CONNECTOR_LIMITS,
  defaultConnectorLimits,
  HARD_MAX_CONNECTORS,
  parseConnectorLimits,
} from "../../lib/connectors/limits";
import { connectProductActive, connectorDeletable, withDeletable } from "../../lib/connectors/deletable";
import {
  DEFAULT_CONNECTOR_EXTRA_MONTHLY,
  connectorExtraMonthlyWrite,
  nextConnectorPrice,
  parseConnectorExtraMonthly,
} from "../../lib/connectors/price";
import { connectorsPageView } from "../../lib/connectors/page";
import { defaultProductCatalogue } from "../../lib/product-catalogue";
import { catalogueRowWrite, parseCatalogueRow, serializeCatalogueRow, type CatalogueRow } from "../../lib/product-catalogue-row";
import { noEngineOverrides } from "../../lib/engine-override";
import { catalogueFromStored } from "../../lib/products";

const ROOT = new URL("../../", import.meta.url).pathname;
const src = (f: string) => readFileSync(join(ROOT, f), "utf8");

// ── Limits: defaults, strict parser, hard ceiling ───────────────────────
assert.equal(HARD_MAX_CONNECTORS, 10);
// Jonathan 16/12: the free trial includes 2 agents (was 1); paid unchanged.
assert.deepEqual({ ...DEFAULT_CONNECTOR_LIMITS }, { trial: 2, paid: 5 });
assert.deepEqual(parseConnectorLimits({ trial: 1, paid: 5 }), { trial: 1, paid: 5 });
assert.deepEqual(parseConnectorLimits({ trial: 0, paid: 10 }), { trial: 0, paid: 10 });
for (const bad of [
  { trial: 1, paid: 11 },
  { trial: 11, paid: 5 },
  { trial: 1, paid: 5.5 },
  { trial: -1, paid: 5 },
  { trial: 1 },
  { trial: 1, paid: 5, extra: 2 },
  { trial: "1", paid: 5 },
  null,
  [],
  5,
]) assert.equal(parseConnectorLimits(bad), null, `refused: ${JSON.stringify(bad)}`);
console.log("ok: connector limits parser (defaults 1/5, > 10 refused)");

// ── Catalogue row: additive key, pre-B1 bytes unchanged ─────────────────
const cat = defaultProductCatalogue();
const none = noEngineOverrides();
assert.equal(serializeCatalogueRow(cat, none), JSON.stringify(cat), "no limits → the pre-B1 bytes");
assert.equal(serializeCatalogueRow(cat, none, undefined), JSON.stringify(cat));
const withLimits = serializeCatalogueRow(cat, none, { trial: 1, paid: 7 });
assert.deepEqual(parseCatalogueRow(JSON.parse(withLimits))?.connectorLimits, { trial: 1, paid: 7 }, "round trip");
assert.equal(parseCatalogueRow(JSON.parse(JSON.stringify(cat)))?.connectorLimits, undefined, "absent → not stored");
assert.equal(parseCatalogueRow({ ...cat, connectorLimits: { trial: 1, paid: 11 } }), null, "a stored 11 fails the whole row");
assert.equal(catalogueFromStored(JSON.stringify({ ...cat, connectorLimits: { trial: 1, paid: 11 } })).source, "invalid");
assert.deepEqual(catalogueFromStored(withLimits).connectorLimits, { trial: 1, paid: 7 });
assert.equal(catalogueFromStored(null).connectorLimits, undefined, "no row → defaults apply (nothing stored)");
console.log("ok: catalogue row carries connectorLimits additively; absent = pre-B1 bytes");

// ── Admin write: the four gate cases + refusals ─────────────────────────
const storedNone: CatalogueRow = { catalogue: cat, engineOverrides: none };
const storedSet: CatalogueRow = { catalogue: cat, engineOverrides: none, connectorLimits: { trial: 2, paid: 6 } };
// 1. omitted → unchanged (both when stored and when not stored)
for (const stored of [storedNone, storedSet]) {
  for (const body of [{}, { catalogue: {} }, { catalogue: { connect: { EUR: { monthly: 49 } } } }]) {
    const w = catalogueRowWrite(stored, body);
    assert.ok(w.ok);
    assert.deepEqual(w.connectorLimits, stored.connectorLimits, "omitted keeps the stored limits");
    assert.equal(w.changed, false);
  }
}
// 2. a valid value is written
const w2 = catalogueRowWrite(storedNone, { connectorLimits: { trial: 1, paid: 8 } });
assert.ok(w2.ok && w2.changed);
assert.deepEqual(w2.connectorLimits, { trial: 1, paid: 8 });
// 3. a partial patch keeps the omitted field
const w3 = catalogueRowWrite(storedSet, { connectorLimits: { paid: 9 } });
assert.ok(w3.ok);
assert.deepEqual(w3.connectorLimits, { trial: 2, paid: 9 });
const w3b = catalogueRowWrite(storedNone, { connectorLimits: { trial: 0 } });
assert.ok(w3b.ok);
assert.deepEqual(w3b.connectorLimits, { trial: 0, paid: 5 }, "omitted paid = the default");
// 4. refused, nothing written, every path named (> 10 refused, never clamped)
for (const [body, fields] of [
  [{ connectorLimits: { paid: 11 } }, ["connectorLimits.paid"]],
  [{ connectorLimits: { trial: 1.5, paid: 99 } }, ["connectorLimits.trial", "connectorLimits.paid"]],
  [{ connectorLimits: { extra: 1 } }, ["connectorLimits.extra"]],
  [{ connectorLimits: null }, ["connectorLimits"]],
  [{ connectorLimits: { paid: 11 }, catalogue: { connect: { EUR: { monthly: -1 } } } }, ["catalogue.connect.EUR.monthly", "connectorLimits.paid"]],
] as const) {
  const w = catalogueRowWrite(storedSet, body);
  assert.equal(w.ok, false, JSON.stringify(body));
  if (!w.ok) assert.deepEqual([...w.fields].sort(), [...fields].sort(), JSON.stringify(body));
}
// The price write is unchanged when limits ride along.
const w5 = catalogueRowWrite(storedSet, { catalogue: { connect: { EUR: { monthly: 59 } } }, connectorLimits: { paid: 4 } });
assert.ok(w5.ok);
assert.equal(w5.value.connect.EUR.monthly, 59);
assert.deepEqual(w5.connectorLimits, { trial: 2, paid: 4 });
// The admin route passes the limits to storage and returns them.
const routeSrc = src("app/api/admin/product-catalogue/route.ts");
assert.match(routeSrc, /setProductCatalogue\(w\.value, w\.engineOverrides, w\.connectorLimits, w\.connectorExtraMonthly\)/);
assert.match(routeSrc, /\.\.\.\(row\.connectorLimits \? \{ connectorLimits: row\.connectorLimits \} : \{\}\)/, "GET: only when stored");
assert.match(routeSrc, /\.\.\.\(w\.connectorLimits \? \{ connectorLimits: w\.connectorLimits \} : \{\}\)/, "PUT: only when stored");
console.log("ok: admin catalogue write — omitted unchanged, valid written, partial, refused (> 10)");

// ── Entitlement table ───────────────────────────────────────────────────
const TRIAL = { subscriptionStatus: "trialing", role: "user" };
const PAUSED = { subscriptionStatus: "trial_paused", role: "user" };
const PAID = { subscriptionStatus: "active", role: "user" };
const ADMIN = { subscriptionStatus: "trialing", role: "admin" };
const L = { trial: 1, paid: 5 };
const ON = { PRODUCT_ORDERS: "on" };
const OFF = {};
assert.equal(maxConnectors(TRIAL, L), 1);
assert.equal(maxConnectors(PAUSED, L), 1);
assert.equal(maxConnectors(PAID, L), 5);
assert.equal(maxConnectors(ADMIN, L), 5, "an admin is never in the trial gate");
assert.equal(maxConnectors(PAID, { trial: 1, paid: 50 }), 10, "clamped to the hard ceiling");
assert.equal(maxConnectors(TRIAL, { trial: 40, paid: 5 }), 10);
const table: Array<[string, typeof PAID, number, Record<string, string>, { ok: boolean; reason?: string }]> = [
  ["trial, none", TRIAL, 0, OFF, { ok: true }],
  ["trial, one", TRIAL, 1, ON, { ok: false, reason: "trial_limit" }],
  ["paused, one", PAUSED, 1, ON, { ok: false, reason: "trial_limit" }],
  ["paid, none, orders off (the included one)", PAID, 0, OFF, { ok: true }],
  ["paid, one, orders off", PAID, 1, OFF, { ok: false, reason: "orders_closed" }],
  ["paid, one, orders admin (tenant)", PAID, 1, { PRODUCT_ORDERS: "admin" }, { ok: false, reason: "orders_closed" }],
  ["paid, one, orders on", PAID, 1, ON, { ok: true }],
  ["paid, four, orders on", PAID, 4, ON, { ok: true }],
  ["paid, five, orders on", PAID, 5, ON, { ok: false, reason: "max_reached" }],
  ["paid, five, orders off", PAID, 5, OFF, { ok: false, reason: "max_reached" }],
  ["admin, one, orders admin", ADMIN, 1, { PRODUCT_ORDERS: "admin" }, { ok: true }],
];
for (const [label, acc, n, env, want] of table) assert.deepEqual(canAddConnector(acc, n, L, env), want, label);
assert.deepEqual(canAddConnector(PAID, 10, { trial: 1, paid: 99 }, ON), { ok: false, reason: "max_reached" }, "never an 11th");
console.log(`ok: entitlement table (${table.length} rows + clamps)`);

// ── The DEFAULT limits in a trial: 2 agents (Jonathan 16/12) ──────────────
{
  const D = defaultConnectorLimits();
  assert.equal(maxConnectors(TRIAL, D), 2, "a trial account may have 2 agents by default");
  assert.equal(maxConnectors(PAUSED, D), 2, "a paused trial reads the same limit");
  assert.deepEqual(canAddConnector(TRIAL, 0, D, OFF), { ok: true }, "trial: the 1st agent");
  assert.deepEqual(canAddConnector(TRIAL, 1, D, OFF), { ok: true }, "trial: the 2nd agent (orders closed or not: the trial never reaches orders_closed)");
  assert.deepEqual(canAddConnector(TRIAL, 2, D, ON), { ok: false, reason: "trial_limit" }, "trial: the 3rd agent → trial_limit");
  assert.deepEqual(canAddConnector(TRIAL, 2, D, OFF), { ok: false, reason: "trial_limit" }, "trial: the 3rd agent, orders off → still trial_limit");
  console.log("ok: default limits: a trial creates its 2nd agent, the 3rd → trial_limit");
}

// ── Legacy derivation ───────────────────────────────────────────────────
const tools = (clientAgent: unknown) => ({
  version: 1,
  booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
  contacts: { enabled: true },
  transfer: { enabled: false, when: "always" },
  orders: { enabled: false, ask: "" },
  clientAgent,
});
const MAIN = { phoneNumber: "+15550000101", label: "Main line" };
const on = tools({ enabled: true, url: "https://agent.example.com/hook", mode: "voice", secret: "mock-secret-value" });
const legacy = legacyConnectorView({ connectorRowCount: 0, toolsConfig: on, mainNumber: MAIN });
assert.deepEqual(legacy, {
  id: "legacy",
  name: "",
  numberE164: "+15550000101",
  numberLabel: "Main line",
  mode: "voice",
  enabled: true,
  derived: true,
  state: "online",
  lastCallAt: null,
  lastTestAt: null,
  lastTestOk: null,
  secretSet: true,
  deleteReleasesNumber: false,
}, "zero rows + enabled legacy → one derived card on the main number");
assert.ok(!JSON.stringify(legacy).includes("mock-secret-value"), "no secret in the card");
assert.equal(legacyConnectorView({ connectorRowCount: 0, toolsConfig: on, mainNumber: null })?.numberE164, null, "no number yet");
assert.equal(legacyConnectorView({ connectorRowCount: 1, toolsConfig: on, mainNumber: MAIN }), null, ">= 1 row → no derived card");
for (const [label, cfg] of [
  ["off without an address", tools({ enabled: false, url: "", mode: "lead", secret: null })],
  ["enabled without a url", tools({ enabled: true, url: "  ", mode: "lead", secret: null })],
  ["never written (NULL)", null],
  ["stored before T5 (no clientAgent)", { ...tools(undefined), clientAgent: undefined }],
  ["invalid", { nope: true }],
] as const) assert.equal(legacyConnectorView({ connectorRowCount: 0, toolsConfig: cfg, mainNumber: MAIN }), null, `zero rows + ${label} → none`);
// B7: switched off WITH an address → an "off" card (never vanishes).
const legacyOff = legacyConnectorView({ connectorRowCount: 0, toolsConfig: tools({ enabled: false, url: "https://agent.example.com/hook", mode: "lead", secret: null }), mainNumber: MAIN });
assert.deepEqual([legacyOff?.state, legacyOff?.enabled, legacyOff?.derived, legacyOff && "setupIssue" in legacyOff], ["off", false, true, false], "zero rows + off with an address → an off card");
console.log("ok: legacy derivation (one card / off card / none / none with rows)");

// ── Row view + page assembly ────────────────────────────────────────────
const row = {
  id: "00000000-0000-4000-8000-000000000c01",
  name: "Sales bot",
  mode: "lead",
  enabled: false,
  secretSet: false,
  lastTestAt: new Date("2026-11-20T10:00:00Z"),
  lastTestOk: true,
  phoneNumber: "+15550000102",
  phoneLabel: "",
  setupIssue: null,
  deleteReleasesNumber: false,
};
const rv = connectorRowView(row, { lastCallAt: new Date("2026-11-21T10:00:00Z"), lastOutcome: null });
assert.deepEqual(rv, {
  id: row.id,
  name: "Sales bot",
  numberE164: "+15550000102",
  mode: "lead",
  enabled: false,
  derived: false,
  state: "off",
  lastCallAt: "2026-11-21T10:00:00.000Z",
  lastTestAt: "2026-11-20T10:00:00.000Z",
  lastTestOk: true,
  secretSet: false,
  deleteReleasesNumber: false,
});
assert.equal(connectorRowView({ ...row, enabled: true }, null).state, "online");
const pTrial = connectorsPageView({ connectors: [legacy!], account: TRIAL, limits: L, productActive: true, currency: "EUR", env: ON });
assert.deepEqual(pTrial.limits, { max: 1, used: 1, inTrial: true }, "the derived card counts as used");
assert.deepEqual(pTrial.canAdd, { ok: false, reason: "trial_limit", price: null });
assert.equal(pTrial.connectors[0].deletable, false, "the derived card is never deletable");
const pEmpty = connectorsPageView({ connectors: [], account: PAID, limits: L, productActive: true, currency: "EUR", env: OFF });
assert.deepEqual(pEmpty, { connectors: [], limits: { max: 5, used: 0, inTrial: false }, canAdd: { ok: true, price: null }, legacyConversion: { willConvert: false, numberE164: null } });
console.log("ok: row view + page assembly");

// ── C1b: extra-connector price (parser, row bytes, admin gate cases) ────
assert.deepEqual({ ...DEFAULT_CONNECTOR_EXTRA_MONTHLY }, { EUR: 19, ILS: 79 });
assert.notEqual(cat.connect.EUR.addonMonthly, 19, "not the connect add-on price (a different thing)");
assert.deepEqual(parseConnectorExtraMonthly({ EUR: 19, ILS: 79 }), { EUR: 19, ILS: 79 });
assert.deepEqual(parseConnectorExtraMonthly({ ILS: 0, EUR: 24.5 }), { EUR: 24.5, ILS: 0 });
for (const bad of [
  { EUR: 19 },
  { EUR: 19, ILS: 79, USD: 20 },
  { EUR: -1, ILS: 79 },
  { EUR: "19", ILS: 79 },
  { EUR: 19, ILS: null },
  { EUR: 19, ILS: Number.POSITIVE_INFINITY },
  null,
  [],
  19,
]) assert.equal(parseConnectorExtraMonthly(bad), null, `price refused: ${String(JSON.stringify(bad))}`);
// Row bytes: absent → identical bytes; present → round trip; malformed → whole row invalid.
assert.equal(serializeCatalogueRow(cat, none, undefined, undefined), JSON.stringify(cat), "no price → the pre-C1b bytes");
assert.equal(serializeCatalogueRow(cat, none, { trial: 1, paid: 7 }, undefined), withLimits, "limits only → the B1 bytes");
const withPrice = serializeCatalogueRow(cat, none, undefined, { EUR: 21, ILS: 85 });
assert.deepEqual(parseCatalogueRow(JSON.parse(withPrice))?.connectorExtraMonthly, { EUR: 21, ILS: 85 }, "price round trip");
assert.equal(parseCatalogueRow(JSON.parse(withPrice))?.connectorLimits, undefined, "price only → limits still not stored");
assert.equal(parseCatalogueRow(JSON.parse(JSON.stringify(cat)))?.connectorExtraMonthly, undefined, "absent → not stored");
assert.ok(!("connectorExtraMonthly" in parseCatalogueRow(JSON.parse(withLimits))!), "a B1 row parses without the key");
assert.equal(parseCatalogueRow({ ...cat, connectorExtraMonthly: { EUR: 19 } }), null, "a malformed stored price fails the whole row");
assert.equal(catalogueFromStored(JSON.stringify({ ...cat, connectorExtraMonthly: { EUR: -1, ILS: 79 } })).source, "invalid");
assert.deepEqual(catalogueFromStored(withPrice).connectorExtraMonthly, { EUR: 21, ILS: 85 });
// connectorExtraMonthlyWrite: partial, unknown key, bad value.
assert.deepEqual(connectorExtraMonthlyWrite({ EUR: 19, ILS: 79 }, { ILS: 99 }), { ok: true, value: { EUR: 19, ILS: 99 } });
assert.deepEqual(connectorExtraMonthlyWrite({ EUR: 19, ILS: 79 }, {}), { ok: true, value: { EUR: 19, ILS: 79 } });
// Admin write gate cases: 1. omitted → unchanged (stored and not stored).
const storedPrice: CatalogueRow = { catalogue: cat, engineOverrides: none, connectorLimits: { trial: 2, paid: 6 }, connectorExtraMonthly: { EUR: 25, ILS: 99 } };
for (const stored of [storedNone, storedSet, storedPrice]) {
  for (const body of [{}, { catalogue: { connect: { EUR: { monthly: 49 } } } }, { connectorLimits: { paid: 6 } }]) {
    const w = catalogueRowWrite(stored, body);
    assert.ok(w.ok, JSON.stringify(body));
    assert.deepEqual(w.connectorExtraMonthly, stored.connectorExtraMonthly, "omitted keeps the stored price");
    if (!stored.connectorExtraMonthly) assert.ok(!("connectorExtraMonthly" in w), "still not stored");
  }
}
// 2. a valid value is written.
const wp2 = catalogueRowWrite(storedNone, { connectorExtraMonthly: { EUR: 19, ILS: 79 } });
assert.ok(wp2.ok && wp2.changed, "writing the defaults explicitly stores them");
assert.deepEqual(wp2.connectorExtraMonthly, { EUR: 19, ILS: 79 });
assert.equal(wp2.connectorLimits, undefined, "the limits stay unstored");
// 3. a partial patch keeps the omitted currency (from the defaults when not stored).
const wp3 = catalogueRowWrite(storedNone, { connectorExtraMonthly: { ILS: 89 } });
assert.ok(wp3.ok);
assert.deepEqual(wp3.connectorExtraMonthly, { EUR: 19, ILS: 89 });
const wp3b = catalogueRowWrite(storedPrice, { connectorExtraMonthly: { EUR: 29 }, connectorLimits: { paid: 8 } });
assert.ok(wp3b.ok);
assert.deepEqual([wp3b.connectorExtraMonthly, wp3b.connectorLimits], [{ EUR: 29, ILS: 99 }, { trial: 2, paid: 8 }]);
// 4. refused, nothing written, every path named.
for (const [body, fields] of [
  [{ connectorExtraMonthly: { EUR: -1 } }, ["connectorExtraMonthly.EUR"]],
  [{ connectorExtraMonthly: { EUR: "19", USD: 20 } }, ["connectorExtraMonthly.EUR", "connectorExtraMonthly.USD"]],
  [{ connectorExtraMonthly: null }, ["connectorExtraMonthly"]],
  [{ connectorExtraMonthly: { ILS: -5 }, connectorLimits: { paid: 11 } }, ["connectorExtraMonthly.ILS", "connectorLimits.paid"]],
  [{ connectorExtraMonthly: { ILS: -5 }, catalogue: { connect: { EUR: { monthly: -1 } } } }, ["catalogue.connect.EUR.monthly", "connectorExtraMonthly.ILS"]],
] as const) {
  const w = catalogueRowWrite(storedPrice, body);
  assert.equal(w.ok, false, JSON.stringify(body));
  if (!w.ok) assert.deepEqual([...w.fields].sort(), [...fields].sort(), JSON.stringify(body));
}
assert.match(routeSrc, /\.\.\.\(row\.connectorExtraMonthly \? \{ connectorExtraMonthly: row\.connectorExtraMonthly \} : \{\}\)/, "GET: price only when stored");
assert.match(routeSrc, /\.\.\.\(w\.connectorExtraMonthly \? \{ connectorExtraMonthly: w\.connectorExtraMonthly \} : \{\}\)/, "PUT: price only when stored");
console.log("ok: extra-connector price — parser, absent = identical bytes, admin gate cases");

// ── C1b: canAdd.price per case ──────────────────────────────────────────
const P = { EUR: 19, ILS: 79 };
assert.equal(nextConnectorPrice({ inTrial: true, used: 0, currency: "EUR", prices: P }), null, "trial, none");
assert.equal(nextConnectorPrice({ inTrial: true, used: 1, currency: "ILS", prices: P }), null, "trial, one");
assert.equal(nextConnectorPrice({ inTrial: false, used: 0, currency: "EUR", prices: P }), null, "paid, none → included");
assert.deepEqual(nextConnectorPrice({ inTrial: false, used: 1, currency: "EUR", prices: P }), { monthly: 19, currency: "EUR" });
assert.deepEqual(nextConnectorPrice({ inTrial: false, used: 3, currency: "ILS", prices: P }), { monthly: 79, currency: "ILS" });
const rowCard = connectorRowView(row, null);
const page = (account: typeof PAID, cards: typeof rowCard[], currency: "EUR" | "ILS", env: Record<string, string> = ON, prices?: typeof P) =>
  connectorsPageView({ connectors: cards, account, limits: L, productActive: true, currency, prices, env }).canAdd;
assert.deepEqual(page(TRIAL, [], "EUR"), { ok: true, price: null }, "trial → null");
assert.deepEqual(page(PAID, [], "EUR"), { ok: true, price: null }, "paid with 0 → null (included)");
assert.deepEqual(page(PAID, [rowCard], "EUR"), { ok: true, price: { monthly: 19, currency: "EUR" } }, "paid with 1 → 19 EUR");
assert.deepEqual(page(PAID, [rowCard], "ILS"), { ok: true, price: { monthly: 79, currency: "ILS" } }, "ILS account → 79 ILS");
assert.deepEqual(page(PAID, [legacy!], "EUR"), { ok: true, price: { monthly: 19, currency: "EUR" } }, "the derived legacy card counts as the included one");
assert.deepEqual(page(PAID, [rowCard], "EUR", OFF), { ok: false, reason: "orders_closed", price: { monthly: 19, currency: "EUR" } }, "orders closed still shows the price");
assert.deepEqual(page(PAID, [rowCard], "EUR", ON, { EUR: 25, ILS: 99 }), { ok: true, price: { monthly: 25, currency: "EUR" } }, "the stored price wins");
assert.deepEqual(page(ADMIN, [rowCard], "ILS"), { ok: true, price: { monthly: 79, currency: "ILS" } }, "an admin is never in the trial gate");
console.log("ok: canAdd.price (trial null, included null, 19 EUR, 79 ILS, legacy counts, stored price)");

// ── C1b: deletable ──────────────────────────────────────────────────────
const dTable: Array<[string, boolean, number, boolean, boolean]> = [
  ["first row, product active", false, 0, true, false],
  ["first row, product inactive", false, 0, false, true],
  ["second row, product active", false, 1, true, true],
  ["third row, product inactive", false, 2, false, true],
  ["derived legacy card, active", true, 0, true, false],
  ["derived legacy card, inactive", true, 0, false, false],
];
for (const [label, derived, index, productActive, want] of dTable) assert.equal(connectorDeletable({ derived, index, productActive }), want, label);
const second = { ...rowCard, id: "00000000-0000-4000-8000-000000000c02" };
assert.deepEqual(withDeletable([rowCard, second], true).map((c) => c.deletable), [false, true], "oldest first: only the first is kept");
assert.deepEqual(withDeletable([rowCard, second], false).map((c) => c.deletable), [true, true]);
assert.deepEqual(withDeletable([legacy!], false).map((c) => c.deletable), [false]);
const ent = (subscriptionStatus: string | null, products: unknown = null, activeTrials: ("connect" | "sales")[] = []) => ({
  subscriptionPlan: "premium",
  subscriptionStatus,
  products,
  activeTrials,
});
const aTable: Array<[string, ReturnType<typeof ent>, boolean]> = [
  // A grandfathered account does not own connect (lib/connect-ownership.ts): its first connector is deletable.
  ["paid, grandfathered", ent("active"), false],
  ["trialing, grandfathered", ent("trialing"), false],
  ["trial paused, grandfathered", ent("trial_paused"), false],
  ["paid, grandfathered + active connect trial", ent("active", null, ["connect"]), true],
  ["expired", ent("expired"), false],
  ["canceled", ent("canceled"), false],
  ["no status", ent(null), false],
  ["paid, products with connect base", ent("active", { base: "connect", addons: [] }), true],
  ["paid, products with connect add-on", ent("active", { base: "reception", addons: ["connect"] }), true],
  ["paid, products without connect", ent("active", { base: "reception", addons: ["sales"] }), false],
  ["paid, products without connect + active connect trial", ent("active", { base: "reception", addons: [] }, ["connect"]), true],
  ["expired, products with connect", ent("expired", { base: "connect", addons: [] }), false],
];
// A non-admin account, CLIENT_AGENT open for it (prod's "all").
for (const [label, input, want] of aTable) assert.equal(connectProductActive(input, false, true), want, label);
console.log(`ok: deletable (${dTable.length} rule rows, ${aTable.length} product-active rows)`);

// ── Source guards ───────────────────────────────────────────────────────
const typesSrc = src("lib/connectors/types.ts");
assert.doesNotMatch(typesSrc, /^\s*import\s/m, "lib/connectors/types.ts has zero imports (client-safe)");
assert.doesNotMatch(src("lib/connectors/limits.ts"), /^\s*import\s/m, "lib/connectors/limits.ts has zero imports (client-safe)");
assert.doesNotMatch(src("lib/connectors/price.ts"), /^\s*import\s/m, "lib/connectors/price.ts has zero imports (client-safe)");
const pageSrc = src("lib/connectors/page.ts");
assert.doesNotMatch(pageSrc, /\.select\(\)/, "explicit picks only");
// B7: the secret is read ONCE (the rows loader, for the static serving
// checks) and destructured out before anything is handed on.
assert.equal(pageSrc.match(/connectors\.secret/g)?.length, 1, "the secret is picked once");
assert.match(pageSrc, /secret: connectors\.secret,/, "by the rows loader");
assert.match(pageSrc, /rows\.map\(\(\{ url, secret, phoneNumberId, accountPhoneRowId, deleteReleasesNumber, \.\.\.r \}\) => \(\{\s*\.\.\.r,\s*secretSet: secret !== null,/, "destructured out: only secretSet + setupIssue go on");
assert.doesNotMatch(src("lib/connectors/detail.ts"), /connectors\.secret|\.select\(\)/, "the detail reader never picks the secret");
// Nothing outside the connectors page / schema / the B2 call-path reader
// (lib/connectors/route-load.ts, its picks pinned in connector-route.test.ts)
// reads the table or the new calls columns.
const files = ["app", "lib"].flatMap((d) =>
  readdirSync(join(ROOT, d), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(ts|tsx)$/.test(e.name))
    .map((e) => relative(ROOT, join(e.parentPath ?? e.path, e.name))),
);
// B2: the call-path reader (route-load). B3: lib/connectors/call-attribution.ts
// reads the connector's id only (existence check). B4: the write path
// (create / edit / test) is not a call path.
const allowed = new Set([
  "lib/db/schema.ts",
  "lib/connectors/page.ts",
  "lib/connectors/detail.ts",
  "lib/connectors/route-load.ts",
  "lib/connectors/call-attribution.ts",
  "lib/connectors/write.ts",
  // B5: the number claims test "is this number held by a live connector" only.
  "lib/connectors/number-claims.ts",
  // An admin engine switch moves the connectors' own voices (id + voice_config only).
  "lib/connectors/voice-engine-switch.ts",
  // A connector's voice choice (GET [id]): voice_config only.
  "lib/connectors/voice-choice.ts",
  // ENGINE × LANGUAGE save check: the pinned engines (id + voice_config only).
  "lib/connectors/pinned-engines.ts",
  // The language-fallback admin alert names the connector (name only, never served).
  "lib/connectors/alert-name.ts",
  // M4: the vox microphone test finds the account's own live connector (id, mode, enabled, voice_config only).
  "lib/live-test/voice-test-deps.ts",
  // #669: the vox try account's idempotent ensure writes and checks its ONE connector (never served from here).
  "lib/voice-try/account.ts",
  // The owner's « your agent stopped answering » e-mail: a read after the call, never served nor written.
  "lib/connectors/agent-alert-deps.ts",
]);
assert.doesNotMatch(src("lib/connectors/agent-alert-deps.ts"), /\.select\(\)|(insert|update|delete)\(connectors\)|connectors\.voiceConfig/, "the agent alert: explicit picks, read only");
assert.doesNotMatch(src("lib/live-test/voice-test-deps.ts"), /connectors\.(secret|url|name|phoneNumberId)\b|\.select\(\)/, "the microphone test: id, mode, enabled and voice only");
assert.doesNotMatch(src("lib/connectors/pinned-engines.ts"), /connectors\.(secret|url|name|mode|phoneNumberId)\b|\.select\(\)/, "the pinned engines: id and voice only");
assert.doesNotMatch(src("lib/connectors/alert-name.ts"), /connectors\.(secret|url|voiceConfig|mode|phoneNumberId)\b|\.select\(\)/, "the alert label: the name only");
assert.doesNotMatch(src("lib/connectors/voice-choice.ts"), /connectors\.(secret|url|name|mode|phoneNumberId)\b|\.from\(connectors\)[^;]*\.select\(\)/, "the voice choice reads a connector's voice only");
// The « Voix et style » save: reads through voice-choice.ts, writes voice_config only (raw SQL, no table import).
assert.doesNotMatch(src("lib/voice/connector-voice-deps.ts"), /\b(secret|url|name|mode|phone_number_id|enabled)\s*=/, "the voice save writes voice_config (and updated_at) only");
assert.match(src("lib/voice/connector-voice-deps.ts"), /UPDATE connectors SET voice_config = \$\{[^}]+\}::jsonb, updated_at = now\(\)\n/, "the voice save's one write");
assert.doesNotMatch(src("lib/connectors/voice-engine-switch.ts"), /connectors\.(secret|url|name|mode|phoneNumberId)\b|\.select\(\)/, "the engine switch reads a connector's id and voice only");
assert.doesNotMatch(src("lib/connectors/number-claims.ts"), /connectors\.(secret|url|name|voiceConfig|mode|id)\b/, "the claims read a connector's number and deleted_at only");
assert.doesNotMatch(src("lib/connectors/route-load.ts"), /\.select\(\)/, "the call-path reader: explicit picks only");
assert.match(src("lib/connectors/call-attribution.ts"), /\.select\(\{ id: connectors\.id \}\)/, "the attribution reader picks the id only");
assert.doesNotMatch(src("lib/connectors/call-attribution.ts"), /\.select\(\)|connectors\.(secret|url|name|voiceConfig)/, "the attribution reader: id only");
// 0070: these two name connector_number_claims.connector_id (the claim's own
// column, lib/connectors/claim-connector.ts), never a calls column: the bare
// "connector_id" is allowed there, the calls table must not be imported.
const claimsColumn = new Set(["lib/connectors/claim-connector.ts", "lib/connectors/numbers.ts"]);
// The Calls list's agent filter (?connectorId=): lib/calls/query.ts filters
// calls by connector_id in its WHERE scope only (never selected into a row:
// the row shape is unchanged) and checks ownership by selecting the
// connector's id only, soft-deleted rows included.
{
  const q = src("lib/calls/query.ts");
  assert.equal(q.match(/connector_id/g)?.length, 1, "lib/calls/query.ts names calls.connector_id once");
  assert.match(q, /AND c\.connector_id = \$\{connectorId\}::uuid/, "in the list's WHERE scope");
  assert.equal(q.match(/FROM connectors/g)?.length, 1, "one connectors read");
  assert.match(q, /SELECT id FROM connectors WHERE user_id = \$\{userId\} AND id::text = /, "the ownership check picks the id only");
  assert.doesNotMatch(q, /client_agent_reached|clientAgentReached/, "never the reached flag");
}
const callsFilter = new Set(["lib/calls/query.ts"]);
for (const f of files) {
  if (allowed.has(f) || callsFilter.has(f)) continue;
  const s = src(f);
  assert.doesNotMatch(s, /\bconnectors\b\s*[,}]\s*from\s*"@\/lib\/db\/schema"|\{[^}]*\bconnectors\b[^}]*\}\s*from\s*"@\/lib\/db\/schema"/, `${f} does not import the connectors table`);
  if (claimsColumn.has(f)) {
    assert.doesNotMatch(s, /\{[^}]*\bcalls\b[^}]*\}\s*from\s*"@\/lib\/db\/schema"/, `${f} does not import the calls table`);
    assert.doesNotMatch(s, /calls\.connectorId|calls\.clientAgentReached|calls\.connector_id|client_agent_reached/, `${f} does not read the new calls columns`);
    continue;
  }
  assert.doesNotMatch(s, /calls\.connectorId|calls\.clientAgentReached|connector_id|client_agent_reached/, `${f} does not read the new calls columns`);
}
console.log(`ok: source guards (${files.length} files scanned)`);

console.log("\nALL CONNECTORS TESTS PASSED");

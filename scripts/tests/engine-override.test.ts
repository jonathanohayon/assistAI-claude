// The engine override per product (E2), pure parts:
//   1. engineForCall as a full table: path × override set/unset × client
//      set/unset × language supported/unsupported × honoured/not, and the
//      E2b client sales override (honoured / not honoured / language
//      unsupported, above the product override) + its admin write;
//   2. the stored catalogue row: strict parse, byte-identical serialization
//      with no override, the admin write (set / clear / omitted = kept /
//      not honoured → refused, naming it);
//   3. voiceOnEngine: the voice follows through the equivalence table;
//   4. source guards: the handlers keep today's path when apply is false,
//      the public landing never imports the row module, the routes are
//      admin-only first.
// Mock data only. Run with:  npx tsx scripts/tests/engine-override.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { DEFAULT_ENGINE_LANGUAGES, type EngineLanguages } from "../../lib/engine-languages";
import {
  engineForCall,
  engineOptionCostPerMinUsd,
  engineOptionCoverage,
  engineOverrideProblems,
  noEngineOverrides,
  salesOverrideWrite,
  withOptionCosts,
  parseEngineOverride,
  productForPath,
  type CallPath,
  type EngineForCall,
  type EngineOverride,
  type EngineOverrides,
} from "../../lib/engine-override";
import { DEFAULT_COST_RATES, perMinuteUsdFor } from "../../lib/finance/rates";
import { latestOpenaiModel } from "../../lib/openai-latest-model";
import { DEFAULT_PRODUCT_CATALOGUE } from "../../lib/product-catalogue";
import { catalogueRowWrite, parseCatalogueRow, serializeCatalogueRow } from "../../lib/product-catalogue-row";
import { PRODUCTS, type Product } from "../../lib/product-values";
import { REALTIME_PROVIDER_MODEL } from "../../lib/realtime-provider";
import { fromInboundColumns } from "../../lib/voice/adapters";
import { toEngineSettings } from "../../lib/voice/engine";
import { voiceOnEngine } from "../../lib/voice/override-voice";
import { servedInboundVoice } from "../../lib/voice/serve";

const code = (p: string) => readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const G = REALTIME_PROVIDER_MODEL.gemini;
const X = REALTIME_PROVIDER_MODEL.xai;
const L: EngineLanguages = DEFAULT_ENGINE_LANGUAGES; // openai fr/en/he, gemini fr/en, xai fr/en

// ── 1. engineForCall: the table ─────────────────────────────────────────────
const NOT_SET = { realtimeProvider: null, model: "gpt-realtime-2" };
const SET_21 = { realtimeProvider: null, model: "gpt-realtime-2.1" };
const SET_XAI = { realtimeProvider: "xai", model: "gpt-realtime-2" };
const IN_TODAY = { engine: "openai" as const, model: "gpt-realtime-2" };
const OUT_TODAY = { engine: "openai" as const, model: "gpt-realtime" }; // the env model
const ov = (p: Product, o: EngineOverride | null): EngineOverrides => ({ ...noEngineOverrides(), [p]: o });

type Row = {
  name: string;
  path: CallPath;
  product: Product | null;
  client: { realtimeProvider: string | null; model: string } | null;
  override: EngineOverride | null;
  language: string;
  today: { engine: "openai" | "gemini" | "xai"; model: string };
  clientSalesOverride?: EngineOverride | null;
  want: Partial<EngineForCall> & { apply: boolean };
};
const today = (t: Row["today"], source: "client" | "default") => ({ apply: false, engine: t.engine, model: t.engine === "openai" ? t.model : REALTIME_PROVIDER_MODEL[t.engine], servedModel: t.model, source });
const table: Row[] = [];
// Inbound, product reception and reception_multi alike.
for (const product of ["reception", "reception_multi"] as const) {
  for (const path of ["inbound"] as const) {
    // override unset × client unset/set → today's path, no resolver.
    table.push({ name: `${product} unset, client unset`, path, product, client: NOT_SET, override: null, language: "fr", today: IN_TODAY, want: today(IN_TODAY, "default") });
    table.push({ name: `${product} unset, client set (2.1)`, path, product, client: SET_21, override: null, language: "fr", today: { engine: "openai", model: "gpt-realtime-2.1" }, want: today({ engine: "openai", model: "gpt-realtime-2.1" }, "client") });
    // override set × client set → today's client values, nothing ignored.
    table.push({ name: `${product} set xai, client set (xai)`, path, product, client: SET_XAI, override: { engine: "gemini", model: null }, language: "fr", today: { engine: "xai", model: "gpt-realtime-2" }, want: today({ engine: "xai", model: "gpt-realtime-2" }, "client") });
    table.push({ name: `${product} set openai 2.1, client set (2.1) + he`, path, product, client: SET_21, override: { engine: "xai", model: null }, language: "he", today: { engine: "openai", model: "gpt-realtime-2.1" }, want: today({ engine: "openai", model: "gpt-realtime-2.1" }, "client") });
    // override set × client unset × language supported × honoured → applied.
    table.push({ name: `${product} openai 2.1, fr`, path, product, client: NOT_SET, override: { engine: "openai", model: "gpt-realtime-2.1" }, language: "fr", today: IN_TODAY, want: { apply: true, engine: "openai", model: "gpt-realtime-2.1", servedModel: "gpt-realtime-2.1", source: "product" } });
    table.push({ name: `${product} xai default model, en`, path, product, client: NOT_SET, override: { engine: "xai", model: null }, language: "en", today: IN_TODAY, want: { apply: true, engine: "xai", model: X, servedModel: "gpt-realtime-2", source: "product" } });
    table.push({ name: `${product} gemini env model named, fr`, path, product, client: NOT_SET, override: { engine: "gemini", model: G }, language: "fr", today: IN_TODAY, want: { apply: true, engine: "gemini", model: G, servedModel: "gpt-realtime-2", source: "product" } });
    // language unsupported → today + ignored(language).
    table.push({ name: `${product} xai, he (no Hebrew)`, path, product, client: NOT_SET, override: { engine: "xai", model: null }, language: "he", today: IN_TODAY, want: { ...today(IN_TODAY, "default"), ignored: { reason: "language", wanted: { source: "product", engine: "xai", model: null } } } });
    table.push({ name: `${product} gemini, unknown language`, path, product, client: NOT_SET, override: { engine: "gemini", model: null }, language: "de", today: IN_TODAY, want: { ...today(IN_TODAY, "default"), ignored: { reason: "language", wanted: { source: "product", engine: "gemini", model: null } } } });
    // not honoured (a forced Gemini/Grok model) → today + ignored(not_honoured).
    table.push({ name: `${product} xai forced model`, path, product, client: NOT_SET, override: { engine: "xai", model: "grok-other" }, language: "fr", today: IN_TODAY, want: { ...today(IN_TODAY, "default"), ignored: { reason: "not_honoured", wanted: { source: "product", engine: "xai", model: "grok-other" } } } });
    // An override equal to today's values = today's path (no change).
    table.push({ name: `${product} openai 2 = today`, path, product, client: NOT_SET, override: { engine: "openai", model: "gpt-realtime-2" }, language: "fr", today: IN_TODAY, want: today(IN_TODAY, "default") });
  }
}
// Inbound with no reception product → today's path whatever is set.
table.push({ name: "inbound, no reception product", path: "inbound", product: null, client: NOT_SET, override: null, language: "fr", today: IN_TODAY, want: today(IN_TODAY, "default") });
// Sales: campaign and outbound_test alike.
for (const path of ["campaign", "outbound_test"] as const) {
  table.push({ name: `${path} unset`, path, product: "sales", client: null, override: null, language: "fr", today: OUT_TODAY, want: today(OUT_TODAY, "default") });
  // The receptionist's client setting is NOT a sales setting (VP 2026-11-22).
  table.push({ name: `${path} unset, receptionist client set`, path, product: "sales", client: SET_21, override: null, language: "fr", today: OUT_TODAY, want: today(OUT_TODAY, "default") });
  table.push({ name: `${path} set 2.1, receptionist client set (xai)`, path, product: "sales", client: SET_XAI, override: { engine: "openai", model: "gpt-realtime-2.1" }, language: "fr", today: OUT_TODAY, want: { apply: true, engine: "openai", model: "gpt-realtime-2.1", servedModel: "gpt-realtime-2.1", source: "product" } });
  table.push({ name: `${path} set 2.1, he`, path, product: "sales", client: null, override: { engine: "openai", model: "gpt-realtime-2.1" }, language: "he", today: OUT_TODAY, want: { apply: true, engine: "openai", model: "gpt-realtime-2.1", servedModel: "gpt-realtime-2.1", source: "product" } });
  table.push({ name: `${path} set openai default model = env model`, path, product: "sales", client: null, override: { engine: "openai", model: null }, language: "fr", today: OUT_TODAY, want: today(OUT_TODAY, "default") });
  table.push({ name: `${path} set gemini (not honoured for sales)`, path, product: "sales", client: null, override: { engine: "gemini", model: null }, language: "fr", today: OUT_TODAY, want: { ...today(OUT_TODAY, "default"), ignored: { reason: "not_honoured", wanted: { source: "product", engine: "gemini", model: null } } } });
  table.push({ name: `${path} set 2.1, unknown language`, path, product: "sales", client: null, override: { engine: "openai", model: "gpt-realtime-2.1" }, language: "de", today: OUT_TODAY, want: { ...today(OUT_TODAY, "default"), ignored: { reason: "language", wanted: { source: "product", engine: "openai", model: "gpt-realtime-2.1" } } } });
  // E2b hook: clientSalesOverride is null in E2 → exactly the row without it.
  table.push({ name: `${path} set 2.1, clientSalesOverride null (E2b hook)`, path, product: "sales", client: null, override: { engine: "openai", model: "gpt-realtime-2.1" }, language: "fr", today: OUT_TODAY, clientSalesOverride: null, want: { apply: true, engine: "openai", model: "gpt-realtime-2.1", servedModel: "gpt-realtime-2.1", source: "product" } });
  table.push({ name: `${path} unset, clientSalesOverride null (E2b hook)`, path, product: "sales", client: null, override: null, language: "fr", today: OUT_TODAY, clientSalesOverride: null, want: today(OUT_TODAY, "default") });
  // E2b: the client sales override, ranked above the product override.
  const C21: EngineOverride = { engine: "openai", model: "gpt-realtime-2.1" };
  const CMINI: EngineOverride = { engine: "openai", model: "gpt-realtime-mini" };
  const applied = (model: string, source: "client" | "product") => ({ apply: true, engine: "openai" as const, model, servedModel: model, source });
  table.push({ name: `${path} client 2.1 honoured, product unset`, path, product: "sales", client: null, override: null, language: "fr", today: OUT_TODAY, clientSalesOverride: C21, want: applied("gpt-realtime-2.1", "client") });
  table.push({ name: `${path} client 2.1 honoured, he`, path, product: "sales", client: null, override: null, language: "he", today: OUT_TODAY, clientSalesOverride: C21, want: applied("gpt-realtime-2.1", "client") });
  table.push({ name: `${path} client 2.1 beats product mini`, path, product: "sales", client: null, override: CMINI, language: "fr", today: OUT_TODAY, clientSalesOverride: C21, want: applied("gpt-realtime-2.1", "client") });
  table.push({ name: `${path} client 2.1 beats product, receptionist client set (xai)`, path, product: "sales", client: SET_XAI, override: CMINI, language: "fr", today: OUT_TODAY, clientSalesOverride: C21, want: applied("gpt-realtime-2.1", "client") });
  table.push({ name: `${path} client = env model wins over product (no change)`, path, product: "sales", client: null, override: C21, language: "fr", today: OUT_TODAY, clientSalesOverride: { engine: "openai", model: null }, want: today(OUT_TODAY, "default") });
  // Not honoured (sales = OpenAI only) → falls through to the product override, then the default.
  table.push({ name: `${path} client gemini not honoured → product 2.1`, path, product: "sales", client: null, override: C21, language: "fr", today: OUT_TODAY, clientSalesOverride: { engine: "gemini", model: null }, want: { ...applied("gpt-realtime-2.1", "product"), ignored: { reason: "not_honoured", wanted: { source: "client", engine: "gemini", model: null } } } });
  table.push({ name: `${path} client xai not honoured, product unset → default`, path, product: "sales", client: null, override: null, language: "fr", today: OUT_TODAY, clientSalesOverride: { engine: "xai", model: null }, want: { ...today(OUT_TODAY, "default"), ignored: { reason: "not_honoured", wanted: { source: "client", engine: "xai", model: null } } } });
  // Language unsupported → falls through the same way; the first skipped one is reported.
  table.push({ name: `${path} client 2.1 unknown language, product unset → default`, path, product: "sales", client: null, override: null, language: "de", today: OUT_TODAY, clientSalesOverride: C21, want: { ...today(OUT_TODAY, "default"), ignored: { reason: "language", wanted: { source: "client", engine: "openai", model: "gpt-realtime-2.1" } } } });
  table.push({ name: `${path} client 2.1 + product mini, unknown language → default, client reported`, path, product: "sales", client: null, override: CMINI, language: "de", today: OUT_TODAY, clientSalesOverride: C21, want: { ...today(OUT_TODAY, "default"), ignored: { reason: "language", wanted: { source: "client", engine: "openai", model: "gpt-realtime-2.1" } } } });
}
// The client sales override never touches an inbound call.
for (const product of ["reception", "reception_multi"] as const) {
  table.push({ name: `${product} inbound ignores a client sales override`, path: "inbound", product, client: NOT_SET, override: null, language: "fr", today: IN_TODAY, clientSalesOverride: { engine: "openai", model: "gpt-realtime-2.1" }, want: today(IN_TODAY, "default") });
  table.push({ name: `${product} inbound product override, client sales override ignored`, path: "inbound", product, client: NOT_SET, override: { engine: "xai", model: null }, language: "en", today: IN_TODAY, clientSalesOverride: { engine: "openai", model: "gpt-realtime-2.1" }, want: { apply: true, engine: "xai", model: X, servedModel: "gpt-realtime-2", source: "product" } });
}
for (const r of table) {
  const got = engineForCall({
    path: r.path,
    product: r.product,
    client: r.client,
    overrides: r.product ? ov(r.product, r.override) : noEngineOverrides(),
    language: r.language,
    languages: L,
    today: r.today,
    ...("clientSalesOverride" in r ? { clientSalesOverride: r.clientSalesOverride } : {}),
  });
  assert.deepEqual(got, r.want, `engineForCall: ${r.name}`);
}
// An override on ANOTHER product never touches this call.
for (const p of PRODUCTS) {
  const others = { ...noEngineOverrides() };
  for (const q of PRODUCTS) if (q !== p) others[q] = { engine: "openai", model: "gpt-realtime-2.1" };
  const path: CallPath = p === "sales" ? "campaign" : "inbound";
  const t = p === "sales" ? OUT_TODAY : IN_TODAY;
  if (p === "connect") continue;
  assert.equal(engineForCall({ path, product: p, client: NOT_SET, overrides: others, language: "fr", languages: L, today: t }).apply, false, `other products' overrides don't touch ${p}`);
}
console.log(`ok: engineForCall table (${table.length} rows)`);

// ── 1b. The client sales override write (E2b) ─────────────────────────────
for (const [body, want] of [
  [{}, { ok: true, value: undefined }],
  [{ salesOverride: undefined }, { ok: true, value: undefined }],
  [{ salesOverride: null }, { ok: true, value: null }],
  [{ salesOverride: { engine: "openai", model: "gpt-realtime-2.1" } }, { ok: true, value: { engine: "openai", model: "gpt-realtime-2.1" } }],
  [{ salesOverride: { engine: "openai", model: null } }, { ok: true, value: { engine: "openai", model: null } }],
  [{ salesOverride: { engine: "gemini", model: null } }, { ok: false, fields: ["salesOverride.engine"] }],
  [{ salesOverride: { engine: "xai", model: X } }, { ok: false, fields: ["salesOverride.engine"] }],
  [{ salesOverride: { engine: "openai" } }, { ok: false, fields: ["salesOverride"] }],
  [{ salesOverride: { engine: "openai", model: "bad model" } }, { ok: false, fields: ["salesOverride"] }],
  [{ salesOverride: { engine: "openai", model: null, extra: 1 } }, { ok: false, fields: ["salesOverride"] }],
  [{ salesOverride: "openai" }, { ok: false, fields: ["salesOverride"] }],
  [{ salesOverride: null, product: "sales" }, { ok: false, fields: ["product"] }],
  [null, { ok: false, fields: ["body"] }],
  [[], { ok: false, fields: ["body"] }],
] as const) {
  assert.deepEqual(salesOverrideWrite(body), want, `salesOverrideWrite ${JSON.stringify(body)}`);
}
console.log("ok: client sales override write (set / clear / omitted / not honoured / malformed)");

// productForPath
assert.equal(productForPath("inbound", ["reception_multi", "sales"]), "reception_multi");
assert.equal(productForPath("inbound", ["sales", "reception"]), "reception");
assert.equal(productForPath("inbound", ["sales", "connect"]), null);
assert.equal(productForPath("campaign", []), "sales");
assert.equal(productForPath("outbound_test", ["reception"]), "sales");
console.log("ok: product per path");

// ── 2. Shape, honoured, the stored row ─────────────────────────────────────
assert.deepEqual(parseEngineOverride({ engine: "xai", model: null }), { engine: "xai", model: null });
assert.deepEqual(parseEngineOverride({ model: "gpt-realtime-2.1", engine: "openai" }), { engine: "openai", model: "gpt-realtime-2.1" });
for (const bad of [null, [], "openai", { engine: "openai" }, { engine: "claude", model: null }, { engine: "openai", model: "" }, { engine: "openai", model: "a b" }, { engine: "openai", model: null, extra: 1 }, { engine: "openai", model: 2 }]) {
  assert.equal(parseEngineOverride(bad), null, `shape refused: ${JSON.stringify(bad)}`);
}
const honouredTable: Array<[Product, EngineOverride, string[]]> = [
  ["reception", { engine: "openai", model: "gpt-realtime-2.1" }, []],
  ["reception", { engine: "gemini", model: null }, []],
  ["reception", { engine: "gemini", model: G }, []],
  ["reception", { engine: "gemini", model: "gemini-other" }, ["model"]],
  ["reception_multi", { engine: "xai", model: X }, []],
  ["reception_multi", { engine: "xai", model: "grok-other" }, ["model"]],
  ["sales", { engine: "openai", model: "gpt-realtime-mini" }, []],
  ["sales", { engine: "gemini", model: null }, ["engine"]],
  ["sales", { engine: "xai", model: X }, ["engine"]],
  ["connect", { engine: "openai", model: null }, ["engine"]],
];
for (const [p, o, want] of honouredTable) assert.deepEqual(engineOverrideProblems(p, o), want, `problems ${p} ${JSON.stringify(o)}`);
console.log("ok: override shape + honoured at write");

const D = structuredClone(DEFAULT_PRODUCT_CATALOGUE);
const NONE = noEngineOverrides();
// No override → exactly the pre-E2 bytes.
assert.equal(serializeCatalogueRow(D), JSON.stringify(D));
assert.equal(serializeCatalogueRow(D, NONE), JSON.stringify(D));
assert.deepEqual(parseCatalogueRow(JSON.parse(JSON.stringify(D))), { catalogue: D, engineOverrides: NONE });
// With an override: round trip, the prices unchanged, the key after EUR / ILS.
const withO = { ...NONE, reception: { engine: "xai", model: null } as EngineOverride };
const text = serializeCatalogueRow(D, withO);
assert.match(text, /"reception":\{"EUR":\{[^}]*\},"ILS":\{[^}]*\},"engineOverride":\{"engine":"xai","model":null\}\}/);
assert.deepEqual(parseCatalogueRow(JSON.parse(text)), { catalogue: D, engineOverrides: withO });
// A malformed override fails the whole row (strict).
for (const badO of [{ engine: "x", model: null }, null, "xai", { engine: "openai" }]) {
  const raw = JSON.parse(JSON.stringify(D));
  raw.sales.engineOverride = badO;
  assert.equal(parseCatalogueRow(raw), null, `row refused: ${JSON.stringify(badO)}`);
}
{
  const raw = JSON.parse(JSON.stringify(D));
  raw.gold = { engineOverride: { engine: "openai", model: null } };
  assert.equal(parseCatalogueRow(raw), null, "unknown product with an override refused");
}
// The write: set / clear / omitted = kept / not honoured refused (named).
const stored = { catalogue: D, engineOverrides: withO };
for (const body of [{}, { catalogue: {} }, { catalogue: { reception: {} } }, { catalogue: { sales: { EUR: {} } } }]) {
  assert.deepEqual(catalogueRowWrite(stored, body), { ok: true, value: D, engineOverrides: withO, changed: false }, `omitted keeps the override: ${JSON.stringify(body)}`);
}
{
  const w = catalogueRowWrite(stored, { catalogue: { reception: { engineOverride: { engine: "xai", model: null } } } });
  assert.deepEqual(w, { ok: true, value: D, engineOverrides: withO, changed: false }, "an unchanged re-send");
}
{
  const w = catalogueRowWrite(stored, { catalogue: { sales: { engineOverride: { engine: "openai", model: "gpt-realtime-2.1" } } } });
  assert.ok(w.ok && w.changed);
  assert.deepEqual(w.ok && w.engineOverrides, { ...withO, sales: { engine: "openai", model: "gpt-realtime-2.1" } }, "set: only that product");
  assert.equal(stored.engineOverrides.sales, null, "the stored value is never mutated");
}
{
  const w = catalogueRowWrite(stored, { catalogue: { reception: { engineOverride: null } } });
  assert.deepEqual(w, { ok: true, value: D, engineOverrides: NONE, changed: true }, "null clears");
  assert.equal(serializeCatalogueRow(w.ok ? w.value : D, w.ok ? w.engineOverrides : NONE), JSON.stringify(D), "cleared = the pre-E2 bytes again");
}
{
  const w = catalogueRowWrite(stored, { catalogue: { connect: { ILS: { monthly: 219 } }, sales: { engineOverride: { engine: "gemini", model: null } } } });
  assert.deepEqual(w, { ok: false, error: "invalid_catalogue", fields: ["catalogue.sales.engineOverride.engine"] }, "not honoured for sales → refused, nothing written");
}
{
  const w = catalogueRowWrite(stored, { catalogue: { reception: { engineOverride: { engine: "xai", model: "grok-other" } } } });
  assert.deepEqual(w, { ok: false, error: "invalid_catalogue", fields: ["catalogue.reception.engineOverride.model"] });
}
{
  const w = catalogueRowWrite(stored, { catalogue: { connect: { engineOverride: { engine: "openai", model: null } } } });
  assert.deepEqual(w, { ok: false, error: "invalid_catalogue", fields: ["catalogue.connect.engineOverride.engine"] });
}
{
  const w = catalogueRowWrite(stored, { catalogue: { reception: { engineOverride: { engine: "openai" } }, gold: { engineOverride: null }, sales: { EUR: { monthly: -1 } } } });
  assert.equal(w.ok, false);
  assert.deepEqual(!w.ok && [...w.fields].sort(), ["catalogue.gold", "catalogue.reception.engineOverride", "catalogue.sales.EUR.monthly"]);
}
// A price write keeps the stored override.
{
  const w = catalogueRowWrite(stored, { catalogue: { connect: { ILS: { monthly: 219 } } } });
  assert.ok(w.ok && w.changed);
  assert.deepEqual(w.ok && w.engineOverrides, withO);
}
console.log("ok: stored row (parse, bytes, write)");

// Coverage for the admin form: honoured flags + languages per option.
{
  const sales = engineOptionCoverage("sales", L);
  assert.ok(sales.filter((o) => o.engine !== "openai").every((o) => !o.honoured), "sales: Gemini / Grok disabled");
  assert.ok(sales.filter((o) => o.engine === "openai").every((o) => o.honoured));
  const rec = engineOptionCoverage("reception", L);
  assert.deepEqual(rec.find((o) => o.engine === "xai" && o.model === null), { engine: "xai", model: null, honoured: true, languages: ["fr", "en"] });
  assert.deepEqual(rec.find((o) => o.engine === "openai" && o.model === "gpt-realtime-2.1"), { engine: "openai", model: "gpt-realtime-2.1", honoured: true, languages: ["fr", "en", "he"] });
  assert.ok(engineOptionCoverage("connect", L).every((o) => !o.honoured), "connect: nothing honoured");
  const custom: EngineLanguages = { ...L, gemini: { "*": ["fr"], "gemini-x": ["fr", "he"] } };
  assert.deepEqual(engineOptionCoverage("reception", custom).find((o) => o.model === "gemini-x"), { engine: "gemini", model: "gemini-x", honoured: false, languages: ["fr", "he"] });
}
console.log("ok: option coverage");

// ── 2b. Option cost per minute (same source as the tenant engine banner) ───
{
  const R = DEFAULT_COST_RATES;
  for (const p of PRODUCTS) {
    const plain = engineOptionCoverage(p, L);
    const costed = withOptionCosts(plain, R);
    // Additive: the response minus costPerMinUsd and the displayed `cost` is the old output, byte for byte.
    assert.equal(JSON.stringify(costed.map(({ costPerMinUsd: _c, cost: _d, ...rest }) => rest)), JSON.stringify(plain), `${p}: additive only`);
    assert.ok(costed.every((o) => Object.keys(o).slice(-2).join() === "costPerMinUsd,cost"), `${p}: costPerMinUsd then cost appended`);
  }
  const rec = withOptionCosts(engineOptionCoverage("reception", L), R);
  const find = (engine: string, model: string | null) => rec.find((o) => o.engine === engine && o.model === model)!;
  // A known rate: Grok 0.08 USD/min.
  assert.equal(find("xai", null).costPerMinUsd, 0.08, "xai default: the known rate");
  assert.equal(find("xai", REALTIME_PROVIDER_MODEL.xai).costPerMinUsd, 0.08, "xai env model: the known rate");
  // OpenAI: no per-model entry → the flat openaiUsdPerMinute placeholder, as the banner.
  // The column default marker (gpt-realtime-2) is never offered as a pin (VP 2026-12-08).
  assert.equal(rec.find((o) => o.engine === "openai" && o.model === "gpt-realtime-2"), undefined, "no gpt-realtime-2 option");
  for (const m of [null, "gpt-realtime-2.1"]) {
    assert.equal(find("openai", m).costPerMinUsd, R.openaiUsdPerMinute, `openai ${m}: flat placeholder fallback`);
  }
  // Gemini: no rate anywhere → null (unknown, never guessed).
  assert.ok(rec.filter((o) => o.engine === "gemini").every((o) => o.costPerMinUsd === null), "gemini: null");
  // A per-model entry is honoured for the option's running model.
  const custom = { ...R, perMinuteUsd: { ...R.perMinuteUsd, openai: { "gpt-realtime-2.1": 0.5, "gpt-realtime-2": 0.3 } } };
  assert.equal(engineOptionCostPerMinUsd(custom, "openai", "gpt-realtime-2.1"), 0.5);
  // OpenAI's default option is priced on the latest offered model (tamara-voice), not the legacy id.
  assert.equal(engineOptionCostPerMinUsd(custom, "openai", null), (custom.perMinuteUsd.openai as Record<string, number>)[latestOpenaiModel()], "openai default = the latest offered");
  assert.equal(engineOptionCostPerMinUsd(custom, "openai", null, "gpt-realtime-2"), 0.3, "an explicit default model passed in is priced on it");
  // The server passes OpenAI's default (the latest offered model): the default option is priced on it.
  assert.equal(engineOptionCostPerMinUsd(custom, "openai", null, "gpt-realtime-2.1"), 0.5, "openai default = the model passed");
}
// The banner and the catalogue give the SAME number for the same engine/model:
// the banner prices engineForCall's decision (engine, model) with perMinuteUsdFor.
{
  const rateSets = [
    DEFAULT_COST_RATES,
    { ...DEFAULT_COST_RATES, perMinuteUsd: { openai: { "gpt-realtime-2.1": 0.5 }, gemini: { "*": 0.02 }, xai: { [REALTIME_PROVIDER_MODEL.xai]: 0.09, "*": 0.07 } } },
  ];
  let compared = 0;
  for (const rates of rateSets) {
    for (const product of ["reception", "sales"] as const) {
      const path: CallPath = product === "sales" ? "campaign" : "inbound";
      const t = product === "sales" ? OUT_TODAY : IN_TODAY;
      for (const o of withOptionCosts(engineOptionCoverage(product, L), rates)) {
        if (!o.honoured) continue;
        const d = engineForCall({ path, product, client: product === "sales" ? null : NOT_SET, overrides: ov(product, { engine: o.engine, model: o.model }), language: "fr", languages: L, today: t });
        // A choice equal to today's values is today's path: the banner then
        // prices today's (engine, model); the option is that same pair only
        // when the option names it, so compare on applied decisions.
        if (!d.apply) continue;
        assert.equal(d.engine, o.engine);
        assert.equal(o.costPerMinUsd, perMinuteUsdFor(rates, d.engine, d.model), `${product} ${o.engine}/${o.model}: catalogue = banner`);
        compared++;
      }
    }
  }
  assert.ok(compared >= 6, `compared ${compared} options`);
}
console.log("ok: option cost per minute (additive, xai, openai fallback, gemini null, = banner)");

// ── 3. voiceOnEngine ────────────────────────────────────────────────────────
{
  const row = { voice: "marin", model: "gpt-realtime-2", speed: 1, realtimeProvider: null, voiceProfile: null, noiseReductionLevel: null };
  const v = servedInboundVoice(row, "gpt-realtime-2");
  // OpenAI → OpenAI with another model: only the model.
  const o = voiceOnEngine(v, { engine: "openai", servedModel: "gpt-realtime-2.1" });
  assert.deepEqual(o, { ...v, advanced: { ...v.advanced, model: "gpt-realtime-2.1" } });
  // OpenAI → Grok: the equivalent in voiceOverrides.xai, the voice column kept.
  const x = voiceOnEngine(v, { engine: "xai", servedModel: "gpt-realtime-2" });
  assert.equal(x.engine, "xai");
  assert.equal(x.voiceId, "marin");
  assert.equal(x.advanced.voiceOverrides.xai, "eve", "marin (F rank 1) → eve (F rank 1)");
  assert.equal(x.advanced.model, "gpt-realtime-2", "no Grok model value served");
  const s = toEngineSettings(x, { defaultModel: "gpt-realtime-2" });
  assert.equal(s.realtimeProvider, "xai");
  assert.equal(s.model, "gpt-realtime-2");
  assert.equal(s.voice, "marin");
  assert.equal(s.voiceProfile.voiceOverrides.xai, "eve");
  // A male voice keeps its gender on Gemini.
  const g = voiceOnEngine(servedInboundVoice({ ...row, voice: "cedar" }, "gpt-realtime-2"), { engine: "gemini", servedModel: "gpt-realtime-2" });
  assert.equal(g.advanced.voiceOverrides.gemini, "Achird");
  // The input is never mutated.
  assert.deepEqual(v, fromInboundColumns(row));
}
console.log("ok: voice follows the engine through the equivalence table");

// ── 4. Source guards ───────────────────────────────────────────────────────
{
  const inbound = code("lib/agent/session-config/inbound.ts");
  // The served voice + engine: ONE resolver shared with the prompt preview (lib/agent/inbound-served-engine.ts).
  const shared = code("lib/agent/inbound-served-engine.ts");
  // B2: a connector's own voice on its number (on the account's engine), else the account's (today's call, unchanged).
  // M4: a vox microphone test's voice (voiceTest marker only) takes the same slot; without it, the saved voice.
  assert.match(inbound, /const savedConnectorVoice = route\.kind === "connector" \? route\.serving\.voice : null;/);
  assert.match(inbound, /const connectorVoice = testVoice \? testVoice\.v1 : savedConnectorVoice;\s+const \{ voice: voiceConfig, languages: engineLanguageTable \} = await inboundServedVoice\(\{\s+userId: tenant\.user\.id,\s+config: tenant\.config,\s+voiceRow,\s+connectorVoice,\s+agentVoiceV2,/);
  assert.match(shared, /const todayVoice = inboundTodayVoice\(i\.voiceRow, i\.connectorVoice\);/);
  // #765: voiceRow = a reception draft test's row, else tenant.config (today's row).
  assert.match(inbound, /const voiceRow = receptionDraftRow \?\? tenant\.config;/);
  // The steps (lib/voice/inbound-call-voice.ts, shared with the voice picker): today's expressions, moved.
  const steps = code("lib/voice/inbound-call-voice.ts");
  // M5: the account's voice through the switch's ONE reader (switch off = servedInboundVoice, behaviour in reception-stored-voice.test.ts).
  assert.match(steps, /return connectorVoice\s+\? servedConnectorVoice\(connectorVoice, inboundTodayModel\(config\), effectiveRealtimeProvider\(config\.realtimeProvider\)\)\s+: receptionistServedVoice\(config, inboundTodayModel\(config\)\);/);
  // OpenAI's default = the supplier's latest offered model (lib/openai-latest-model.ts, behaviour in openai-latest-model*.test.ts).
  assert.match(steps, /return servedOpenaiModel\(openaiModelOrNull\(config\.model\)\);/);
  // Today's value until the served engine is known; step 4 resolves it on OpenAI only.
  assert.match(steps, /return openaiModelOrNull\(config\.model\) \|\| LEGACY_DEFAULT_OPENAI_MODEL;/);
  assert.match(steps, /return decision\.apply \? voiceOnEngine\(today, decision\) : today;/);
  // M3 decision 5 (VOX_ENGINE_CHOICE on only): the agent's explicit engine beats the override, through
    // ONE function shared with the picker's composition (lib/voice/agent-choice-precedence.ts).
    assert.match(shared, /const decidedVoice = inboundDecidedVoice\(todayVoice, agentChoiceDecision\(engineDecision, i\.connectorVoice, i\.userId\)\);/);
    assert.match(code("lib/voice/inbound-call-voice.ts"), /agentChoiceDecision\(input\.decision, input\.connectorVoice, input\.config\.userId\)/);
  assert.match(shared, /decideInboundEngine\(i\.userId, i\.config, i\.alert, i\.deps\)/);
  assert.match(shared, /\{\s+path: "inbound",\s+alert: i\.alert,\s+today: inboundToday\(i\.config\),\s+\}/);
  assert.match(inbound, /await inboundServedVoice\(\{[^}]*alert: fx\.alertAdmins,\s+deps: fx\.engineDeps,/, "inbound alerts through fx (dry run silent), the fail-open alert too");
  // Today's default model; the v2 style + language of a connector's stored voice (scripts/tests/voice-v2-reader.test.ts).
  // M4 (#581): a microphone test's edited v2 voice (voiceTest marker only) takes the stored one's place.
  assert.match(shared, /const engine = toEngineSettings\(voice, \{\s+defaultModel: inboundTodayModel\(i\.config\),\s+stored: i\.stored\?\.stored \?\? null,/, "today's toEngineSettings call");
  assert.match(inbound, /inboundServedEngine\(voiceConfig, \{\s+config: tenant\.config,[\s\S]*?stored: \{\s+stored: route\.kind === "connector" && connectorVoice \? \(testVoice\?\.v2 \?\? route\.serving\.voiceV2 \?\? null\) : null,/, "+ the connector's stored v2 voice");
  for (const [f, path, uid] of [["lib/agent/session-config/campaign.ts", "campaign", "campaign.userId"], ["lib/agent/session-config/outbound-test.ts", "outbound_test", "agent.userId"]]) {
    const c = code(f);
    assert.match(c, /const decidedVoice = engineDecision\.apply \? voiceOnEngine\(todayVoice, engineDecision\) : todayVoice;/, f);
    assert.match(c, /const salesToday = \{ engine: "openai" as const, model: outboundModel\(\) \};/, f);
    assert.match(c, new RegExp(`decideSalesEngine\\("${path}", ${uid.replace(".", "\\.")}, persona\\.language \\|\\| "fr", salesToday, engineAlert, engineFx\\.deps\\)`), f);
    assert.match(c, /const engine = toEngineSettings\(voiceConfig, \{ defaultModel: outboundModel\(\) \}\);/, f);
    assert.doesNotMatch(c, /realtimeProvider/, `${f}: no new served field (sales payloads carry no realtimeProvider)`);
  }
  // Never served: no handler serves the override or the catalogue row.
  for (const f of ["lib/agent/session-config/inbound.ts", "lib/agent/inbound-served-engine.ts", "lib/agent/session-config/campaign.ts", "lib/agent/session-config/outbound-test.ts"]) {
    const c = code(f);
    assert.doesNotMatch(c, /engineOverride|getCatalogueRow|getEngineOverrides|engineDecision[,\s}]*\}\)/, `${f}: the override is never served`);
    assert.doesNotMatch(c, /\.\.\.engineDecision/, `${f}: the decision is never spread into a payload`);
  }
  // The public landing never imports the row module (it names engines).
  for (const f of ["lib/product-catalogue.ts", "lib/public-plan-pricing.ts", "components/marketing/Pricing.tsx", "app/api/public/plan-pricing/route.ts"]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /product-catalogue-row|engine-override|engine-resolve|realtime-provider/, `${f} stays engine-free`);
  }
  // Admin-only first.
  for (const f of ["app/api/admin/product-catalogue/route.ts", "app/api/admin/users/[userId]/engine/route.ts"]) {
    const c = code(f);
    for (const m of ["GET", "PUT"]) {
      const i = c.indexOf(`export async function ${m}`);
      if (i < 0) continue;
      assert.match(c.slice(i, i + 260), /const guard = await requireAdmin\(\);\s*if \(!guard\.ok\) return guard\.response;/, `${f} ${m} admin-only first`);
    }
  }
  // The banner uses the call path's decide* functions (screen = call).
  const banner = code("app/api/admin/users/[userId]/engine/route.ts");
  assert.match(banner, /decideInboundEngine\(userId, config, NO_ENGINE_ALERT\)/);
  assert.match(banner, /decideSalesEngine\("campaign", userId, l, \{ engine: "openai", model: outboundModel\(\) \}, NO_ENGINE_ALERT\)/);
  assert.doesNotMatch(banner, /db\.select\(\)/, "explicit picks only");
}
console.log("ok: source guards");
console.log("ALL ENGINE-OVERRIDE TESTS PASSED");

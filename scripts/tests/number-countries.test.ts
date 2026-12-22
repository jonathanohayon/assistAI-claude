// Which countries sell us a number: the rule (lib/connectors/number-country-rule.ts)
// and the supplier's reads (lib/twilio-number-countries.ts), with a stubbed
// fetch: never a request. Mock data only.
// Run with:  npx tsx scripts/tests/number-countries.test.ts
import assert from "node:assert/strict";

import { checkCountry, DIAL_CODES, type Closing, type DocumentRules, type NumberCountryReader, type SupplierNumber } from "../../lib/connectors/number-country-rule";
import { WORLD_NUMBERS_OPEN } from "../../lib/connectors/numbers-switch";
import { twilioCountryReader } from "../../lib/twilio-number-countries";

process.env.TWILIO_ACCOUNT_SID = "ACmock";
process.env.TWILIO_AUTH_TOKEN = "mock-token";
process.env.DATABASE_URL ??= "postgres://mock@127.0.0.1:1/none";

const n = (over: Partial<SupplierNumber> = {}): SupplierNumber => ({ e164: "+12125551000", country: "US", voice: true, needsAddress: false, ...over });
type Facts = { prices: Awaited<ReturnType<NumberCountryReader["prices"]>>; numbers?: SupplierNumber[]; rules?: Record<string, Partial<DocumentRules>> };
const asked: string[] = [];
const reader = (f: Facts): NumberCountryReader => ({
  countries: async () => ["US"],
  prices: async () => f.prices,
  numbers: async (_c, type, { noAddress }) => {
    asked.push(type);
    return (f.numbers ?? [n()]).filter((x) => !noAddress || !x.needsAddress);
  },
  documentRules: async (_c, type) => ({ asking: 0, free: 0, unclear: 0, ...f.rules?.[type] }),
});
const verdict = (f: Facts) => checkCountry(reader(f), "US");
const documents = (why: Closing) => ({ open: false, reason: "documents", ...why });
const address = documents({ test: "address", type: "local" });
const papers = (type: "local" | "national", rules: Partial<DocumentRules>) => documents({ test: "regulation", type, rules: { asking: 0, free: 0, unclear: 0, ...rules } });
const noNumber = { open: false, reason: "unavailable", test: "no_number", type: "local" };

async function main() {
  assert.equal(WORLD_NUMBERS_OPEN, false, "opened by the picker's PR, once the logged list has been checked");

  assert.deepEqual(await verdict({ prices: { local: 1.15 } }), { open: true, type: "local", monthlyUsd: 1.15 });
  assert.deepEqual(await verdict({ prices: { local: 6 } }), { open: true, type: "local", monthlyUsd: 6 }, "$6 passes");
  assert.deepEqual(await verdict({ prices: { local: 6.01 } }), { open: false, reason: "price", test: "price", type: "local" }, "over $6");
  assert.deepEqual(await verdict({ prices: { local: 27 }, numbers: [n({ needsAddress: true })] }), address, "dear AND an address: documents");
  assert.deepEqual(await verdict({ prices: { local: 27 }, rules: { local: { asking: 1 } } }), papers("local", { asking: 1 }), "dear AND papers: documents");
  assert.deepEqual(await verdict({ prices: {} }), { open: false, reason: "unavailable", test: "no_price" }, "nothing for sale");
  assert.deepEqual(await verdict({ prices: { local: 1 }, numbers: [n({ needsAddress: true })] }), address, "an address asked for");
  assert.deepEqual(await verdict({ prices: { local: 1 }, numbers: [n({ voice: false })] }), noNumber, "no voice");
  assert.deepEqual(await verdict({ prices: { local: 1 }, numbers: [n({ country: "PR" })] }), noNumber, "another country's +1 numbers do not count");
  assert.deepEqual(await verdict({ prices: { local: 1 }, rules: { local: { asking: 1, free: 1 } } }), papers("local", { asking: 1, free: 1 }), "one that asks is enough");
  assert.deepEqual(await verdict({ prices: { local: 1 }, rules: { local: { unclear: 1 } } }), papers("local", { unclear: 1 }), "unclear: closed");
  assert.deepEqual(await verdict({ prices: { local: 1 }, rules: { local: { free: 2 } } }), { open: true, type: "local", monthlyUsd: 1 }, "rules that ask for nothing");
  assert.deepEqual(await verdict({ prices: { local: 1 }, numbers: [n({ needsAddress: true })], rules: { local: { free: 1 } } }), address, "an address still closes it");
  assert.deepEqual(await verdict({ prices: { local: 1, national: 2 }, rules: { national: { asking: 1 } } }), papers("national", { asking: 1 }), "national numbers come in the local list: both must pass");
  assert.deepEqual(await verdict({ prices: { local: 1, national: 2 } }), { open: true, type: "local", monthlyUsd: 2 }, "the dearer of the two");
  assert.deepEqual(await verdict({ prices: { mobile: 2.5 } }), { open: true, type: "mobile", monthlyUsd: 2.5 }, "mobile when there is no local");
  asked.length = 0;
  assert.deepEqual(await verdict({ prices: { local: 1, mobile: 2.5 }, rules: { local: { asking: 1 } } }), papers("local", { asking: 1 }), "local numbers exist: mobile is not a way around their documents");
  assert.ok(!asked.includes("mobile"));
  for (const [code, dial] of Object.entries(DIAL_CODES)) assert.match(`${code} ${dial}`, /^[A-Z]{2} [1-9]\d{0,3}$/);
  console.log("ok: the rule (price, voice, address, documents, local first, the supplier's own country)");

  // ── The supplier's answers ─────────────────────────────────────────────
  const urls: string[] = [];
  let answer: unknown = {};
  let status = 200;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    assert.equal(init?.method ?? "GET", "GET");
    assert.ok(init?.signal instanceof AbortSignal, "bounded");
    urls.push(url);
    return new Response(JSON.stringify(answer), { status });
  }) as typeof fetch;
  const R = twilioCountryReader;

  answer = { countries: [{ country_code: "US" }, { country_code: "DK" }] };
  assert.deepEqual(await R.countries(), ["US", "DK"]);
  const row = (number_type: string, current_price: string | null) => ({ number_type, base_price: "9", current_price });
  answer = { price_unit: "USD", phone_number_prices: [row("local", "1.15"), row("toll free", "2.15")] };
  assert.deepEqual(await R.prices("US"), { local: 1.15 }, "our price, toll-free left out");
  answer = { price_unit: null, phone_number_prices: null };
  assert.deepEqual(await R.prices("XX"), {}, "documented nulls = nothing for sale");
  for (const bad of [{}, { price_unit: "EUR", phone_number_prices: [row("local", "1")] }, { price_unit: "USD", phone_number_prices: [row("local", null)] }]) {
    answer = bad;
    await assert.rejects(R.prices("US"), "an incomplete answer is never read as cheap");
  }
  const sold = (address_requirements: unknown) => ({ phone_number: "+12125551000", iso_country: "US", locality: "Mock City", region: "NY", capabilities: { voice: true }, address_requirements });
  answer = { available_phone_numbers: [sold("none"), sold("any"), sold(undefined)] };
  urls.length = 0;
  assert.deepEqual((await R.numbers("US", "local", { noAddress: true, limit: 20, contains: "55" })).map((x) => x.needsAddress), [false, true, true], "anything but \"none\" needs an address");
  const u = new URL(urls[0]);
  assert.ok(u.pathname.endsWith("/AvailablePhoneNumbers/US/Local.json"));
  assert.deepEqual([u.searchParams.get("VoiceEnabled"), u.searchParams.get("ExcludeAllAddressRequired"), u.searchParams.get("Contains")], ["true", "true", "%55%"]);
  await R.numbers("GB", "mobile", { noAddress: false, limit: 1 });
  assert.ok(new URL(urls[1]).pathname.endsWith("/GB/Mobile.json"));
  // The documentation's example, then what it doesn't describe: closed unless plainly empty.
  const endUser = [{ type: "individual", fields: ["first_name"] }];
  const paper = [[{ name: "Address", type: "document" }]];
  const rule = (requirements?: unknown) => ({ sid: "RNmock", ...(requirements === undefined ? {} : { requirements }) });
  for (const [requirements, kind] of [
    [{ end_user: endUser, supporting_document: paper }, "asking"],
    [{ end_user: endUser, supporting_document: [] }, "asking"],
    [{ end_user: [], supporting_document: paper }, "asking"],
    [{ supporting_document: paper }, "asking"],
    [{ end_user: [], supporting_document: [] }, "free"],
    [{ end_user: [], supporting_document: [[]] }, "unclear"],
    [{ end_user: [] }, "unclear"],
    [{}, "unclear"],
    [null, "unclear"],
    ["RQmock", "unclear"],
    [undefined, "unclear"],
  ] as const) {
    answer = { results: [rule(requirements)], meta: { next_page_url: null } };
    assert.deepEqual(await R.documentRules("FR", "local"), { asking: 0, free: 0, unclear: 0, [kind]: 1 }, JSON.stringify(requirements));
  }
  answer = { results: [] };
  assert.deepEqual(await R.documentRules("FR", "local"), { asking: 0, free: 0, unclear: 0 });
  answer = { results: [], meta: { next_page_url: "https://mock.invalid/2" } };
  await assert.rejects(R.documentRules("FR", "local"), "a second page = not all read");
  answer = {};
  await assert.rejects(R.documentRules("FR", "local"), "no list = not read, never \"no documents\"");
  answer = { message: "mock supplier text" };
  status = 429;
  await assert.rejects(R.countries(), (e: Error & { status?: number }) => e.status === 429 && !e.message.includes("mock supplier text"));
  console.log("ok: the supplier's reads (GET only, bounded, incomplete answers refused, its text never kept)");

  const { countryOfZone } = await import("../../lib/connectors/number-countries");
  assert.equal(countryOfZone("America/New_York", ["IL", "US"]), "US");
  assert.equal(countryOfZone("Asia/Jerusalem", ["IL", "US"]), "IL");
  assert.equal(countryOfZone("Europe/Paris", ["IL", "US"]), null);
  console.log("ok: the country of a time zone");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

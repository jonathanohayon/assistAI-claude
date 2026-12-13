// The Twilio BUY request's timeout + unknown outcome, and the READ-ONLY list
// (lib/twilio-numbers.ts, VP 04/12), with a stubbed fetch: never a request.
//   - the purchase is sent with a TWILIO_PURCHASE_TIMEOUT_MS abort signal;
//   - no answer (timeout / network), a 5xx, an unreadable 2xx → a
//     PurchaseUnknownError (the number MAY be bought); a 4xx → a plain Error
//     (a refusal: nothing bought); a 2xx → the number;
//   - the list follows next_page_uri, passes FriendlyName, only GETs;
//   - the SEARCH is sent with a TWILIO_SEARCH_TIMEOUT_MS (8 s) abort signal
//     and a timeout rejects (the propose route's 502 search_failed); the
//     ExcludeLocalAddressRequired filter stays OFF until confirmed.
// Mock data only (ACmock, +97225550…).
import assert from "node:assert/strict";

import { isPurchaseUnknown } from "../../lib/phone/purchase-unknown";
import {
  listIncomingNumbers,
  purchaseNumber,
  searchAvailableNumbers,
  TWILIO_PURCHASE_TIMEOUT_MS,
  TWILIO_SEARCH_EXCLUDE_ADDRESS_REQUIRED,
  TWILIO_SEARCH_TIMEOUT_MS,
} from "../../lib/twilio-numbers";

process.env.TWILIO_ACCOUNT_SID = "ACmock";
process.env.TWILIO_AUTH_TOKEN = "mock-token";
process.env.TWILIO_TRUNK_SID = "TKmock";

type Call = { url: string; method: string; signal: AbortSignal | null | undefined };
const calls: Call[] = [];
let answer: (url: string) => Promise<Response> = async () => new Response("{}");
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  calls.push({ url, method: init?.method ?? "GET", signal: init?.signal });
  return answer(url);
}) as typeof fetch;

const buy = () => purchaseNumber({ phoneNumber: "+97225550001", friendlyName: "connector claim c1" });
const outcome = async () => {
  try {
    return { ok: await buy() };
  } catch (e) {
    return { unknown: isPurchaseUnknown(e), message: (e as Error).message };
  }
};

async function main() {
  assert.equal(TWILIO_PURCHASE_TIMEOUT_MS, 20_000);
  answer = async () => new Response(JSON.stringify({ sid: "PNmock1", phone_number: "+97225550001", friendly_name: "connector claim c1" }), { status: 201 });
  assert.deepEqual(await outcome(), { ok: { sid: "PNmock1", phoneNumber: "+97225550001", friendlyName: "connector claim c1" } });
  assert.ok(calls[0].signal instanceof AbortSignal, "the purchase carries an abort signal (the timeout)");
  assert.equal(calls[0].method, "POST");

  answer = async () => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  };
  assert.equal((await outcome()).unknown, true, "a timeout → unknown");
  answer = async () => {
    throw new TypeError("fetch failed");
  };
  assert.equal((await outcome()).unknown, true, "a dropped connection → unknown");
  answer = async () => new Response("upstream error", { status: 503 });
  assert.equal((await outcome()).unknown, true, "a 5xx → unknown");
  answer = async () => new Response("not json", { status: 201 });
  assert.equal((await outcome()).unknown, true, "an unreadable 2xx → unknown");
  answer = async () => new Response("{}", { status: 201 });
  assert.equal((await outcome()).unknown, true, "a 2xx without sid → unknown");
  answer = async () => new Response('{"message":"not available"}', { status: 400 });
  assert.equal((await outcome()).unknown, false, "a 4xx → a refusal (nothing bought)");
  console.log("ok: the BUY: timeout signal; no answer / 5xx / unreadable → unknown; 4xx → refused");

  calls.length = 0;
  answer = async (url) =>
    new Response(
      JSON.stringify(
        url.includes("Page=1")
          ? { incoming_phone_numbers: [{ sid: "PN2", phone_number: "+97225550002", friendly_name: "b" }], next_page_uri: null }
          : {
              incoming_phone_numbers: [{ sid: "PN1", phone_number: "+97225550001", friendly_name: "a" }],
              next_page_uri: "/2010-04-01/Accounts/ACmock/IncomingPhoneNumbers.json?PageSize=1000&Page=1",
            },
      ),
    );
  const all = await listIncomingNumbers();
  assert.deepEqual(all.map((n) => n.sid), ["PN1", "PN2"], "every page");
  assert.ok(calls.every((c) => c.method === "GET"), "READ-ONLY: GET only");
  assert.ok(calls.every((c) => c.signal instanceof AbortSignal), "each page with a timeout");
  calls.length = 0;
  answer = async () => new Response(JSON.stringify({ incoming_phone_numbers: [], next_page_uri: null }));
  await listIncomingNumbers({ friendlyName: "connector claim c1" });
  assert.equal(new URL(calls[0].url).searchParams.get("FriendlyName"), "connector claim c1", "the friendly-name lookup");
  console.log("ok: the list (pages followed, FriendlyName filter, GET only)");

  // The search: bounded, and the address filter off by default.
  assert.equal(TWILIO_SEARCH_TIMEOUT_MS, 8_000);
  assert.equal(TWILIO_SEARCH_EXCLUDE_ADDRESS_REQUIRED, false, "OFF until the Twilio console confirms IL Local may require an address");
  calls.length = 0;
  answer = async () =>
    new Response(JSON.stringify({ available_phone_numbers: [{ phone_number: "+97225550009", friendly_name: "x", locality: "Mock City", region: "" }] }));
  const found = await searchAvailableNumbers({ countryCode: "IL", limit: 20 });
  assert.deepEqual(found.map((n) => n.phoneNumber), ["+97225550009"]);
  assert.ok(calls[0].signal instanceof AbortSignal, "the search carries an abort signal (the timeout)");
  assert.equal(calls[0].method, "GET");
  const q = new URL(calls[0].url).searchParams;
  assert.deepEqual([q.get("PageSize"), q.get("VoiceEnabled"), q.get("ExcludeLocalAddressRequired")], ["20", "true", null], "no address filter sent");
  answer = async () => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  };
  await assert.rejects(searchAvailableNumbers({ countryCode: "IL", limit: 20 }), /timeout/i, "a search timeout rejects (→ 502 search_failed)");
  console.log("ok: the search (8 s timeout signal; a timeout rejects; no address filter)");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

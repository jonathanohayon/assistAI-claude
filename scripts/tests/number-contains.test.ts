// #722 The « contient » filter of the number proposal, no DB, no network:
//   - parseContains: digits only, CONTAINS_MIN..CONTAINS_MAX, blank = no filter;
//   - the Twilio search mapping (lib/twilio-numbers.ts) with fetch STUBBED:
//     the Local resource, Contains=%<digits>% only when a filter is given;
//   - the real provider passes the filter through; the dry provider honours it;
//   - the server re-check (e164Contains: after the country prefix only);
//   - proposeNumber refuses a bad filter with 400 invalid_query BEFORE any DB
//     read (DATABASE_URL unset: a DB read would throw), with a presence
//     control (a valid filter does go on to the DB);
//   - the wizard store: a bad field sends nothing; a good one is sent as
//     ?contains=; an empty filtered result says noneContains;
//   - the copy exists in every vox locale.
// Run: env -u DATABASE_URL npx tsx scripts/tests/number-contains.test.ts

import assert from "node:assert/strict";

import { numberListLook } from "../../components/vox/NumberList";
import { VOX_LOCALES } from "../../components/vox/locales";
import { createWizard } from "../../lib/connectors/client/wizard-store";
import { proposeRefusal } from "../../lib/connectors/client/wizard-requests";
import { CONTAINS_MAX, CONTAINS_MIN, containsPattern, e164Contains, parseContains } from "../../lib/connectors/number-contains";
import { proposeNumber } from "../../lib/connectors/numbers";
import { dryProvider } from "../../lib/phone/dry-provider";
import { searchAvailableNumbers } from "../../lib/twilio-numbers";
import fr from "../../messages/vox/fr.json";
import en from "../../messages/vox/en.json";

const CONNECTOR = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

async function main() {
  assert.equal(process.env.DATABASE_URL, undefined, "run with DATABASE_URL unset (the no-DB proof depends on it)");

  // ── parseContains ─────────────────────────────────────────────────────
  assert.deepEqual([CONTAINS_MIN, CONTAINS_MAX], [2, 8], "Twilio's minimum (2); an IL national number's length (8)");
  for (const none of [null, undefined, "", "   ", " - "]) assert.deepEqual(parseContains(none), { ok: true, digits: null }, `${JSON.stringify(none)} = no filter`);
  for (const [raw, digits] of [["12", "12"], ["12345678", "12345678"], [" 55-12 ", "5512"], ["0505", "0505"]] as const) {
    assert.deepEqual(parseContains(raw), { ok: true, digits }, `${raw} accepted`);
  }
  for (const bad of ["1", "123456789", "12a", "%12%", "*12", "+97212", "12$", "STORM", "١٢٣", "1.2", 12, {}, "1".repeat(65)]) {
    assert.deepEqual(parseContains(bad), { ok: false }, `${JSON.stringify(bad)} refused`);
  }
  console.log("ok: parseContains (digits only, 2–8, blank = none, letters / wildcards / anchors refused)");

  // ── The server re-check ───────────────────────────────────────────────
  assert.equal(e164Contains("+972312345678", null, "+972"), true, "no filter keeps everything");
  assert.equal(e164Contains("+972312345678", "2345", "+972"), true);
  assert.equal(e164Contains("+972312345678", "97", "+972"), false, "the country code never matches");
  assert.equal(e164Contains("+15559720001", "0001", "+972"), false, "another prefix never matches");
  console.log("ok: e164Contains (after the country prefix only)");

  // ── The Twilio search mapping, fetch STUBBED (no network) ─────────────
  {
    const realFetch = globalThis.fetch;
    const saved = { sid: process.env.TWILIO_ACCOUNT_SID, tok: process.env.TWILIO_AUTH_TOKEN };
    process.env.TWILIO_ACCOUNT_SID = "AC_test_stub";
    process.env.TWILIO_AUTH_TOKEN = "stub-token";
    const urls: string[] = [];
    globalThis.fetch = (async (u: string | URL | Request) => {
      urls.push(String(u));
      return new Response(JSON.stringify({ available_phone_numbers: [{ phone_number: "+972312345678", friendly_name: "x", locality: "", region: "", capabilities: { voice: true } }] }), { status: 200 });
    }) as typeof fetch;
    try {
      await searchAvailableNumbers({ countryCode: "IL", limit: 20, voiceEnabled: true, contains: "5512" });
      await searchAvailableNumbers({ countryCode: "IL", limit: 20, voiceEnabled: true });
      const { twilioProvider } = await import("../../lib/phone/twilio-provider");
      const viaProvider = await twilioProvider.search({ countryCode: "IL", limit: 20, contains: "77" });
      assert.deepEqual(viaProvider.map((n) => n.e164), ["+972312345678"]);
    } finally {
      globalThis.fetch = realFetch;
      if (saved.sid === undefined) delete process.env.TWILIO_ACCOUNT_SID;
      else process.env.TWILIO_ACCOUNT_SID = saved.sid;
      if (saved.tok === undefined) delete process.env.TWILIO_AUTH_TOKEN;
      else process.env.TWILIO_AUTH_TOKEN = saved.tok;
    }
    assert.equal(urls.length, 3);
    for (const u of urls) {
      const url = new URL(u);
      assert.equal(url.pathname, "/2010-04-01/Accounts/AC_test_stub/AvailablePhoneNumbers/IL/Local.json", "today's type: Local only");
      assert.equal(url.searchParams.get("VoiceEnabled"), "true");
      assert.equal(url.searchParams.get("PageSize"), "20");
      assert.equal(url.searchParams.get("ExcludeLocalAddressRequired"), null, "unchanged: not sent");
    }
    assert.equal(new URL(urls[0]).searchParams.get("Contains"), "%5512%", "the filter → Contains=%digits%");
    assert.ok(urls[0].includes("Contains=%255512%25"), "percent-encoded on the wire");
    assert.equal(new URL(urls[1]).searchParams.get("Contains"), null, "no filter → no Contains");
    assert.equal(new URL(urls[2]).searchParams.get("Contains"), containsPattern("77"), "the real provider passes the filter through");
  }
  console.log("ok: Twilio search mapping (Local.json, Contains=%digits% only with a filter; fetch stubbed)");

  // ── The dry provider honours the filter ───────────────────────────────
  {
    const got = await dryProvider.search({ countryCode: "IL", limit: 5, contains: "0012" });
    assert.ok(got.length > 0 && got.every((n) => n.e164.slice(5).includes("0012")), `dry: every number carries 0012 (${got.map((n) => n.e164)})`);
    assert.deepEqual((await dryProvider.search({ countryCode: "IL", limit: 3 })).map((n) => n.e164), ["+15559720001", "+15559720002", "+15559720003"], "no filter: unchanged");
  }
  console.log("ok: dry provider honours contains");

  // ── proposeNumber: a bad filter is refused before any DB read ─────────
  {
    const actor = { userId: USER, sessionIsAdmin: false, viaAsUserId: false } as Parameters<typeof proposeNumber>[0];
    for (const bad of ["1", "12a", "%12%", "123456789"]) {
      const o = await proposeNumber(actor, "dry", { country: "IL", exclude: null, connectorId: CONNECTOR, contains: bad });
      assert.deepEqual([o.status, o.body], [400, { error: "invalid_query", fields: ["contains"] }], `contains=${bad} → 400 before the DB`);
    }
    // Presence control: a VALID filter goes on to the DB read (which throws here: no DATABASE_URL).
    await assert.rejects(
      proposeNumber(actor, "dry", { country: "IL", exclude: null, connectorId: CONNECTOR, contains: "12" }),
      /DATABASE_URL/,
      "a valid filter reaches the DB (the sensor sees a DB read when there is one)",
    );
    // Country first, then the connector id, as before.
    assert.equal((await proposeNumber(actor, "dry", { country: "FR", exclude: null, connectorId: CONNECTOR, contains: "x" })).status, 400);
    assert.deepEqual((await proposeNumber(actor, "dry", { country: "IL", exclude: null, connectorId: "nope", contains: "x" })).body, { error: "invalid_query", fields: ["connectorId"] });
  }
  console.log("ok: proposeNumber refuses a bad contains with 400 invalid_query, before the DB");

  // ── The client: the refusal kind, the store, the look ─────────────────
  assert.equal(proposeRefusal(400, { error: "invalid_query", fields: ["contains"] }), "contains_invalid");
  assert.equal(proposeRefusal(400, { error: "invalid_query", fields: ["connectorId"] }), "generic", "another field stays generic");
  {
    const calls: string[] = [];
    let answer: { numbers: string[] } = { numbers: ["+15559720012"] };
    const w = createWizard({
      writable: true,
      numbersOpen: true,
      allowedPorts: [443],
      voiceIds: ["v1"],
      resume: { id: CONNECTOR, name: "Agent", mode: "lead" },
      fetchImpl: async (url) => {
        calls.push(url);
        return new Response(JSON.stringify({ numbers: answer.numbers.map((e164) => ({ e164 })), offerToken: answer.numbers.length ? "tok" : null }), { status: 200 });
      },
    });
    w.setContains("1a");
    await w.propose();
    assert.equal(calls.length, 0, "a refused field sends nothing");
    assert.equal(w.get().number.containsInvalid, true);
    w.setContains("00 12");
    assert.equal(w.get().number.containsInvalid, false, "typing clears the error");
    await w.propose();
    assert.equal(calls.length, 1);
    assert.equal(new URL(calls[0], "https://x.test").searchParams.get("contains"), "0012", "sent normalised");
    assert.equal(w.get().number.searchedContains, "0012");
    answer = { numbers: [] };
    await w.propose();
    assert.equal(new URL(calls[1], "https://x.test").searchParams.get("exclude"), "+15559720012", "the SAME filter keeps excluding the numbers shown");
    assert.equal(w.get().number.offerState, "none");
    assert.equal(numberListLook(w.get().number).statusKey, "noneContains", "an empty filtered result says so");
    w.setContains("");
    await w.propose();
    assert.equal(new URL(calls[2], "https://x.test").searchParams.get("contains"), null, "a cleared field sends no filter");
    assert.equal(new URL(calls[2], "https://x.test").searchParams.get("exclude"), null, "a CHANGED filter resets the exclude list");
    assert.equal(numberListLook(w.get().number).statusKey, "none", "the plain empty state without a filter");
  }
  {
    // A changed filter: the numbers shown under the previous one never hide new matches.
    const calls: string[] = [];
    const byFilter: Record<string, string[]> = { "": ["+15559720012", "+15559720034"], "34": ["+15559720034"] };
    const w = createWizard({
      writable: true,
      numbersOpen: true,
      allowedPorts: [443],
      voiceIds: ["v1"],
      resume: { id: CONNECTOR, name: "Agent", mode: "lead" },
      fetchImpl: async (url) => {
        calls.push(url);
        const q = new URL(url, "https://x.test").searchParams;
        const excluded = (q.get("exclude") ?? "").split(",");
        const numbers = (byFilter[q.get("contains") ?? ""] ?? []).filter((e) => !excluded.includes(e));
        return new Response(JSON.stringify({ numbers: numbers.map((e164) => ({ e164 })), offerToken: numbers.length ? "tok" : null }), { status: 200 });
      },
    });
    await w.propose();
    assert.deepEqual(w.get().number.shown, ["+15559720012", "+15559720034"]);
    w.setContains("34");
    await w.propose();
    assert.equal(new URL(calls[1], "https://x.test").searchParams.get("exclude"), null, "the new filter is sent without the old shown numbers");
    assert.equal(w.get().number.offerState, "ready", "the match shown earlier is offered again, not a false « none »");
    assert.deepEqual(w.get().number.offers, ["+15559720034"]);
    assert.deepEqual(w.get().number.shown, ["+15559720034"], "shown restarts with the new filter");
    await w.propose();
    assert.equal(new URL(calls[2], "https://x.test").searchParams.get("exclude"), "+15559720034", "then « Voir d'autres » excludes as before");
  }
  console.log("ok: wizard store (refused field sends nothing; ?contains=; noneContains; a changed filter resets exclude)");

  // ── The copy ──────────────────────────────────────────────────────────
  const MESSAGES = { fr, en } as const;
  assert.deepEqual([...VOX_LOCALES].sort(), ["en", "fr"], "the vox wizard has fr + en only (no he file)");
  for (const l of VOX_LOCALES) {
    const N = MESSAGES[l].Vox.account.wizard.number as unknown as Record<string, unknown> & { contains: Record<string, string>; propose: Record<string, string> };
    for (const k of ["label", "hint", "search", "invalid"]) assert.ok(N.contains[k], `${l}: contains.${k}`);
    assert.match(String(N.noneContains), /\{digits\}/, `${l}: noneContains names the digits`);
    assert.ok(N.propose.contains_invalid, `${l}: propose.contains_invalid`);
  }
  console.log("ok: copy (fr + en)");
  console.log("number-contains: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

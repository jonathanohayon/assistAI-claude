// The number step's country field: names and search, the flags on disk, the
// store's change of country, the drawn field, the server's fallback.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { defaultVoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { wizardNumberCountries } from "../../app/vox-site/[locale]/compte/wizard-source";
import { countryRows, dialText, filterCountries } from "../../components/vox/country-search";
import { numberListLook } from "../../components/vox/NumberList";
import { CountryPicker } from "../../components/vox/CountryPicker";
import { FLAG_CODES, flagPath } from "../../lib/connectors/flags";
import type { FetchLike } from "../../lib/connectors/client/connector-requests";
import { createWizard } from "../../lib/connectors/client/wizard-store";
import { dropsLeadingZero } from "../../lib/connectors/leading-zero";
import type { NumberCountries, NumberCountry } from "../../lib/connectors/number-country-kind";
import en from "../../messages/vox/en.json";
import fr from "../../messages/vox/fr.json";

const ROOT = path.join(__dirname, "../..");
const open = (code: string, dialCode: string): NumberCountry => ({ code, dialCode, available: true });
const shut = (code: string, dialCode: string, reason: "documents" | "unavailable" = "documents"): NumberCountry => ({ code, dialCode, available: false, reason });
const LIST: NumberCountries = {
  defaultCountry: "IL",
  countries: [shut("FR", "33"), shut("GB", "44"), shut("DE", "49"), shut("CI", "225"), shut("TN", "216", "unavailable"), shut("DO", "1"), open("US", "1"), open("VI", "1340"), open("IL", "972"), open("CA", "1"), open("PR", "1")],
};
const settle = () => new Promise((r) => setTimeout(r, 0));

void (async () => {
  // ── names and search ──────────────────────────────────────────────────────
  {
    const f = countryRows(LIST, "fr")!;
    const e = countryRows(LIST, "en")!;
    const find = (q: string, l = f) => filterCountries(l.rows, q).map((r) => r.code);
    assert.deepEqual([f.rows.find((r) => r.code === "US")!.name, e.rows.find((r) => r.code === "US")!.name], ["États-Unis", "United States"]);
    assert.deepEqual(find(""), ["CA", "US", "VI", "IL", "PR", "DE", "CI", "FR", "DO", "GB", "TN"].sort((a, b) => find("").indexOf(a) - find("").indexOf(b)), "every country");
    const reasons = filterCountries(f.rows, "").map((r) => r.reason === null);
    assert.deepEqual(reasons, [...reasons].sort((a, b) => Number(b) - Number(a)), "the ones that can be chosen come first");
    for (const q of ["France", "FR", "33", "+33", "0033"]) assert.equal(find(q)[0], "FR", `« ${q} » finds France, though closed`);
    assert.deepEqual(find("etats"), ["US", "VI"], "accents ignored; the name that starts with it first");
    assert.deepEqual(find("cote d'iv"), ["CI"], "marks ignored");
    assert.deepEqual(find("germany"), ["DE"], "the English name, on the French page");
    assert.deepEqual(find("uk"), ["GB"]);
    for (const q of ["1", "+1"]) assert.deepEqual(new Set(find(q)), new Set(["CA", "US", "PR", "VI", "DO"]), `« ${q} »: every country sharing it`);
    for (const q of ["1340", "1 340", "+1 340", "+1340"]) assert.deepEqual(find(q), ["VI"], `« ${q} »`);
    assert.deepEqual(["1", "1340", "972", "33"].map(dialText), ["+1", "+1 340", "+972", "+33"]);
    assert.equal(find("+").length, LIST.countries.length, "a lone + is not a search yet");
    assert.deepEqual(find("zzz"), []);
    // The default is always one that can be chosen; an unknown reason reads "unavailable".
    // The account's zone gives the default (the server's answer) when that country is open; else Israel, wherever it sits in the list.
    assert.equal(countryRows({ ...LIST, defaultCountry: "US" }, "fr")!.defaultCountry, "US");
    assert.equal(countryRows({ ...LIST, defaultCountry: "FR" }, "fr")!.defaultCountry, "IL", "closed: Israel, not the first open one");
    assert.equal(countryRows({ defaultCountry: "IL", countries: [shut("FR", "33")] }, "fr"), null);
    const odd = { code: "FR", dialCode: "33", available: false, reason: "new_code" } as unknown as NumberCountry;
    assert.equal(countryRows({ ...LIST, countries: [open("IL", "972"), odd] }, "fr")!.rows.find((r) => r.code === "FR")!.reason, "unavailable");
    console.log("ok: names, search by name / code / dialling code, open ones first");
  }

  // ── flags: local files, plain drawings, the licence beside them ────────────
  {
    const dir = path.join(ROOT, "public/vox/flags");
    const files = readdirSync(dir).filter((x) => x.endsWith(".svg"));
    assert.deepEqual([...FLAG_CODES].sort(), files.map((x) => x.slice(0, -4)).sort());
    for (const x of files) {
      const svg = readFileSync(path.join(dir, x), "utf8");
      assert.doesNotMatch(svg, /<script|href=|\son\w+=|url\(\s*["']?http/i, `${x}: nothing active, nothing outside`);
      assert.ok(svg.length < 8_000, `${x}: ${svg.length} bytes`);
    }
    assert.match(readFileSync(path.join(dir, "LICENSE.md"), "utf8"), /MIT/);
    assert.equal(flagPath("ZZ"), null);
    console.log("ok: flags = the files on disk");
  }

  // ── the store ─────────────────────────────────────────────────────────────
  {
    type Call = { url: string; body: Record<string, unknown> | null; answer: (status: number, body: unknown) => Promise<void> };
    const calls: Call[] = [];
    const fetchImpl: FetchLike = (url, init) =>
      new Promise((resolve) => {
        calls.push({
          url: String(url),
          body: init?.body ? JSON.parse(String(init.body)) : null,
          answer: async (status, body) => {
            resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
            for (let i = 0; i < 5; i++) await settle();
          },
        });
      });
    const w = createWizard({ writable: true, numbersOpen: true, allowedPorts: [443], voiceIds: [], fetchImpl, country: "IL", resume: { id: "11111111-1111-4111-8111-111111111111", name: "a", mode: "lead" } });
    const asked = (c: Call) => new URL(c.url, "http://x").searchParams;
    void w.propose();
    await calls[0].answer(200, { numbers: [{ e164: "+97230000001" }], offerToken: "il" });
    w.setContains("55");
    // Two changes in a row: the first one's late answer never lands in the second's list.
    void w.setCountry("CA");
    {
      const n = w.get().number;
      // offer null = no « Numéro choisi » card, so nothing of the old country can be taken while the new numbers load.
      assert.deepEqual([n.offerState, n.contains, n.offers, n.offer, n.offerToken], ["loading", "", [], null, null], "the digits, the old numbers and the chosen one go at once");
    }
    void w.setCountry("US");
    await calls[2].answer(200, { numbers: [{ e164: "+12025550101" }], offerToken: "us" });
    await calls[1].answer(200, { numbers: [{ e164: "+14165550101" }], offerToken: "ca" });
    assert.deepEqual([w.get().number.offers, w.get().number.offerToken], [["+12025550101"], "us"]);
    assert.deepEqual(calls.map((c) => asked(c).get("country")), ["IL", "CA", "US"]);
    assert.equal(asked(calls[2]).get("contains"), null);
    // The country chosen is the one bought; it closed meanwhile → nothing left to take, and it can't be chosen again.
    void w.claim();
    await settle();
    assert.deepEqual([calls[3].body!.country, calls[3].body!.offerToken], ["US", "us"]);
    void w.setCountry("CA");
    assert.equal(w.get().number.country, "US", "no change while a number is being taken");
    // The supplier is asked again: a slow answer keeps « Attribution du numéro… », and a second click sends nothing.
    await new Promise((r) => setTimeout(r, 60));
    void w.claim();
    await settle();
    assert.deepEqual([w.get().number.claiming, w.get().number.claimError, calls.length], [true, null, 4], "still taking, once");
    await calls[3].answer(400, { error: "country_unavailable" });
    const n = w.get().number;
    assert.deepEqual([n.offers, n.offer, n.proposeError, n.claimError, n.claiming, n.closed], [[], null, "country_unavailable", null, false, ["US"]]);
    // Closed on the search too.
    void w.setCountry("PR");
    await calls[4].answer(400, { error: "country_unavailable" });
    assert.deepEqual([w.get().number.closed, w.get().number.proposeError], [["US", "PR"], "country_unavailable"]);
    await w.setCountry("US");
    assert.equal(calls.length, 5, "a closed country is not asked for again");
    // A small country runs out: « Réessayer » asks for every number again, the ones already shown too.
    void w.setCountry("VI");
    await calls[5].answer(200, { numbers: [{ e164: "+13405550101" }], offerToken: "vi" });
    void w.propose();
    assert.ok(asked(calls[6]).toString().includes("13405550101"), "« Voir d'autres numéros » leaves out the ones shown");
    await calls[6].answer(200, { numbers: [], offerToken: null });
    assert.deepEqual([w.get().number.offerState, numberListLook(w.get().number).moreKey], ["none", "retry"]);
    void w.propose();
    assert.ok(!asked(calls[7]).toString().includes("13405550101"));
    assert.deepEqual(["IL", "US", "VI", "ES"].map(dropsLeadingZero), [true, false, false, false]);
    console.log("ok: a change of country drops the old search; a country closed meanwhile, on both calls");
  }

  // ── the field ─────────────────────────────────────────────────────────────
  for (const [l, messages] of [["fr", fr], ["en", en]] as const) {
    const draw = (initialQuery: string | null, list = LIST) =>
      renderToStaticMarkup(
        h(NextIntlClientProvider, { locale: l, messages: messages as never, timeZone: "UTC" } as never, h(CountryPicker, { id: "c", rows: countryRows(list, l)!.rows, value: "IL", disabled: false, onChange: () => {}, initialQuery })),
      );
    const closed = draw(null);
    assert.ok(closed.includes(`value="${l === "fr" ? "Israël" : "Israel"} (+972)"`) && closed.includes("/vox/flags/IL.svg"), `${l}: the chosen country, with its flag`);
    assert.ok(!closed.includes("data-country-option"), `${l}: no row before it opens`);
    const france = draw("france");
    assert.match(france, /role="option"[^>]*aria-disabled="true"[^>]*data-country-option="FR"/, `${l}: France is found, and can't be chosen`);
    assert.ok(france.includes(l === "fr" ? ">Justificatifs demandés<" : ">Documents required<") && france.includes("data-country-soon"));
    assert.ok(france.includes(l === "fr" ? "Bientôt : justificatifs demandés par ce pays" : "Soon: this country asks for documents"), `${l}: the full sentence, for screen readers`);
    assert.ok(draw("tuni").includes(l === "fr" ? "Pas encore proposé" : "Not offered yet"));
    assert.ok(!draw("").includes("/vox/flags/"), `${l}: opening asks for no flag before its row is seen`);
    assert.match(draw(""), /aria-selected="true"[^>]*data-country-option="IL"/, `${l}: it opens on the chosen country`);
    assert.ok(draw("zzz").includes("data-country-none"));
    // Israel alone (the list not read, or the switch off): one row, no empty « Bientôt ».
    const alone = draw("", { defaultCountry: "IL", countries: [open("IL", "972")] });
    assert.ok(alone.includes('data-country-option="IL"') && !alone.includes("data-country-soon"), `${l}: Israel alone, no « Bientôt » heading`);
    // The customer's own country has no number: one line, described by the field; nothing otherwise.
    const own = l === "fr" ? fr.Vox.account.wizard.number.countryPick.ownMissing : en.Vox.account.wizard.number.countryPick.ownMissing;
    const field = (missing?: true) => {
      const r = countryRows({ ...LIST, ...(missing ? { ownCountryMissing: missing } : {}) }, l)!;
      return renderToStaticMarkup(h(NextIntlClientProvider, { locale: l, messages: l === "fr" ? fr : en } as never, h(CountryPicker, { id: "c", rows: r.rows, value: "IL", disabled: false, ownMissing: r.ownCountryMissing, onChange: () => {} }))).replace(/&#x27;/g, "'");
    };
    const said = /<p class="vx-country__own" id="([^"]+)" data-country-own="missing">([^<]+)<\/p>/.exec(field(true));
    assert.equal(said?.[2], own, `${l}: said under the field`);
    assert.ok(field(true).includes(`aria-describedby="${said![1]} `), `${l}: and read with the field`);
    assert.ok(!field().includes("data-country-own"), `${l}: offered or not known → nothing`);
  }
  console.log("ok: the field, fr and en");

  // ── the server's side ─────────────────────────────────────────────────────
  {
    const codes = async (load?: () => Promise<NumberCountries>, numbersOpen = true) => (await wizardNumberCountries("u", numbersOpen, "fr", { loadNumberCountries: load }))?.rows.map((r) => `${r.code}${r.dialCode}`) ?? null;
    assert.equal(await codes(async () => LIST, false), null, "numbers closed: no field");
    assert.equal((await codes(async () => LIST))!.length, LIST.countries.length);
    for (const load of [undefined, () => Promise.reject(new Error("down")), async () => ({ defaultCountry: "FR", countries: [shut("FR", "33")] })]) assert.deepEqual(await codes(load), ["IL972"], "not read, or none to choose: Israel alone");
    // The page's real dependencies carry the server's reader, not only the tests' own.
    assert.equal(typeof (await defaultVoxAccountDeps()).loadNumberCountries, "function", "wired to lib/connectors/number-countries.ts");
    console.log("ok: Israel alone when the list can't be read");
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

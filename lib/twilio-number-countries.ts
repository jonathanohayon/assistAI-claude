// Twilio's side of the country rule (lib/connectors/number-country-rule.ts).
// READ-ONLY and SERVER-ONLY: it lists, it never buys. Every read is bounded and
// throws on anything but a complete answer.

import type { DocumentRules, NumberCountryReader, NumberType, SupplierNumber } from "@/lib/connectors/number-country-rule";
import { containsPattern } from "@/lib/connectors/number-contains";
import { TWILIO_SEARCH_TIMEOUT_MS, twilioAuth } from "@/lib/twilio-numbers";

async function read(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, { headers: { Authorization: twilioAuth().header }, signal: AbortSignal.timeout(TWILIO_SEARCH_TIMEOUT_MS) });
  // The status only: the supplier's text is stored nowhere.
  if (!res.ok) throw Object.assign(new Error(`Twilio read ${res.status}`), { status: res.status });
  return (await res.json()) as Record<string, unknown>;
}

function list(data: Record<string, unknown>, key: string): Record<string, unknown>[] {
  if (!Array.isArray(data[key])) throw new Error(`Twilio read: an answer without ${key}`);
  return data[key] as Record<string, unknown>[];
}

/**
 * What one regulation asks for. Its `requirements` hold two lists: what to say
 * about the buyer (end_user) and the papers (supporting_document, a list of
 * lists). Both there and empty = nothing. The documentation shows no such
 * case, so anything else that isn't plainly a demand is "unclear".
 */
function asks(rule: Record<string, unknown>): keyof DocumentRules {
  const r = (rule.requirements ?? {}) as Record<string, unknown>;
  const lists = [r.end_user, r.supporting_document];
  if (lists.some((l) => Array.isArray(l) && l.flat().length > 0)) return "asking";
  return lists.every((l) => Array.isArray(l) && l.length === 0) ? "free" : "unclear";
}

const available = () => `https://api.twilio.com/2010-04-01/Accounts/${twilioAuth().accountSid}/AvailablePhoneNumbers`;

export const twilioCountryReader: NumberCountryReader = {
  async countries() {
    const data = await read(`${available()}.json?PageSize=1000`);
    if (data.next_page_uri) throw new Error("Twilio read: more than one page of countries");
    return list(data, "countries").map((c) => String(c.country_code));
  },

  async prices(country) {
    const data = await read(`https://pricing.twilio.com/v1/PhoneNumbers/Countries/${country}`);
    // Documented: null when nothing is for sale through the API.
    if (data.phone_number_prices === null) return {};
    const rows = list(data, "phone_number_prices");
    if (String(data.price_unit).toUpperCase() !== "USD") throw new Error("Twilio read: prices not in USD");
    const out: Partial<Record<NumberType, number>> = {};
    for (const r of rows) {
      const type = String(r.number_type).toLowerCase();
      if (type !== "local" && type !== "national" && type !== "mobile") continue;
      const price = r.current_price === null || r.current_price === "" ? NaN : Number(r.current_price);
      if (!Number.isFinite(price)) throw new Error("Twilio read: a type without a price");
      out[type] = price;
    }
    return out;
  },

  async numbers(country, type, { noAddress, limit, contains }) {
    const params = new URLSearchParams({ PageSize: String(limit), VoiceEnabled: "true" });
    if (noAddress) params.set("ExcludeAllAddressRequired", "true");
    if (contains) params.set("Contains", containsPattern(contains));
    // National numbers have no list of their own: they are among the local ones.
    const data = await read(`${available()}/${country}/${type === "mobile" ? "Mobile" : "Local"}.json?${params}`);
    return list(data, "available_phone_numbers").map((n): SupplierNumber => {
      const label = String(n.locality || n.region || "");
      return {
        e164: String(n.phone_number),
        country: String(n.iso_country),
        voice: (n.capabilities as Record<string, unknown> | undefined)?.voice === true,
        needsAddress: n.address_requirements !== "none",
        ...(label ? { label } : {}),
      };
    });
  },

  async documentRules(country, type) {
    const params = new URLSearchParams({ IsoCountry: country, NumberType: type, PageSize: "1000" });
    const data = await read(`https://numbers.twilio.com/v2/RegulatoryCompliance/Regulations?${params}`);
    if ((data.meta as Record<string, unknown> | undefined)?.next_page_url) throw new Error("Twilio read: more than one page of rules");
    const rules: DocumentRules = { asking: 0, free: 0, unclear: 0 };
    for (const r of list(data, "results")) rules[asks(r)]++;
    return rules;
  },
};

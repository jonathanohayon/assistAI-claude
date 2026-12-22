// FAKE @/lib/twilio-number-countries: the supplier's countries, from the shared state. No request.
import type { NumberCountryReader } from "../../../../lib/connectors/number-country-rule";

import type { FakeProviderState } from "./fake-state";

// Read from globalThis: the app loads this module by a dynamic import, where
// fake-state's own export is not seen.
const s = (globalThis as unknown as { __fakeProvider: FakeProviderState }).__fakeProvider;
s.loaded.push("twilio-number-countries");

const of = (country: string) => {
  const c = s.countries?.[country];
  if (!c || c.unreadable) throw Object.assign(new Error("fake read error"), { status: 503 });
  return c;
};

export const twilioCountryReader: NumberCountryReader = {
  async countries() {
    if (!s.countries) throw Object.assign(new Error("fake read error"), { status: 503 });
    s.calls.push("countries");
    return Object.keys(s.countries);
  },
  async prices(country) {
    s.calls.push(`prices ${country}`);
    return of(country).prices;
  },
  async numbers(country, _type, { noAddress, limit, contains }) {
    s.calls.push(`numbers ${country}`);
    return of(country).numbers.filter((n) => (!noAddress || !n.needsAddress) && (!contains || n.e164.includes(contains))).slice(0, limit);
  },
  async documentRules(country) {
    return { asking: of(country).rules ?? 0, free: 0, unclear: 0 };
  },
};

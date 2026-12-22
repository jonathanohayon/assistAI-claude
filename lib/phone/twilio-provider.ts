// The REAL number provider: Twilio (search / purchase / release) + the LiveKit
// inbound trunk (allow-list). SERVER-ONLY. Real money: only reached by the
// onboarding route (unchanged behaviour) and, for connectors, only when
// CONNECTOR_NUMBERS allows the real path (lib/connectors/numbers-switch.ts),
// loaded lazily (lib/connectors/numbers-provider.ts) so the dry / off modes
// never even import it.
import { addNumberToTrunk, removeNumberFromTrunk } from "@/lib/livekit-sip";
import { usableNumber } from "@/lib/connectors/number-country-rule";
import { listIncomingNumbers, purchaseNumber, releaseNumber, searchAvailableNumbers } from "@/lib/twilio-numbers";

import type { NumberProvider } from "./provider";

export const twilioProvider: NumberProvider = {
  kind: "twilio",
  async search({ countryCode, limit, contains, numberType }) {
    if (numberType) {
      const { twilioCountryReader } = await import("@/lib/twilio-number-countries");
      const open = await twilioCountryReader.numbers(countryCode, numberType, { noAddress: true, limit, ...(contains ? { contains } : {}) });
      return open.filter((n) => usableNumber(n, countryCode)).map((n) => ({ e164: n.e164, ...(n.label ? { label: n.label } : {}) }));
    }
    const found = await searchAvailableNumbers({ countryCode, limit, voiceEnabled: true, ...(contains ? { contains } : {}) });
    return found.map((n) => ({ e164: n.phoneNumber, ...(n.locality || n.region ? { label: n.locality || n.region } : {}) }));
  },
  // Exactly the onboarding route's call (no trunkSid: TWILIO_TRUNK_SID).
  purchase: ({ phoneNumber, friendlyName }) => purchaseNumber({ phoneNumber, friendlyName }),
  listOwned: (opts) => listIncomingNumbers(opts ?? {}),
  release: (sid) => releaseNumber(sid),
  addToTrunk: (e164) => addNumberToTrunk(e164),
  removeFromTrunk: (e164) => removeNumberFromTrunk(e164),
};

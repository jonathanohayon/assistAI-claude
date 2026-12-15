// The FAKE number provider for CONNECTOR_NUMBERS=dry (dev, captures): no
// Twilio, no LiveKit, no network. ZERO imports on purpose (a source guard in
// scripts/tests/connector-numbers.test.ts keeps it so): it can never load a
// real client.
//
// Deterministic mock numbers in the fictional +1 555 range:
//   +1 555 <country calling code, 3 digits> <4-digit index>, e.g. IL →
//   +15559720001, +15559720002, …
// A purchase returns sid "" (the phone_numbers row then carries no Twilio
// SID, so no other release path, e.g. lib/release-user.ts, ever sends it to
// Twilio). Release and the trunk calls do nothing.
import type { NumberProvider } from "./provider";

const CALLING_CODE: Record<string, string> = { IL: "972", FR: "033", US: "001" };

export const DRY_PREFIX = "+1555";

/** The i-th (1-based) mock number of a country. */
export function dryNumber(countryCode: string, i: number): string {
  return `${DRY_PREFIX}${CALLING_CODE[countryCode] ?? "000"}${String(i).padStart(4, "0")}`;
}

export const isDryNumber = (e164: string): boolean => /^\+1555\d{7}$/.test(e164);

export const dryProvider: NumberProvider = {
  kind: "dry",
  async search({ countryCode, limit, contains }) {
    const want = Math.max(0, Math.min(limit, 50));
    if (!contains) return Array.from({ length: want }, (_, k) => ({ e164: dryNumber(countryCode, k + 1), label: "Mock" }));
    // The « contient » filter: the first mock numbers whose part after "+1555" carries the digits.
    const out: { e164: string; label: string }[] = [];
    for (let i = 1; i <= 9999 && out.length < want; i++) {
      const e164 = dryNumber(countryCode, i);
      if (e164.slice(DRY_PREFIX.length).includes(contains)) out.push({ e164, label: "Mock" });
    }
    return out;
  },
  async purchase({ phoneNumber, friendlyName }) {
    return { sid: "", phoneNumber, friendlyName };
  },
  // A dry purchase is never held anywhere: the provider account holds nothing.
  async listOwned() {
    return [];
  },
  async release() {},
  async addToTrunk() {},
  async removeFromTrunk() {},
};

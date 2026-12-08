// Test double for @/lib/phone/twilio-provider: a number "bought" in memory.
// Nothing reaches Twilio or LiveKit. Every call is recorded, also on the
// shared spy timeline (globalThis.__spyLog) as "provider:<call>".
import type { NumberProvider } from "@/lib/phone/provider";

const g = globalThis as { __mockProviderCalls?: string[]; __spyLog?: string[] };
const log = (s: string) => {
  (g.__mockProviderCalls ??= []).push(s);
  (g.__spyLog ??= []).push(`provider:${s}`);
};

export const twilioProvider: NumberProvider = {
  kind: "twilio",
  async search() {
    log("search");
    return [];
  },
  async purchase({ phoneNumber, friendlyName }) {
    log(`purchase ${phoneNumber}`);
    return { sid: "PNmock000000000000000000000000001", phoneNumber, friendlyName };
  },
  async listOwned() {
    return [];
  },
  async release(sid) {
    log(`release ${sid}`);
  },
  async addToTrunk(e164) {
    log(`addToTrunk ${e164}`);
  },
  async removeFromTrunk(e164) {
    log(`removeFromTrunk ${e164}`);
  },
};

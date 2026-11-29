// FAKE @/lib/twilio-numbers for the B5 DB test: the same exports, no request.
import { fakeState } from "./fake-state";

const s = fakeState();
s.loaded.push("twilio-numbers");

export async function searchAvailableNumbers(opts: { countryCode: string; limit?: number }) {
  s.calls.push(`search ${opts.countryCode} ${opts.limit}`);
  if (s.fail.search) throw new Error("fake twilio search error");
  return s.available.slice(0, opts.limit ?? 5).map((n) => ({ phoneNumber: n, friendlyName: n, locality: "Mock City", region: "", capabilities: { voice: true } }));
}
export async function purchaseNumber(opts: { phoneNumber: string; friendlyName?: string; trunkSid?: string }) {
  s.calls.push(`purchase ${opts.phoneNumber}${opts.trunkSid ? ` trunkSid=${opts.trunkSid}` : ""}`);
  if (s.fail.purchase) throw new Error("fake twilio purchase error");
  const sid = `PNfake${String(++s.sidSeq).padStart(4, "0")}`;
  return { sid, phoneNumber: s.purchaseAnswers ?? opts.phoneNumber, friendlyName: opts.friendlyName ?? "" };
}
export async function releaseNumber(sid: string) {
  s.calls.push(`release ${sid}`);
  if (s.fail.release) throw new Error("fake twilio release error");
}

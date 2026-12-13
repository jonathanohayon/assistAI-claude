// FAKE @/lib/twilio-numbers for the B5 DB test: the same exports, no request.
// It keeps the numbers the fake account HOLDS (s.owned): a purchase adds one,
// a release removes it, the list reads them (the reconciliations).
import { PurchaseUnknownError } from "../../../../lib/phone/purchase-unknown";

import { fakeState } from "./fake-state";

const s = fakeState();
s.loaded.push("twilio-numbers");

export async function searchAvailableNumbers(opts: { countryCode: string; limit?: number }) {
  s.calls.push(`search ${opts.countryCode} ${opts.limit}`);
  if (s.fail.search) throw new Error("fake twilio search error");
  if (s.fail.searchTimeout) throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  return s.available.slice(0, opts.limit ?? 5).map((n) => ({ phoneNumber: n, friendlyName: n, locality: "Mock City", region: "", capabilities: { voice: true } }));
}
export async function purchaseNumber(opts: { phoneNumber: string; friendlyName?: string; trunkSid?: string }) {
  s.calls.push(`purchase ${opts.phoneNumber}${opts.trunkSid ? ` trunkSid=${opts.trunkSid}` : ""}`);
  if (s.fail.purchase) throw new Error("fake twilio purchase error");
  const sid = `PNfake${String(++s.sidSeq).padStart(4, "0")}`;
  const bought = { sid, phoneNumber: s.purchaseAnswers ?? opts.phoneNumber, friendlyName: opts.friendlyName ?? "" };
  // "bought": Twilio bought it but the answer was lost; "nothing": the request never landed.
  if (s.fail.purchaseUnknown === "bought") {
    (s.owned ??= []).push(bought);
    throw new PurchaseUnknownError("fake twilio purchase: no answer (TimeoutError)");
  }
  if (s.fail.purchaseUnknown === "nothing") throw new PurchaseUnknownError("fake twilio purchase: no answer (TimeoutError)");
  (s.owned ??= []).push(bought);
  return bought;
}
export async function releaseNumber(sid: string) {
  s.calls.push(`release ${sid}`);
  if (s.fail.release) throw new Error("fake twilio release error");
  s.owned = (s.owned ?? []).filter((n) => n.sid !== sid);
}
export async function listIncomingNumbers(opts: { friendlyName?: string } = {}) {
  s.calls.push(`list${opts.friendlyName ? ` ${opts.friendlyName}` : ""}`);
  if (s.fail.list) throw new Error("fake twilio list error");
  return (s.owned ?? []).filter((n) => !opts.friendlyName || n.friendlyName === opts.friendlyName).map((n) => ({ ...n }));
}

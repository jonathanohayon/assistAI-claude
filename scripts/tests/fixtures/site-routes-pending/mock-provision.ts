// Test double for @/lib/phone/provision: the purchase is recorded and fails; nothing is bought.
export * from "../../../../lib/phone/provision";
import type { ProvisionResult } from "../../../../lib/phone/provision";
import { record } from "./effects";
export async function provisionNumber<T>(args: { phoneNumber: string }): Promise<ProvisionResult<T>> {
  record("provisionNumber", { phoneNumber: args.phoneNumber });
  return { ok: false, stage: "purchase", error: "mock", unknown: false };
}

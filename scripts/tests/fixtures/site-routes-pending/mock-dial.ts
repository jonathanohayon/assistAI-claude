// Test double for @/lib/campaigns/dial: records, never reaches LiveKit / Twilio.
export * from "../../../../lib/campaigns/dial";
import type { DialResult } from "../../../../lib/campaigns/dial";
import { record } from "./effects";
export async function dialContact(opts: { roomName: string } & Record<string, unknown>): Promise<DialResult> {
  record("dial", { ...opts });
  return { roomName: opts.roomName, participantId: "PA_mock" } as DialResult;
}
export async function dialCallMe(opts: Record<string, unknown>): Promise<void> {
  record("dialCallMe", { ...opts });
}

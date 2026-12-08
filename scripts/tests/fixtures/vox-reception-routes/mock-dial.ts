// Test double for @/lib/campaigns/dial: the call-me dial is recorded and
// "answered"; nothing reaches LiveKit or Twilio. dialContact refuses (unused here).
export * from "../../../../lib/campaigns/dial";
import { record } from "./effects";
export async function dialCallMe(opts: { userId: string; phoneNumber: string; fromNumber: string; roomName: string }): Promise<void> {
  record("dial", { ...opts });
}
export async function dialContact(): Promise<never> {
  throw new Error("dialContact is not available in this suite");
}

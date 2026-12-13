// FAKE @/lib/livekit-sip for the B5 DB test: the same exports, no request.
import { fakeState } from "./fake-state";

const s = fakeState();
s.loaded.push("livekit-sip");

export async function addNumberToTrunk(e164: string) {
  s.calls.push(`trunk+ ${e164}`);
  if (s.fail.hangAddToTrunk) {
    await new Promise<void>((resolve) => (s.finishTrunkAdd = resolve));
    s.calls.push(`trunk+ late ${e164}`);
  }
  if (s.fail.addToTrunk) throw new Error("fake livekit add error");
}
export async function removeNumberFromTrunk(e164: string) {
  s.calls.push(`trunk- ${e164}`);
  if (s.fail.hangRemoveFromTrunk) {
    await new Promise<void>((resolve) => (s.finishTrunkRemove = resolve));
    s.calls.push(`trunk- late ${e164}`);
  }
  if (s.fail.removeFromTrunk) throw new Error("fake livekit remove error");
}

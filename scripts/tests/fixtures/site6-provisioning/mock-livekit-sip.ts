// Test double for @/lib/livekit-sip: every call is recorded in
// globalThis.__site6Twilio (the same list as the Twilio double); nothing is sent.
const g = globalThis as { __site6Twilio?: string[] };
const record = (name: string) => (g.__site6Twilio ??= []).push(name);

export async function addNumberToTrunk(): Promise<void> {
  record("addNumberToTrunk");
}
export async function removeNumberFromTrunk(): Promise<void> {
  record("removeNumberFromTrunk");
}

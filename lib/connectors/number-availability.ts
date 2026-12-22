// PLACEHOLDER for the agreed signature: the numbers PR A's file replaces it
// before this branch merges. Throwing = no button and no reason on the page.
import type { NumberAvailability } from "./number-availability-kind";

export async function numberAvailability(_viewer: { userId: string; sessionIsAdmin: boolean }, _connectorId: string): Promise<NumberAvailability> {
  throw new Error("number availability: not built yet");
}

export async function numberAvailabilities(_viewer: { userId: string; sessionIsAdmin: boolean }): Promise<Record<string, NumberAvailability>> {
  throw new Error("number availability: not built yet");
}

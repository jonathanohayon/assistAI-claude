// Picks the number provider by kind (B5), SERVER-ONLY. The real one is loaded
// LAZILY (dynamic import): with CONNECTOR_NUMBERS=dry / off, the Twilio and
// LiveKit clients are never imported. A claim is always released through the
// provider that sold it (connector_number_claims.provider).
import type { NumberProvider, ProviderKind } from "@/lib/phone/provider";
import { dryProvider } from "@/lib/phone/dry-provider";

export async function numberProvider(kind: ProviderKind): Promise<NumberProvider> {
  if (kind === "dry") return dryProvider;
  return (await import("@/lib/phone/twilio-provider")).twilioProvider;
}

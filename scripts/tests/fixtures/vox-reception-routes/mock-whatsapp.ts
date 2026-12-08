// Test double for @/lib/whatsapp: always configured; the send is recorded and
// succeeds; nothing reaches a provider.
export * from "../../../../lib/whatsapp";
import type { WhatsAppOptions, WhatsAppResult } from "../../../../lib/whatsapp";
import { record } from "./effects";
export function whatsAppConfigured(): boolean {
  return true;
}
export async function sendWhatsApp(opts: WhatsAppOptions): Promise<WhatsAppResult> {
  record("whatsapp", { to: opts.to });
  return { ok: true } as WhatsAppResult;
}

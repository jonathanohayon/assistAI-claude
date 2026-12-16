// The per-plan greeting template (admin setting GREETING_FALLBACK_TEMPLATE_BY_PLAN)
// as served to the worker (`greetingFallbackTemplate`, lib/agent/session-config/inbound.ts).
// PURE. The worker speaks it as the opening instruction when the stored
// greeting is empty (agent.ts: `cfg.greetingFallbackTemplate` → generateReply
// instructions). The vox try (#669) stores an EMPTY greeting on purpose: its
// first reply must be the opening line of its OWN instructions
// (lib/voice-try/seed.ts), so the try account is NEVER served a per-plan
// template, whatever an admin sets. Same reason as inherit_admin_globals
// false for the per-plan prompt blocks. Keyed on the fixed id (isTryAccount).

import { isTryAccount } from "@/lib/voice-try/ids";

export function servedGreetingFallbackTemplate(userId: string, byPlan: Partial<Record<string, string>>, planKey: string): string {
  if (isTryAccount(userId)) return "";
  return byPlan[planKey] ?? "";
}

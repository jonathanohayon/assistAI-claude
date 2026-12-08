"use client";

// ADMIN VIEW ONLY: one line under the account's voice control when the
// account has a live agent with its own voice (it won't follow this change).
// The fact is computed on the server (lib/connectors/pinned-engines.ts, accountHasOwnVoiceAgents)
// and handed down by the admin tenant page only; the tenant's own dashboard
// never passes it, and the gate also requires "admin acting on a tenant".

import { useTranslations } from "next-intl";

import { HINT } from "@/components/bricks/controls";

/** Shown only to an admin acting on a tenant (asUserId set) whose account has an own-voice agent. */
export function showOwnVoiceAgentsNote(p: { isAdmin: boolean; asUserId?: string | null; hasOwnVoiceAgents?: boolean }): boolean {
  return p.isAdmin && Boolean(p.asUserId) && p.hasOwnVoiceAgents === true;
}

export function OwnVoiceAgentsNote({ show }: { show: boolean }) {
  const t = useTranslations("VoiceBrick");
  if (!show) return null;
  return (
    <p role="note" data-own-voice-agents-note className={HINT}>
      {t("ownVoiceAgentsNote")}
    </p>
  );
}

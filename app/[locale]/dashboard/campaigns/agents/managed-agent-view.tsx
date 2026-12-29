"use client";

import { useTranslations } from "next-intl";

import type { OutboundAgentListItem } from "@/lib/outbound-agents/types";
import { useVoiceLabel } from "@/lib/use-voice-label";

/** An agent made in the call-centres app: read here, deleted here, edited there. No save and no test. */
export function ManagedAgentView({ agent, onDelete }: { agent: OutboundAgentListItem; onDelete: () => void }) {
  const t = useTranslations("DashboardCampaigns");
  const tPersona = useTranslations("PersonaBrick");
  const tKnowledge = useTranslations("KnowledgeBrick");
  const voiceLabel = useVoiceLabel();
  const rows: [string, string][] = [
    [t("sectionPersona"), `${agent.agentName} · ${agent.language.toUpperCase()}`],
    [t("sectionVoice"), voiceLabel(agent.voice)],
    [tPersona("greetingLabel"), agent.greeting],
    [tKnowledge("instructionsLabel"), agent.instructions],
    [tKnowledge("learnedTitle"), agent.knowledge],
  ];
  return (
    <div className="space-y-4">
      <div role="note" className="rounded-2xl border border-[#c4b5fd] bg-[#f5f3ff] px-4 py-3">
        <p className="text-sm font-bold text-[#5b21b6]">{t("agentManagedTitle")}</p>
        <p className="mt-1 text-[13px] text-[#475569]">{t("agentManagedBody")}</p>
      </div>
      <dl className="space-y-3 rounded-2xl border border-[#e2e8f0] bg-white p-4">
        {rows
          .filter(([, value]) => value.trim())
          .map(([label, value]) => (
            <div key={label}>
              <dt className="text-[12px] font-bold text-[#64748b]">{label}</dt>
              <dd dir="auto" className="mt-0.5 whitespace-pre-wrap break-words text-[13px] text-[#18181b]">
                {value}
              </dd>
            </div>
          ))}
      </dl>
      <button
        type="button"
        onClick={onDelete}
        className="w-full cursor-pointer rounded-2xl border border-[#fecaca] bg-[#fef2f2] py-2.5 text-[13px] font-bold text-[#dc2626] transition hover:bg-[#fee2e2]"
      >
        {t("deleteAgent")}
      </button>
    </div>
  );
}

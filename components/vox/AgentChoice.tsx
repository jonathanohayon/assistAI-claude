"use client";
// Step 1's question « Quel agent Tamara doit-elle interroger ? » (Jonathan 23/12): the demo agent, chosen in
// advance for a NEW agent, or the customer's own. Real radios in the kit's choice rows (.vx-voices__row). The
// choice only decides which address the wizard's draft holds (through the store's own setUrl): nothing is
// saved before Continue, and an existing agent never changes by itself.
import { useId } from "react";
import { useTranslations } from "next-intl";

import { isSampleAgentUrl } from "./sample-agent";

export type AgentChoiceValue = "demo" | "own";
const CHOICES: readonly AgentChoiceValue[] = ["demo", "own"];

/** The choice on arrival: the demo for a new agent; a resumed agent keeps what it has. null = no choice drawn (the flag is off). */
export function initialAgentChoice(o: { sampleAgent: boolean | undefined; resume: { url?: string } | null }): AgentChoiceValue | null {
  if (!o.sampleAgent) return null;
  if (!o.resume) return "demo";
  return isSampleAgentUrl(o.resume.url) ? "demo" : "own";
}

export function AgentChoice({ value, onChange, disabled, labelledBy }: { value: AgentChoiceValue; onChange: (v: AgentChoiceValue) => void; disabled?: boolean; labelledBy: string }) {
  const t = useTranslations("Vox");
  const ids = useId();
  return (
    <div role="radiogroup" className="vx-voices" aria-labelledby={labelledBy} data-agent-choice={value}>
      {CHOICES.map((c) => (
        <div className="vx-voices__row" key={c}>
          <label className="vx-voices__choice vx-choice">
            <input
              type="radio"
              name={`${ids}-agent`}
              value={c}
              checked={value === c}
              disabled={disabled}
              aria-labelledby={`${ids}-${c}`}
              aria-describedby={`${ids}-${c}-help`}
              onChange={() => onChange(c)}
            />
            <span className="vx-choice__text">
              <strong id={`${ids}-${c}`}>{t(`account.agentChoice.${c}`)}</strong>
              <span id={`${ids}-${c}-help`}>{t(`account.agentChoice.${c}Help`)}</span>
            </span>
          </label>
        </div>
      ))}
    </div>
  );
}

"use client";
// The sample address, offered under the wizard's EMPTY address field (Jonathan 13/12 + 15/12: « l'adresse de l'agent ne propose
// pas une adresse par défaut »). One hint row attached to the input:
// « Adresse d'exemple : <SAMPLE_AGENT_URL> » + a secondary small « Utiliser ».
// The URL is the constant, never typed in the copy. The field is NEVER
// prefilled and nothing is saved: « Utiliser » only fills the field through
// the store's own setter (fillSampleAgent); the customer still presses
// Continue. The row hides once the field has a value. (The agent editor, whose
// field always holds an address, has its own always-visible « Utiliser l'agent
// d'exemple » instead: AgentEditor.tsx.)
import { useTranslations } from "next-intl";

import { Button } from "./Button";
import { SAMPLE_AGENT_URL } from "./sample-agent";

/** The row is offered: the flag is on, the field is empty, and no address is kept server-side. */
export function sampleAddressOffered(o: { sampleAgent: boolean | undefined; value: string; urlKept?: boolean }): boolean {
  return !!o.sampleAgent && !o.urlKept && o.value === "";
}

export function SampleAddressRow({ onUse, disabled }: { onUse: () => void; disabled?: boolean }) {
  const t = useTranslations("Vox");
  return (
    <p className="vx-wizard__sample-agent" data-sample-agent-slot>
      <span className="vx-field__help">{t("account.sampleAddress.label")}</span>{" "}
      <span className="vx-field__help" dir="ltr" translate="no" data-sample-address-url>
        {SAMPLE_AGENT_URL}
      </span>{" "}
      <Button variant="secondary" size="sm" disabled={disabled} onClick={onUse} data-sample-agent-use>
        {t("account.sampleAddress.use")}
      </Button>
    </p>
  );
}

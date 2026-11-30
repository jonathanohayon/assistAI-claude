"use client";

// V5: an agent's number in Plex Mono (always LTR) and a small "Copier"
// button beside it. Copying is not a write: it shows in both write states.
// The result is a kit toast ("Copié dans le presse-papiers." / the failure
// line). Never inside a link: the card's one link is the agent's name.
import { useId } from "react";
import { useTranslations } from "next-intl";

import { formatPhone } from "@/lib/format-phone";

import { Button } from "./Button";
import { useToast } from "./Toast";

export function NumberCopy({ e164, big = false }: { e164: string; big?: boolean }) {
  const t = useTranslations("Vox");
  const toast = useToast();
  const id = useId();
  const shown = formatPhone(e164);
  return (
    <span className="vx-numcopy">
      <span id={id} className={big ? "vx-agent__num vx-agent__num--big" : "vx-agent__num"} dir="ltr">
        {shown}
      </span>
      <Button
        variant="secondary"
        size="sm"
        aria-label={t("account.agents.copyNumberLabel", { number: shown })}
        data-copy-number={e164}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(e164);
            toast("success", t("kit.copied"));
          } catch {
            toast("error", t("kit.copyFailed"));
          }
        }}
      >
        {t("kit.copy")}
      </Button>
    </span>
  );
}

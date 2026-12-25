"use client";

// « Vos modifications non enregistrées sont toujours là. » + « Les annuler »: what was typed was put back after a return
// to the page (./unsaved-memory.ts). The button goes with the line, so the caller moves the keyboard's place.
import { useTranslations } from "next-intl";

import { Button } from "./Button";

export function UnsavedKept({ waiting, onDiscard }: { waiting: boolean; onDiscard: () => void }) {
  const t = useTranslations("Vox.account.agent.unsavedKept");
  return (
    <p className="vx-editor__sample" role="status" data-unsaved-kept="">
      <span>{t("line")}</span>{" "}
      <Button variant="secondary" size="sm" onClick={() => (waiting ? undefined : onDiscard())} aria-disabled={waiting || undefined} data-unsaved-discard="">
        {t("discard")}
      </Button>
    </p>
  );
}

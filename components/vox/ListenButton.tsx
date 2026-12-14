"use client";

// V6: "Écouter" for ONE voice option: it plays that option's own sampleUrl
// (the call engine's recording, a same-origin path: voxVoiceChoiceView drops
// any other), and renders NOTHING without one. Never a lookup by id, never
// another engine's sample. Shared by VoicePicker and the agent page's
// "Voix actuelle" line.
import { useTranslations } from "next-intl";

import { Button } from "./Button";
import { voxListenLabel } from "./voice-label";
import type { VoxVoiceOption } from "./voices";

/** `slot`: the row's place in the picker (data-listen); absent = a voice outside the list. */
export function ListenButton({ voice, slot }: { voice: Pick<VoxVoiceOption, "id" | "gender" | "sampleUrl">; slot?: number }) {
  const t = useTranslations("Vox");
  if (!voice.sampleUrl) return null;
  const url = voice.sampleUrl;
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label={voxListenLabel(t, voice)}
      onClick={() => {
        void new Audio(url).play().catch(() => undefined);
      }}
      data-listen={slot ?? ""}
    >
      {t("account.wizard.details.listen")}
    </Button>
  );
}

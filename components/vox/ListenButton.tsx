"use client";

// V6: "Écouter" for ONE voice option: it plays that option's own sampleUrl
// (the call engine's recording, a same-origin path: voxVoiceChoiceView drops
// any other), and renders NOTHING without one. Never a lookup by id, never
// another engine's sample. Shared by VoicePicker and the agent page's
// "Voix actuelle" line. Controlled mode (« Voix et style »): `listen` names the
// URL to play (the selected call language's sample), `playing` and `onListen`
// come from the block's one-at-a-time player (a second click stops).
import { useTranslations } from "next-intl";

import { Button } from "./Button";
import type { VoxVoiceOption } from "./voices";

export type ListenControl = { url: string | null; playing: boolean; onListen: (url: string) => void };

export function ListenButton({ voice, control }: { voice: Pick<VoxVoiceOption, "number" | "sampleUrl">; control?: ListenControl }) {
  const t = useTranslations("Vox");
  const url = control ? control.url : (voice.sampleUrl ?? null);
  if (!url) return null;
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label={t("account.wizard.details.listenLabel", { n: voice.number })}
      aria-pressed={control ? control.playing : undefined}
      onClick={() => {
        if (control) control.onListen(url);
        else void new Audio(url).play().catch(() => undefined);
      }}
      data-listen={voice.number}
      data-playing={control?.playing ? "true" : undefined}
    >
      {t("account.wizard.details.listen")}
    </Button>
  );
}

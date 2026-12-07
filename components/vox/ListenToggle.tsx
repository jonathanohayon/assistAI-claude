"use client";

// « Écouter » in « Voix et style »: the same button as ListenButton, driven by
// the block's one-at-a-time player (components/vox/sample-player.ts). `url`
// is that voice's sample in the SELECTED call language, chosen on the server
// (lib/voice/connector-voice-samples.ts); no URL → nothing. Pressed while it
// plays; a second click stops it.
import { useTranslations } from "next-intl";

import { Button } from "./Button";

export type ListenControl = { url: string | null; playing: boolean; onListen: (url: string) => void };

export function ListenToggle({ number, control }: { number: number; control: ListenControl }) {
  const t = useTranslations("Vox");
  const url = control.url;
  if (!url) return null;
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label={t("account.wizard.details.listenLabel", { n: number })}
      aria-pressed={control.playing}
      onClick={() => control.onListen(url)}
      data-listen={number}
      data-playing={control.playing ? "true" : undefined}
    >
      {t("account.wizard.details.listen")}
    </Button>
  );
}

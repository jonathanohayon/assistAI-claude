"use client";

// « Écouter » in « Voix et style »: the same button as ListenButton, driven by
// the block's one-at-a-time player (components/vox/sample-player.ts). `url`
// is that voice's sample in the SELECTED call language, chosen on the server
// (lib/voice/connector-voice-samples.ts); no URL → nothing. While it plays it
// reads « Arrêter », pressed; a second click stops it. Both labels share one
// grid cell, the hidden one invisible, so the button keeps the longer
// label's width and the row never jumps.
import { useTranslations } from "next-intl";

import { Button } from "./Button";
import { voxListenLabel } from "./voice-label";
import type { VoxVoiceOption } from "./voices";

export type ListenControl = { url: string | null; playing: boolean; onListen: (url: string) => void };

/** `slot`: the row's place in the picker (data-listen); absent = a voice outside the list. */
export function ListenToggle({ voice, control, slot }: { voice: Pick<VoxVoiceOption, "id" | "gender">; control: ListenControl; slot?: number }) {
  const t = useTranslations("Vox");
  const url = control.url;
  if (!url) return null;
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label={voxListenLabel(t, voice, control.playing)}
      aria-pressed={control.playing}
      onClick={() => control.onListen(url)}
      data-listen={slot ?? ""}
      data-playing={control.playing ? "true" : undefined}
    >
      <span className="vx-acct-listen">
        <span data-shown={control.playing ? undefined : ""} aria-hidden={control.playing ? true : undefined}>
          {t("account.wizard.details.listen")}
        </span>
        <span data-shown={control.playing ? "" : undefined} aria-hidden={control.playing ? undefined : true}>
          {t("account.voiceStyle.listenStop")}
        </span>
      </span>
    </Button>
  );
}

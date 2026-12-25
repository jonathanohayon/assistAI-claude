"use client";

// V6: "Écouter" for ONE voice option: it plays that option's own sampleUrl
// (the call engine's recording, a same-origin path: voxVoiceChoiceView drops
// any other), and renders NOTHING without one. Never a lookup by slug, never
// another engine's sample. Shared by VoicePicker and the agent page's
// "Voix actuelle" line.
import { useTranslations } from "next-intl";

import { Button } from "./Button";
import { listenOne } from "./listen-one";
import { voxListenLabel, voxVoiceSlug } from "./voice-label";
import type { VoxVoiceOption } from "./voices";

export function ListenButton({ voice, round = false }: { voice: Pick<VoxVoiceOption, "slug" | "label" | "gender" | "sampleUrl">; /** On a voice card: the agent page's round play button, named « Écouter Liat ». */ round?: boolean }) {
  const t = useTranslations("Vox");
  if (!voice.sampleUrl) return null;
  const url = voice.sampleUrl;
  if (round) {
    return (
      <button type="button" className="vx-vcard__listen" aria-label={voxListenLabel(t, voice)} onClick={() => listenOne(url)} data-listen={voxVoiceSlug(voice)}>
        <svg aria-hidden viewBox="0 0 24 24" fill="currentColor">
          <path d="M8 5v14l11-7z" />
        </svg>
      </button>
    );
  }
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label={voxListenLabel(t, voice)}
      onClick={() => {
        listenOne(url);
      }}
      data-listen={voxVoiceSlug(voice)}
    >
      {t("account.wizard.details.listen")}
    </Button>
  );
}

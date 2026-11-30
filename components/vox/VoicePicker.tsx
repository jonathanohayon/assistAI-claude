"use client";

// V6: the agent's voice, one radio per option the server's voiceChoice lists
// (components/vox/voices.ts voxPickableVoices), "Voix N, féminine /
// masculine", and "Écouter" ONLY when that option carries its own sampleUrl
// (the call engine's recording, same-origin). Shared by the wizard's step 1
// and the agent page. No engine, no engine voice name: the radio's value is
// the voice's number, the id stays in memory.
import { useTranslations } from "next-intl";

import { Button } from "./Button";
import { voxPickableVoices, type VoxVoiceChoice } from "./voices";

export type VoicePickerProps = {
  idPrefix: string;
  choice: VoxVoiceChoice;
  /** The picked option's id ("" = none picked: the account's voice). */
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  labelledBy: string;
  describedBy?: string;
  invalid?: boolean;
};

export function VoicePicker({ idPrefix, choice, value, onChange, disabled, labelledBy, describedBy, invalid }: VoicePickerProps) {
  const t = useTranslations("Vox");
  const voices = voxPickableVoices(choice);
  const label = (n: number, g: "f" | "m") => t("account.wizard.details.voiceOption", { n, gender: t(`account.wizard.details.gender.${g}`) });
  return (
    <div role="radiogroup" className="vx-voices" aria-labelledby={labelledBy} aria-describedby={describedBy} aria-invalid={invalid ? true : undefined}>
      {voices.map((v) => (
        <div className="vx-voices__row" key={v.id} data-voice={v.number}>
          <label className="vx-voices__choice">
            <input type="radio" name={`${idPrefix}-voice`} value={String(v.number)} checked={value === v.id} disabled={disabled} onChange={() => onChange(v.id)} />
            <span>{label(v.number, v.gender)}</span>
          </label>
          {v.sampleUrl ? (
            <Button
              variant="secondary"
              size="sm"
              aria-label={t("account.wizard.details.listenLabel", { n: v.number })}
              onClick={() => {
                const audio = new Audio(v.sampleUrl);
                void audio.play().catch(() => undefined);
              }}
              data-listen={v.number}
            >
              {t("account.wizard.details.listen")}
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

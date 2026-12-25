"use client";

// V6: the agent's voice, one radio per option the server's voiceChoice lists
// (components/vox/voices.ts voxPickableVoices), « Liat, voix féminine »
// (VP 14/12: the voice's name, ./voice-label.ts; never a number), and "Écouter" ONLY when that option carries its own sampleUrl
// (the call engine's recording, same-origin). Shared by the wizard's step 1
// and the agent page. No engine, no engine voice name, no id of ours: the
// page knows a voice by its name slug only (issue #666); the save sends it.
import { useTranslations } from "next-intl";

import { ListenButton } from "./ListenButton";
import { ListenToggle, type ListenControl } from "./ListenToggle";
import { voxVoiceLabel, voxVoiceSlug } from "./voice-label";
import { voxPickableVoices, type VoxVoiceChoice, type VoxVoiceOption } from "./voices";

export type VoicePickerProps = {
  idPrefix: string;
  choice: VoxVoiceChoice;
  /** The picked option's slug ("" = none picked: the account's voice). */
  value: string;
  onChange: (slug: string) => void;
  disabled?: boolean;
  labelledBy: string;
  describedBy?: string;
  invalid?: boolean;
  /** « Voix et style »: each row's « Écouter » driven by the block's player (absent = the option's own sampleUrl). */
  listen?: (voice: VoxVoiceOption) => ListenControl;
};

export function VoicePicker({ idPrefix, choice, value, onChange, disabled, labelledBy, describedBy, invalid, listen }: VoicePickerProps) {
  const t = useTranslations("Vox");
  const voices = voxPickableVoices(choice);
  return (
    <div role="radiogroup" className="vx-voices" aria-labelledby={labelledBy} aria-describedby={describedBy} aria-invalid={invalid ? true : undefined}>
      {voices.map((v) => (
        // data-voice / the radio value: the voice's name slug (« liat »): stable, no engine; never our id, a supplier name or the row's place.
        <div className="vx-voices__row" key={v.slug} data-voice={voxVoiceSlug(v)}>
          <label className="vx-voices__choice">
            <input type="radio" name={`${idPrefix}-voice`} value={voxVoiceSlug(v)} checked={value === v.slug} disabled={disabled} onChange={() => onChange(v.slug)} />
            <span>{voxVoiceLabel(t, v)}</span>
          </label>
          {listen ? <ListenToggle voice={v} control={listen(v)} /> : <ListenButton voice={v} />}
        </div>
      ))}
    </div>
  );
}
